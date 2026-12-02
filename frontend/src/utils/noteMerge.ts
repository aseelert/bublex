/** Pure helpers for "Merge notes" (the sheet in components/notes/NoteMergeSheet.tsx). */
import type { Note } from '../types';

export const MERGE_MIN = 2;
export const MERGE_MAX = 20;
export type MergeOriginals = 'archive' | 'delete' | 'keep';

const dayOf = (note: Pick<Note, 'due_date' | 'created_at'>): string =>
  (note.due_date || note.created_at || '').slice(0, 10);

/** Newest first by meeting date, else created date; the higher id wins a tie. */
export function orderForMerge<T extends Pick<Note, 'id' | 'due_date' | 'created_at'>>(notes: T[]): T[] {
  return [...notes].sort((a, b) => dayOf(b).localeCompare(dayOf(a)) || b.id - a.id);
}

/** The note that is kept by default: the newest one. */
export function defaultMergeTarget<T extends Pick<Note, 'id' | 'due_date' | 'created_at'>>(notes: T[]): number | null {
  return orderForMerge(notes)[0]?.id ?? null;
}

/** DD.MM.YYYY from an ISO date or timestamp. */
export function germanDate(value?: string | null): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(value || '');
  return m ? `${m[3]}.${m[2]}.${m[1]}` : '';
}

export const canMerge = (count: number): boolean => count >= MERGE_MIN && count <= MERGE_MAX;

/** "Delete permanently" needs the word "delete" typed (case and spaces ignored). */
export const deleteConfirmed = (typed: string): boolean => typed.trim().toLowerCase() === 'delete';

export interface MergeMoved {
  files: number; activities: number; opportunities: number; links: number;
  people: number; customers: number; tags: number;
}

/** Counts that are worth showing: only the non-zero ones. */
export function movedParts(moved: MergeMoved): Array<{ label: string; count: number }> {
  const rows: Array<[string, string, number]> = [
    ['file', 'files', moved.files], ['activity', 'activities', moved.activities],
    ['opportunity', 'opportunities', moved.opportunities], ['link', 'links', moved.links],
    ['person', 'people', moved.people], ['contact', 'contacts', moved.customers], ['tag', 'tags', moved.tags],
  ];
  return rows.filter(r => r[2] > 0).map(([one, many, n]) => ({ label: n === 1 ? one : many, count: n }));
}

export function mergeToast(count: number, originals: MergeOriginals): string {
  const tail = originals === 'archive' ? ' The originals are archived and can be restored.'
    : originals === 'delete' ? ' The originals were deleted.' : '';
  return `Merged ${count} notes into one.${tail}`;
}
