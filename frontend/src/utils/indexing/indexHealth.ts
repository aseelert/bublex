import type { IndexHealth } from '../../services/api/index-health.api';

export type IndexHealthLevel = 'ok' | 'working' | 'warning' | 'error' | 'off';

export interface IndexHealthSummary {
  level: IndexHealthLevel;
  label: string;
  /** True while the page should keep polling (notes are still being indexed). */
  busy: boolean;
}

/** Is search by meaning off (#114)? An older backend without the field counts as on. */
export function vectorStoreOff(h: Pick<IndexHealth, 'vector_store'> | null | undefined): boolean {
  return !!h?.vector_store && h.vector_store.enabled === false;
}

/** The short line that says why search by meaning is off; null while it is on. */
export function vectorStoreOffText(h: Pick<IndexHealth, 'vector_store'> | null | undefined): string | null {
  if (!h || !vectorStoreOff(h)) return null;
  switch (h.vector_store?.reason) {
    case 'ai_off':
      return 'AI is switched off, so search by meaning is off too. Search finds notes by their words.';
    case 'vector_store_unavailable':
      return `The vector store could not be opened at start${h.vector_store?.detail ? ` (${h.vector_store.detail})` : ''}. Search finds notes by their words until it works again.`;
    default:
      return 'Search by meaning is switched off (Settings, Admin, Features). Search finds notes by their words, and no note is indexed.';
  }
}

/** One-line state for the Settings indicator. Search by meaning off comes first, then failures outrank everything else. */
export function summarizeIndexHealth(h: IndexHealth): IndexHealthSummary {
  if (vectorStoreOff(h)) {
    return { level: 'off', label: 'Off', busy: false };
  }
  const busy = h.pending > 0 || h.worker.queued > 0 || h.worker.active_note_id !== null;
  if (h.failed > 0) {
    return { level: 'error', label: `${h.failed} failed${h.worker.retrying ? ' · retrying' : ''}`, busy };
  }
  if (h.pending > 0) {
    return { level: 'working', label: `Indexing ${h.pending} note${h.pending === 1 ? '' : 's'}…`, busy };
  }
  if (h.embedding_model_mismatch) {
    return { level: 'warning', label: 'Embedding model changed — reindex all', busy };
  }
  if (h.unindexed > 0) {
    return { level: 'warning', label: `${h.unindexed} not indexed`, busy };
  }
  return { level: 'ok', label: 'All notes indexed', busy };
}

/** Per-note label for the status the API returns on a note ("indexing…", "failed"). */
export function noteIndexLabel(
  status: 'pending' | 'indexed' | 'failed' | null | undefined,
  ready?: boolean,
): string {
  if (status === 'pending') return 'Indexing…';
  if (status === 'failed') return 'Indexing failed';
  if (status === 'indexed' || ready) return 'Indexed';
  return 'Pending';
}

/** Banner text while the embedding model changed and the vector index is not rebuilt yet; null = no banner. */
export function vectorPauseNotice(
  h: Pick<IndexHealth, 'vector_search_paused' | 'stale_model_notes' | 'embedding_model_configured'> | null | undefined,
): string | null {
  if (!h || !h.vector_search_paused) return null;
  const n = h.stale_model_notes;
  return `The embedding model changed to ${h.embedding_model_configured}. ${n} note${n === 1 ? ' is' : 's are'} still indexed with the old model, so search and chat use keywords only until the reindex is done.`;
}
