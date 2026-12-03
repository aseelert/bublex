/**
 * Note stacks in the notes list (pure, unit tested).
 *
 * A stack is a set of `stacked` note links: source = the note on top, target = the note under it. A note
 * sits under one note only (the server keeps it that way; here the newest link wins if data disagrees).
 * The list shows a stack once, at the place of its top note, with the other notes below it in pile order:
 * depth first, and among the notes under the same note the one stacked last comes first (directly below).
 * Other link types (follows, related ...) are NOT stacks: they stay in the related-notes line and lineage.
 */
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
}

export type StackListItem<N> =
  | { type: 'single'; note: N }
  | { type: 'stack'; id: string; head: N; entries: StackEntry<N>[] };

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
 * The choice is saved per browser, so an old saved "updated" or "custom" becomes "created" once (marker
 * `SORT_MIGRATION`); a choice made after that is kept.
 */
export type NotesSort = 'custom' | 'created' | 'updated';
export const SORT_MIGRATION = '2';
export function initialSort(saved: string | null, migrated: string | null): NotesSort {
  if (migrated !== SORT_MIGRATION) return 'created';
  return saved === 'custom' || saved === 'updated' ? saved : 'created';
}
