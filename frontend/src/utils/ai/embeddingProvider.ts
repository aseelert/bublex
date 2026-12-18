/** Pure text for Settings → AI → Search index model (#98). No React, no network. */
import type { EmbeddingProviderStatus } from '../../services/api/ai-settings.api';

export const OUTSIDE_WARNING =
  'The server you enter receives the text of every note that is indexed (sensitive notes never, they are not indexed), ' +
  'every search that looks for meaning, and the passages of your document folders and wiki. ' +
  'Only choose a server you trust with that text.';

/** One line under the card title: which model makes the vectors, and whether text leaves this computer. */
export function embeddingSummary(s: EmbeddingProviderStatus | null | undefined): string {
  if (!s) return '';
  if (!s.outside) return `Local Ollama (${s.model_id}, ${s.dimensions} numbers per vector). Nothing leaves this computer.`;
  return `${s.model} on ${hostOf(s.base_url)} (${s.dimensions} numbers per vector). Note text is sent to this server.`;
}

/** The re-index hint after a switch; null when nothing is left to do. */
export function reindexHint(s: EmbeddingProviderStatus | null | undefined): string | null {
  if (!s || !s.reindex_needed) return null;
  const n = s.stale_notes;
  return `${n} note${n === 1 ? ' was' : 's were'} indexed with another model. Search uses words only until they are re-indexed.`;
}

export function hostOf(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}
