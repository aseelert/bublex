import type { IndexHealth } from '../../services/api/index-health.api';

export type IndexHealthLevel = 'ok' | 'working' | 'warning' | 'error';

export interface IndexHealthSummary {
  level: IndexHealthLevel;
  label: string;
  /** True while the page should keep polling (notes are still being indexed). */
  busy: boolean;
}

/** One-line state for the Settings indicator. Failures outrank everything else. */
export function summarizeIndexHealth(h: IndexHealth): IndexHealthSummary {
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
