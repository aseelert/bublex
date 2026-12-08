/**
 * Vector index health API
 * Background embedding status and re-index requests
 */
import { apiClient } from './client';
import { queryClient } from '../../lib/query/queryClient';
import { queryKeys } from '../../lib/query/queryKeys';

export type EmbeddingStatus = 'pending' | 'indexed' | 'failed';

export interface IndexHealth {
  total_notes: number;
  indexed: number;
  pending: number;
  failed: number;
  /** Never tracked: notes that predate background indexing and have no vectors. */
  unindexed: number;
  embedding_model_configured: string;
  embedding_models_stored: string[];
  embedding_model_mismatch: boolean;
  /** True while old-model vectors are in the index: search and chat run keyword-only. */
  vector_search_paused: boolean;
  /** False when the vector collection predates the scalar filter fields; Reindex all recreates it. */
  vector_filters_ready: boolean;
  stale_model_notes: number;
  worker: {
    worker_running: boolean;
    queued: number;
    retrying: number;
    active_note_id: number | null;
  };
  recent_errors: { note_id: number; title: string; error: string | null }[];
}

export type ReindexScope = 'all' | 'failed' | 'missing';

export const getIndexHealth = async (timeoutMs?: number): Promise<IndexHealth> => {
  const response = await apiClient.get('/index/health', timeoutMs ? { timeout: timeoutMs } : undefined);
  return response.data;
};

export const reindexNotes = async (scope: ReindexScope): Promise<{ scope: string; queued: number }> => {
  const response = await apiClient.post('/index/reindex', null, { params: { scope } });
  void queryClient.invalidateQueries({ queryKey: queryKeys.indexHealth.all });
  return response.data;
};

/** What the AI side is doing right now (cheap, in-memory on the backend). */
export interface AiActivity {
  busy: boolean;
  /** Is Ollama reachable? Probed by the backend at most every few seconds. Absent on an older backend. */
  ai?: { reachable: boolean; reason: string | null; message: string | null; checked_at: number | null };
  ollama: {
    busy: boolean;
    active: { kind: string; label: string; seconds: number }[];
    last_finished_at: number | null;
  };
  index: {
    worker_running: boolean;
    queued: number;
    retrying: number;
    active_note_id: number | null;
    /** queued + retrying + the note being indexed now */
    backlog: number;
  };
  reembed_job: { status: string; processed: number; total: number | null };
}

export const getAiActivity = async (timeoutMs?: number): Promise<AiActivity> => {
  const response = await apiClient.get('/index/activity', timeoutMs ? { timeout: timeoutMs } : undefined);
  return response.data;
};
