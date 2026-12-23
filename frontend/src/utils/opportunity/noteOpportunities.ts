import type { SalesforceOpportunity } from '../../types';

export interface NoteOpportunityChanges {
  /** Existing entries whose note list changes. */
  update: { id: number; note_ids: number[] }[];
  /** Entries that do not exist on the account yet. */
  create: { title: string; link: string; note_ids: number[] }[];
  /** Existing entries that are on the note after the save because the editor has them. */
  onNote: number[];
}

/**
 * What saving a note changes in the opportunities and links of its account: only the entries that gain or lose this
 * note. Entries are told apart by id, because two opportunities of an account may have the same link.
 *
 * @param existing the account's entries as stored right now
 * @param selected the entries on the note in the editor; one without an id was typed in
 * @param draft    a typed link that was not added yet; it never makes a second entry for a link the account has
 * @param known    ids this editor found on the note or put there; one that is no longer selected was taken off. An entry
 *                 on the note that the editor does not know was linked elsewhere meanwhile and stays.
 */
export function planNoteOpportunities(
  existing: SalesforceOpportunity[],
  selected: SalesforceOpportunity[],
  draft: { title: string; link: string } | null,
  known: ReadonlySet<number>,
  noteId: number,
): NoteOpportunityChanges {
  const byId = new Map(existing.map((o) => [o.id, o]));
  const wanted = new Set<number>();
  const create: NoteOpportunityChanges['create'] = [];
  const add = (item: { title: string; link: string }, match: SalesforceOpportunity | undefined) => {
    if (match?.id !== undefined) wanted.add(match.id);
    else if (!create.some((c) => c.link === item.link && c.title === item.title)) {
      create.push({ title: item.title, link: item.link, note_ids: [noteId] });
    }
  };

  for (const item of selected) {
    if (item.id !== undefined) {
      if (byId.has(item.id)) wanted.add(item.id); // else deleted elsewhere: do not bring it back
    } else {
      add(item, existing.find((o) => o.link === item.link && o.title === item.title)
        ?? existing.find((o) => o.link === item.link && selected.some((s) => s.id === o.id)));
    }
  }
  if (draft && !create.some((c) => c.link === draft.link)) {
    const sameLink = existing.filter((o) => o.link === draft.link);
    add(draft, sameLink.find((o) => o.id !== undefined && wanted.has(o.id)) ?? sameLink[0]);
  }

  const update: NoteOpportunityChanges['update'] = [];
  for (const { id, note_ids: noteIds = [] } of existing) {
    if (id === undefined) continue;
    const linked = noteIds.includes(noteId);
    if (wanted.has(id) && !linked) update.push({ id, note_ids: [...noteIds, noteId] });
    else if (linked && known.has(id) && !wanted.has(id)) update.push({ id, note_ids: noteIds.filter((n) => n !== noteId) });
  }
  return { update, create, onNote: [...wanted] };
}

/** Gives typed entries the id of their stored row, so taking one off the note later finds the right row. */
export function withStoredIds(selected: SalesforceOpportunity[], stored: SalesforceOpportunity[]): SalesforceOpportunity[] {
  return selected.map((item) => {
    if (item.id !== undefined) return item;
    const row = stored.find((o) => o.link === item.link && o.title === item.title);
    return row?.id === undefined ? item : { ...item, id: row.id };
  });
}
