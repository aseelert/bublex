/**
 * Note stacks in the notes list (pure, unit tested).
 *
 * A stack is a set of `stacked` note links: source = the note on top, target = the note under it. A note
 * sits under one note only (the server keeps it that way; here the newest link wins if data disagrees).
 * The list shows a stack once, at the place of its top note, with the other notes below it in pile order:
 * depth first, and among the notes under the same note the one stacked last comes first (directly below).
 * Other link types (follows, related ...) are NOT stacks: they stay in the related-notes line and lineage.
 * With the feature flag "Related-note stacks" on, buildRelatedStackItems() also groups notes joined by those
 * links into one frame (a "related group"); see below.
 */
import { kindOf, verbFor } from '../noteNeighbours';

export const STACKED = 'stacked';

export interface StackLinkLite {
  id: number;
  source_note_id: number;
  target_note_id: number;
  link_type: string;
}

export interface StackEntry<N> {
  note: N;
  /** 1 = directly under the top note, 2 = under one of those ... */
  depth: number;
  parentId: number;
  /**
   * Only in a related group: how this note hangs on `parentId` (link type and wording from this note's side,
   * e.g. "follows", "related to", "under"). `under` = a stacked link puts this note under the parent, so it can
   * be taken out of the stack. Missing = a plain stack entry (always under its parent).
   */
  relation?: { type: string; label: string; under: boolean };
}

export type StackListItem<N> =
  | { type: 'single'; note: N }
  | { type: 'stack'; id: string; head: N; entries: StackEntry<N>[]; related?: boolean };

/** Child -> parent of the stacked links whose two notes are both in `ids` (newest link wins). */
export function stackParents(links: StackLinkLite[], ids?: Set<number>): Map<number, { parent: number; linkId: number }> {
  const out = new Map<number, { parent: number; linkId: number }>();
  for (const l of links) {
    if (l.link_type !== STACKED || l.source_note_id === l.target_note_id) continue;
    if (ids && (!ids.has(l.source_note_id) || !ids.has(l.target_note_id))) continue;
    const prev = out.get(l.target_note_id);
    if (!prev || l.id > prev.linkId) out.set(l.target_note_id, { parent: l.source_note_id, linkId: l.id });
  }
  return out;
}

/** The top note of `id`'s stack (itself when it is not stacked). Loops in bad data stop at the first repeat. */
export function stackRoot(id: number, parents: Map<number, { parent: number }>): number {
  const seen = new Set<number>([id]);
  let current = id;
  for (;;) {
    const p = parents.get(current)?.parent;
    if (p === undefined || seen.has(p)) return current;
    seen.add(p);
    current = p;
  }
}

/** Would putting `noteId` under `underId` make a loop (is `noteId` above `underId` already)? */
export function wouldLoop(noteId: number, underId: number, links: StackLinkLite[]): boolean {
  if (noteId === underId) return true;
  const parents = stackParents(links);
  const seen = new Set<number>();
  let current: number | undefined = underId;
  while (current !== undefined && !seen.has(current)) {
    if (current === noteId) return true;
    seen.add(current);
    current = parents.get(current)?.parent;
  }
  return false;
}

/** Group a list (already in display order) into single notes and stacks. */
export function buildStackItems<N extends { id: number }>(notes: N[], links: StackLinkLite[]): StackListItem<N>[] {
  const ids = new Set(notes.map(n => n.id));
  const parents = stackParents(links, ids);
  if (parents.size === 0) return notes.map(note => ({ type: 'single', note }));
  const byId = new Map(notes.map(n => [n.id, n] as const));
  const children = new Map<number, Array<{ id: number; linkId: number }>>();
  parents.forEach(({ parent, linkId }, child) => {
    children.set(parent, [...(children.get(parent) ?? []), { id: child, linkId }]);
  });
  children.forEach(list => list.sort((a, b) => b.linkId - a.linkId));

  const items: StackListItem<N>[] = [];
  const emitted = new Set<number>();
  for (const note of notes) {
    const root = stackRoot(note.id, parents);
    if (emitted.has(root)) continue;
    if (root !== note.id && parents.has(note.id)) {
      // a note under another one is shown with its stack, at the place of the top note
      if (!ids.has(root)) continue;
      const rootIndex = notes.findIndex(n => n.id === root);
      const myIndex = notes.findIndex(n => n.id === note.id);
      if (rootIndex > myIndex) continue;
    }
    emitted.add(root);
    const entries: StackEntry<N>[] = [];
    const seen = new Set<number>([root]);
    const walk = (parentId: number, depth: number) => {
      for (const { id } of children.get(parentId) ?? []) {
        if (seen.has(id)) continue;
        seen.add(id);
        entries.push({ note: byId.get(id)!, depth, parentId });
        walk(id, depth + 1);
      }
    };
    walk(root, 1);
    const head = byId.get(root)!;
    items.push(entries.length ? { type: 'stack', id: `stack-${root}`, head, entries } : { type: 'single', note: head });
  }
  return items;
}

/**
 * "Created" is the stable order with date groups (Today, Yesterday, ...): editing a note never moves it.
 * The choice is saved per browser. An old saved "updated" or "custom" is turned into "created" once by
 * the storage migration of `notesSortOrder` (utils/storage.ts, version 2); a choice made after that is kept.
 */
export type NotesSort = 'custom' | 'created' | 'updated';
export function initialSort(saved: string | null): NotesSort {
  return saved === 'custom' || saved === 'updated' ? saved : 'created';
}

/**
 * Link types that join notes into a related group (besides `stacked`): only the strong ones. `related` and
 * `references` are loose (one workshop "relates to" half the account) and would fold most notes of an account
 * into one group, so they stay links and suggestions; the related-notes line under a card still shows them.
 */
export const RELATED_GROUP_TYPES = new Set(['follows', 'blocks', 'duplicate']);

/** Wording of `link` seen from `noteId` (the note shown under its parent in the group). */
export function relationLabel(link: StackLinkLite, noteId: number): string {
  const isSource = link.source_note_id === noteId;
  if (link.link_type === STACKED) return isSource ? 'above' : 'under';
  const kind = kindOf(link.link_type);
  if (kind === 'related') return 'related to';
  if (kind === 'duplicate') return 'duplicate of';
  return verbFor(kind, isSource).toLowerCase();
}

/**
 * Feature flag "Related-note stacks": notes joined by strong links (follows, blocks, duplicate and stacked) show as ONE group in the list, at the place of the first of them in the list order; the group
 * opens into its thread. Every note of the group hangs under the note it was reached from (breadth first from
 * the top note; notes stacked under a note come first, newest stack first, then the others in list order), with
 * the wording of the link from its own side. Groups joined only by `stacked` links stay plain stacks
 * (exactly what buildStackItems() returns), so the flag only adds to what stacks already do.
 */
export function buildRelatedStackItems<N extends { id: number; account_id?: number }>(notes: N[], links: StackLinkLite[]): StackListItem<N>[] {
  const base = buildStackItems(notes, links);
  const ids = new Set(notes.map(n => n.id));
  const accountOf = new Map(notes.map(n => [n.id, n.account_id] as const));
  // a link between notes of two accounts never groups them: a group belongs to one account
  const sameAccount = (a: number, b: number) => accountOf.get(a) === undefined || accountOf.get(a) === accountOf.get(b);
  const usable = links.filter(l =>
    (l.link_type === STACKED || RELATED_GROUP_TYPES.has(l.link_type)) &&
    l.source_note_id !== l.target_note_id && ids.has(l.source_note_id) && ids.has(l.target_note_id) &&
    (l.link_type === STACKED || sameAccount(l.source_note_id, l.target_note_id)));
  if (!usable.some(l => l.link_type !== STACKED)) return base;

  // union-find over the usable links: one component = one group
  const parent = new Map<number, number>();
  const find = (id: number): number => {
    let r = id;
    while (parent.has(r) && parent.get(r) !== r) r = parent.get(r)!;
    parent.set(id, r);
    return r;
  };
  usable.forEach(l => {
    const a = find(l.source_note_id), b = find(l.target_note_id);
    if (a !== b) parent.set(b, a);
  });
  const related = new Set(usable.filter(l => l.link_type !== STACKED).map(l => find(l.source_note_id)));

  const order = new Map(notes.map((n, i) => [n.id, i] as const));
  const byId = new Map(notes.map(n => [n.id, n] as const));
  const adjacency = new Map<number, StackLinkLite[]>();
  usable.forEach(l => [l.source_note_id, l.target_note_id].forEach(id => adjacency.set(id, [...(adjacency.get(id) ?? []), l])));

  const out: StackListItem<N>[] = [];
  const emitted = new Set<number>();
  for (const item of base) {
    const head = item.type === 'single' ? item.note : item.head;
    const root = find(head.id);
    if (!related.has(root)) { out.push(item); continue; }
    if (emitted.has(root)) continue; // its notes are in the group already shown above
    emitted.add(root);

    const entries: StackEntry<N>[] = [];
    const seen = new Set<number>([head.id]);
    const queue: Array<{ id: number; depth: number }> = [{ id: head.id, depth: 0 }];
    while (queue.length) {
      const { id, depth } = queue.shift()!;
      const next = (adjacency.get(id) ?? [])
        .map(link => ({ link, other: link.source_note_id === id ? link.target_note_id : link.source_note_id }))
        .filter(({ other }) => !seen.has(other))
        .sort((a, b) => {
          const aUnder = a.link.link_type === STACKED && a.link.source_note_id === id ? 0 : 1;
          const bUnder = b.link.link_type === STACKED && b.link.source_note_id === id ? 0 : 1;
          if (aUnder !== bUnder) return aUnder - bUnder;
          if (!aUnder) return b.link.id - a.link.id;
          return (order.get(a.other) ?? 0) - (order.get(b.other) ?? 0);
        });
      for (const { link, other } of next) {
        if (seen.has(other)) continue;
        seen.add(other);
        entries.push({
          note: byId.get(other)!,
          depth: depth + 1,
          parentId: id,
          relation: {
            type: link.link_type,
            label: relationLabel(link, other),
            under: link.link_type === STACKED && link.target_note_id === other,
          },
        });
        queue.push({ id: other, depth: depth + 1 });
      }
    }
    // depth-first display order: every note right after the note it hangs on
    const children = new Map<number, StackEntry<N>[]>();
    entries.forEach(e => children.set(e.parentId, [...(children.get(e.parentId) ?? []), e]));
    const ordered: StackEntry<N>[] = [];
    const walk = (id: number) => (children.get(id) ?? []).forEach(e => { ordered.push(e); walk(e.note.id); });
    walk(head.id);
    out.push({ type: 'stack', id: `related-${head.id}`, head, entries: ordered, related: true });
  }
  return out;
}

/** Number of notes per link type in a related group (the chips of a folded group), in a fixed order. */
export function relationCounts<N>(entries: StackEntry<N>[]): Array<{ type: string; count: number }> {
  const types = ['follows', 'blocks', 'duplicate', STACKED];
  return types
    .map(type => ({ type, count: entries.filter(e => e.relation?.type === type).length }))
    .filter(t => t.count > 0);
}

/** The parent-child pairs of a group's thread ("<small id>-<big id>"), the links the open thread already shows. */
export function threadPairs<N extends { id: number }>(entries: StackEntry<N>[]): Set<string> {
  const key = (a: number, b: number) => (a < b ? `${a}-${b}` : `${b}-${a}`);
  const out = new Set<string>();
  entries.forEach(e => out.add(key(e.note.id, e.parentId)));
  return out;
}

/**
 * In an opened related group, the related-notes line under a card only repeats the thread when every note it
 * names is the card's parent or child in the thread (`pairs` from threadPairs). Then the card hides the line;
 * a note linked any other way keeps it.
 */
export function lineRepeatsThread(noteId: number, neighbourIds: number[], pairs: Set<string>): boolean {
  if (neighbourIds.length === 0) return false;
  return neighbourIds.every(id => pairs.has(noteId < id ? `${noteId}-${id}` : `${id}-${noteId}`));
}
