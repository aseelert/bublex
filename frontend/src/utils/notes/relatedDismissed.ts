/**
 * Suggested related notes (pure, unit tested): what the user dismissed, remembered per note through
 * utils/storage.ts (`bublex.relatedDismissed.<noteId>`), and the wording of a suggestion and of an empty list.
 */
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

/** Forgets every dismissal of `noteId` (the "Show hidden" button). */
export function clearDismissed(noteId: number): void {
  setJSON(KEY, [], noteId);
}

export function visibleSuggestions<T extends { note_id: number }>(items: T[], dismissed: number[]): T[] {
  const hidden = new Set(dismissed);
  return items.filter(i => !hidden.has(i.note_id));
}

/** Similarity score (0..1, cosine) as a whole percent for the pill: 0.8732 -> 87. */
export function scorePercent(score: number): number {
  if (!Number.isFinite(score)) return 0;
  return Math.max(0, Math.min(100, Math.round(score * 100)));
}

/** Strength of the match in words, so the number is not the only signal. */
export function matchStrength(score: number): 'Very close' | 'Close' | 'Similar' {
  const p = scorePercent(score);
  return p >= 85 ? 'Very close' : p >= 75 ? 'Close' : 'Similar';
}

/** Why a suggestion is shown: how close the meaning is, and the account first when it is another one (narrow column). */
export function suggestionReason(
  s: { score: number; account_id: number; account_name: string | null },
  noteAccountId: number,
  mode: string = 'meaning',
): string {
  // "words": search by meaning is off (#114); the note shares tags or words with the open note
  const base = mode === 'words' ? 'Shares tags or words' : `${matchStrength(s.score)} match`;
  if (s.account_id === noteAccountId) return base;
  return `${s.account_name ?? `Account #${s.account_id}`} · ${base.toLowerCase()}`;
}

/** The quiet line for an empty list, by the `reason` the API gives (null = nothing similar found). */
export function emptyText(reason: string | null, anyDismissed: boolean): string {
  switch (reason) {
    case 'sensitive_note': return 'No suggestions for a sensitive note.';
    case 'index_unavailable': return 'The search index is not ready yet.';
    case 'not_indexed': return 'This note is not indexed yet. Suggestions follow once it is.';
    case 'ai_off': return 'AI is switched off: no other note shares tags or words with this one.';
    case 'vector_store_off': return 'Search by meaning is off: no other note shares tags or words with this one.';
    case 'vector_store_unavailable': return 'The vector store is not available: no other note shares tags or words with this one.';
    default: return anyDismissed ? 'No more suggestions. You hid the others.' : 'No similar notes found.';
  }
}
