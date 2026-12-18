import { useState } from 'react';
import { Database, RefreshCw } from 'lucide-react';
import { useQueryClient } from '@tanstack/react-query';
import { reindexNotes, type ReindexScope } from '../../../services/api';
import { useIndexHealthQuery } from '../../../hooks/queries/useIndexHealthQuery';
import { queryKeys } from '../../../lib/query/queryKeys';
import { summarizeIndexHealth, vectorStoreOffText, type IndexHealthLevel } from '../../../utils/indexing/indexHealth';
import { useAiActivity } from '../../../hooks/useAiActivity';
import { summarizeAiActivity } from '../../../utils/health/aiActivity';

const LEVEL_STYLE: Record<IndexHealthLevel, string> = {
  ok: 'bg-success-light text-success',
  working: 'bg-apple-gray-100 text-apple-gray-700',
  warning: 'bg-warning-light text-warning',
  error: 'bg-error-light text-error',
  off: 'bg-apple-gray-100 text-apple-gray-600',
};

const POLL_BUSY_MS = 3000;
const POLL_IDLE_MS = 30000;

/** Compact vector-index status for Settings → AI: counts, model drift, re-index actions.
 *  Notes are indexed by a background worker, so this polls while anything is pending. */
export function IndexHealthCard() {
  const [actionError, setActionError] = useState<string | null>(null);
  const [requesting, setRequesting] = useState<ReindexScope | null>(null);
  const activity = summarizeAiActivity(useAiActivity());
  const queryClient = useQueryClient();
  // polled while anything is pending (3 s), otherwise every 30 s; paused while the tab is hidden
  const query = useIndexHealthQuery({
    intervalFor: (h) => (h && summarizeIndexHealth(h).busy ? POLL_BUSY_MS : POLL_IDLE_MS),
  });
  const health = query.data ?? null;
  const error = actionError ?? (query.isError ? 'Index status unavailable' : null);
  const load = () => queryClient.invalidateQueries({ queryKey: queryKeys.indexHealth.all });

  const reindex = async (scope: ReindexScope) => {
    setRequesting(scope);
    setActionError(null);
    try {
      await reindexNotes(scope);
      await load();
    } catch {
      setActionError('Could not queue the re-index');
    } finally {
      setRequesting(null);
    }
  };

  const summary = health ? summarizeIndexHealth(health) : null;
  const button =
    'px-3 py-1.5 text-xs font-medium bg-apple-gray-100 text-apple-gray-700 rounded-lg hover:bg-apple-gray-200 transition-colors disabled:opacity-50 disabled:cursor-not-allowed';

  return (
    <div className="bz-index bg-surface rounded-xl shadow-sm border border-apple-gray-200 p-5">
      <h3 id="sc-search-index" className="text-base font-semibold text-apple-gray-900 mb-4 flex items-center gap-2">
        <Database className="w-4 h-4 text-apple-gray-400" /> Search Index
        {summary && (
          <span className={`ml-auto inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium ${LEVEL_STYLE[summary.level]}`}>
            {summary.busy && <RefreshCw className="w-3 h-3 animate-spin" />}
            {summary.label}
          </span>
        )}
      </h3>

      {error && !health && <p className="text-sm text-apple-gray-500">{error}</p>}

      <p className="mb-3 text-xs text-apple-gray-600" data-testid="ai-activity-line">
        {activity.detail}
      </p>

      {health && vectorStoreOffText(health) && (
        <p className="text-sm text-apple-gray-600" data-testid="vector-store-off">
          {vectorStoreOffText(health)} Switched on again, the notes written meanwhile are indexed; use Index missing for the rest.
        </p>
      )}

      {health && !vectorStoreOffText(health) && (
        <div className="space-y-3">
          <p className="text-xs text-apple-gray-500">
            Notes are indexed in the background after saving, so saving never waits for Ollama. Failed notes are retried automatically.
          </p>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-sm">
            {[
              ['Indexed', health.indexed, 'mint'],
              ['Pending', health.pending, 'butter'],
              ['Failed', health.failed, 'peach'],
              ['Not indexed', health.unindexed, 'sky'],
            ].map(([label, value, tone]) => (
              <div key={label as string} className={`bz-tile bz-tile-${tone} rounded-lg bg-apple-gray-50 px-3 py-2`}>
                <div className="text-xs text-apple-gray-500">{label}</div>
                <div className="font-semibold text-apple-gray-900 tabular-nums">{value}</div>
              </div>
            ))}
          </div>

          <div className="text-xs text-apple-gray-600">
            Embedding model: <span className="font-medium text-apple-gray-800">{health.embedding_model_configured}</span>
            {health.embedding_models_stored.length > 0 && (
              <> · stored vectors: <span className="font-medium text-apple-gray-800">{health.embedding_models_stored.join(', ')}</span></>
            )}
          </div>
          {health.embedding_model_mismatch && (
            <p className="text-xs text-warning">
              {health.vector_search_paused ? 'Search and chat use keywords only until the reindex is done. ' : ''}
              {health.stale_model_notes} note{health.stale_model_notes === 1 ? ' was' : 's were'} indexed with a different embedding model than the one
              configured now. Run Reindex all; it finishes in the background.
            </p>
          )}

          {health.recent_errors.length > 0 && (
            <ul className="text-xs text-error space-y-0.5">
              {health.recent_errors.map((e) => (
                <li key={e.note_id} className="truncate" title={e.error ?? undefined}>
                  {e.title}: {e.error || 'unknown error'}
                </li>
              ))}
            </ul>
          )}

          <div className="flex flex-wrap gap-2 pt-1">
            <button className={button} disabled={requesting !== null || health.failed === 0} onClick={() => reindex('failed')}>
              Reindex failed
            </button>
            <button
              className={button}
              disabled={requesting !== null || health.unindexed + health.failed + health.pending === 0}
              onClick={() => reindex('missing')}
            >
              Index missing
            </button>
            <button className={button} disabled={requesting !== null || health.total_notes === 0} onClick={() => reindex('all')}>
              Reindex all
            </button>
          </div>
          {error && <p className="text-xs text-error">{error}</p>}
        </div>
      )}
    </div>
  );
}
