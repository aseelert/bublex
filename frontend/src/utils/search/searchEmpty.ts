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
