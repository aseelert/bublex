/**
 * Pure logic behind the connection banner and the "AI / search not ready" chip
 * (see components/common/AppStatus.tsx). No React, no network: easy to unit test.
 */
import type { IndexHealth } from '../../services/api/index-health.api';

export type Connectivity = 'online' | 'offline' | 'backend-down';

/** Failed probes in a row before the backend counts as unreachable (avoids flicker on one slow answer). */
export const BACKEND_FAILURES_BEFORE_DOWN = 2;

export function deriveConnectivity(browserOnline: boolean, consecutiveBackendFailures: number): Connectivity {
  if (!browserOnline) return 'offline';
  return consecutiveBackendFailures >= BACKEND_FAILURES_BEFORE_DOWN ? 'backend-down' : 'online';
}

export function connectivityMessage(state: Connectivity): string | null {
  switch (state) {
    case 'offline':
      return 'You are offline. Changes cannot be saved until the connection is back.';
    case 'backend-down':
      return 'Cannot reach the Bublex backend. Retrying…';
    default:
      return null;
  }
}

export type ServiceIssueKey = 'ollama' | 'index-worker' | 'index-failed' | 'index-model';

export interface ServiceIssue {
  key: ServiceIssueKey;
  level: 'error' | 'warning';
  label: string;
  detail: string;
}

export interface OllamaStatusLike {
  connected: boolean;
  error?: string | null;
}

/**
 * Problems worth showing outside Settings. Normal states (indexing in progress, notes that were
 * never indexed) are not reported here: Settings → AI / Ollama → Search Index shows those.
 * Milvus problems surface as failed or stalled indexing, which is what the user can observe.
 */
export function summarizeServiceHealth(input: {
  ollama?: OllamaStatusLike | null;
  index?: IndexHealth | null;
  /** AI switched off (feature flag `ai`): Ollama is not needed, so it is never reported. Default on. */
  aiOn?: boolean;
}): ServiceIssue[] {
  const issues: ServiceIssue[] = [];
  const { ollama, index, aiOn = true } = input;

  if (aiOn && ollama && ollama.connected === false) {
    issues.push({
      key: 'ollama',
      level: 'error',
      label: 'Ollama is not reachable',
      detail: `AI summaries, chat and search indexing need Ollama.${ollama.error ? ` ${ollama.error}` : ''}`.trim(),
    });
  }

  // Search by meaning off (#114): no index is kept, so nothing is "stopped", "failed" or "changed"
  if (index && index.vector_store?.enabled !== false) {
    if (index.worker && !index.worker.worker_running && (index.pending > 0 || index.worker.queued > 0)) {
      issues.push({
        key: 'index-worker',
        level: 'error',
        label: 'Search indexing is stopped',
        detail: `${index.pending} note${index.pending === 1 ? ' is' : 's are'} waiting to be indexed but the background worker is not running.`,
      });
    }
    if (index.failed > 0) {
      const firstError = index.recent_errors?.[0]?.error;
      issues.push({
        key: 'index-failed',
        level: 'error',
        label: `${index.failed} note${index.failed === 1 ? '' : 's'} could not be indexed`,
        detail: `They are missing from search and AI context until indexing works again.${firstError ? ` Last error: ${firstError}` : ''}`,
      });
    }
    if (index.embedding_model_mismatch) {
      issues.push({
        key: 'index-model',
        level: 'warning',
        label: 'Embedding model changed',
        detail: `${index.stale_model_notes} note${index.stale_model_notes === 1 ? ' was' : 's were'} indexed with another model. Reindex all in Settings → AI / Ollama.`,
      });
    }
  }

  return issues;
}

export function worstLevel(issues: ServiceIssue[]): 'error' | 'warning' | null {
  if (issues.length === 0) return null;
  return issues.some(issue => issue.level === 'error') ? 'error' : 'warning';
}

/** Stable identity of the current problem set; a dismissed chip returns only when this changes. */
export function issuesSignature(issues: ServiceIssue[]): string {
  return issues.map(issue => issue.key).sort().join('|');
}
