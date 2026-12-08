/** Related-note suggestions the user dismissed, remembered per note (through utils/storage.ts). */
import { getJSON, setJSON } from '../storage';

const KEY = 'bublex.relatedDismissed.' as const;
const MAX_KEPT = 200;

export function getDismissed(noteId: number): number[] {
  const v = getJSON<unknown>(KEY, [], noteId);
  return Array.isArray(v) ? v.filter((x): x is number => Number.isInteger(x)) : [];
}

/** Adds `otherId` to the dismissed list of `noteId` and returns the new list. */
export function dismissSuggestion(noteId: number, otherId: number): number[] {
  const next = [...getDismissed(noteId).filter(id => id !== otherId), otherId].slice(-MAX_KEPT);
  setJSON(KEY, next, noteId);
  return next;
}

export function visibleSuggestions<T extends { note_id: number }>(items: T[], dismissed: number[]): T[] {
  const hidden = new Set(dismissed);
  return items.filter(i => !hidden.has(i.note_id));
}
