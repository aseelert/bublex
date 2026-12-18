/** Search page: query length cap and the "No results" state. */

export const MAX_QUERY_LENGTH = 200;

/** Cut a typed, pasted or addressed query to the length the API accepts. */
export function clampQuery(value: string): string {
  return value.length > MAX_QUERY_LENGTH ? value.slice(0, MAX_QUERY_LENGTH) : value;
}

export type EmptyKind = 'none' | 'closest' | 'plain';

/**
 * What to show when a search finished.
 * - 'none': there are results
 * - 'closest': no result, but the closest notes by meaning can be listed ("Search anyway")
 * - 'plain': no result and nothing more to offer (filters too narrow, no matching words)
 */
export function emptyKind(resultCount: number, closestAvailable: boolean, relaxed: boolean): EmptyKind {
  if (resultCount > 0) return 'none';
  return closestAvailable && !relaxed ? 'closest' : 'plain';
}

/** Shown on the Search page while AI is switched off (feature flag `ai`): the backend then searches by words only. */
export const AI_OFF_SEARCH_TEXT =
  'AI is switched off, so search finds words only, nothing by meaning. Switch it on in Settings, Admin, Features, AI.';

/**
 * The one line the Search page shows when the backend searched by words only (`X-Search-Reason`, #94 and #114);
 * null for a normal search.
 */
export function wordsOnlyText(reason: string | null | undefined): string | null {
  if (!reason) return null;
  if (reason === 'ai_off') return AI_OFF_SEARCH_TEXT;
  if (reason === 'vector_store_unavailable') {
    return 'Words only: the vector store could not be opened when Bublex started, so nothing was searched by meaning.';
  }
  return 'Words only: search by meaning is switched off (Settings, Admin, Features), so nothing was searched by meaning.';
}
