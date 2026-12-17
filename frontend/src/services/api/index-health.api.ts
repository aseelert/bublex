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

/** One model request in flight. The fields after `seconds` are absent on an older backend. */
export interface AiActivityTask {
  /** generate | embed | pull */
  kind: string;
  /** writing | indexing | downloading a model */
  label: string;
  seconds: number;
  /** Feature id: goal_match, summary, bubbler, search_index, ... */
  feature?: string | null;
  /** What the user calls the feature: "Goals", "Note summary", "Search index". */
  feature_label?: string | null;
  /** "Ollama" or the provider name ("Claude", "ChatGPT", "Bob"). */
  provider?: string | null;
  model?: string | null;
  /** Epoch seconds. */
  started_at?: number | null;
  /** One line for people: "Goals · Claude". */
  title?: string | null;
}

/** What the AI side is doing right now (cheap, in-memory on the backend). */
export interface AiActivity {
  busy: boolean;
  /** Background AI jobs that can be stopped right now ("Goals: year review"); absent on an older backend. */
  stoppable?: string[];
  /** Is Ollama reachable? Probed by the backend at most every few seconds. Absent on an older backend. */
  ai?: { reachable: boolean; reason: string | null; message: string | null; checked_at: number | null };
  /** Every model request in flight (the name is historic: Claude, OpenAI-compatible and Bob are in it too). */
  ollama: {
    busy: boolean;
    active: AiActivityTask[];
    last_finished_at: number | null;
  };
  index: {
    worker_running: boolean;
    queued: number;
    retrying: number;
    active_note_id: number | null;
    /** queued + retrying + the note being indexed now */
    backlog: number;
    /** The embedding model of the last indexing request (absent on an older backend, null before the first one). */
    embedding_model?: string | null;
  };
  reembed_job: { status: string; processed: number; total: number | null };
}

export const getAiActivity = async (timeoutMs?: number): Promise<AiActivity> => {
  const response = await apiClient.get('/index/activity', timeoutMs ? { timeout: timeoutMs } : undefined);
  return response.data;
};

/** Stop the background AI jobs that run right now (year review, year check); returns what was stopped. */
export const stopAiJobs = async (): Promise<{ stopped: string[] }> => (await apiClient.post('/index/activity/stop')).data;
