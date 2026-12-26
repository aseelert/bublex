import { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, Binary } from 'lucide-react';
import { useQueryClient } from '@tanstack/react-query';
import {
  getEmbeddingProvider, saveEmbeddingProvider, reindexNotes,
  type EmbeddingProviderKind, type EmbeddingProviderStatus,
} from '../../../services/api';
import { queryKeys } from '../../../lib/query/queryKeys';
import { OUTSIDE_WARNING, embeddingSummary, reindexHint } from '../../../utils/ai/embeddingProvider';
import AiBubbles from '../../common/AiBubbles';
import { useUnsavedInput } from '../../../hooks/useUnsavedInput';

type ApiError = { response?: { status?: number; data?: { detail?: unknown; error?: string } } };

function errorText(e: unknown): string {
  const resp = (e as ApiError)?.response;
  if (resp?.data?.error === 'ai_off') return 'AI is switched off (Settings, Admin, Features), so the server cannot be tested.';
  const detail = resp?.data?.detail;
  return typeof detail === 'string' && detail ? detail : 'The settings could not be saved.';
}

/**
 * Settings → AI: which model makes the vectors of the search index (#98). The local Ollama is the default; an
 * OpenAI-compatible embeddings server (address, key, model) is an opt-in that sends note text to that server, so it
 * needs a ticked confirmation. Saving tests the server once; after a switch the card offers the re-index.
 */
export function EmbeddingProviderCard() {
  const queryClient = useQueryClient();
  const [status, setStatus] = useState<EmbeddingProviderStatus | null>(null);
  const [kind, setKind] = useState<EmbeddingProviderKind>('ollama');
  const [baseUrl, setBaseUrl] = useState('');
  const [model, setModel] = useState('');
  const [apiKey, setApiKey] = useState('');
  const [size, setSize] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  useUnsavedInput(!!status && (kind !== status.provider || (kind === 'openai' && (!!apiKey || baseUrl !== status.base_url
    || model !== status.model || size !== (status.request_dimensions ? String(status.dimensions) : '')))), true);

  const apply = useCallback((s: EmbeddingProviderStatus) => {
    setStatus(s);
    setKind(s.provider);
    setBaseUrl(s.base_url);
    setModel(s.model);
    setSize(s.request_dimensions ? String(s.dimensions) : '');
  }, []);

  useEffect(() => {
    getEmbeddingProvider().then(apply).catch(() => setError('The search index model could not be loaded.'));
  }, [apply]);

  const save = async () => {
    setBusy(true);
    setError(null);
    setNote(null);
    try {
      const s = await saveEmbeddingProvider(kind === 'openai'
        ? { provider: 'openai', base_url: baseUrl, model, api_key: apiKey || undefined, confirm_outside: confirmed,
            dimensions: size.trim() ? Number(size) : null }
        : { provider: 'ollama' });
      apply(s);
      setApiKey('');
      setNote(kind === 'openai' ? `Tested: ${s.dimensions} numbers per vector. Saved.` : 'The local Ollama makes the vectors again.');
      void queryClient.invalidateQueries({ queryKey: queryKeys.indexHealth.all });
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  const reindexAll = async () => {
    setBusy(true);
    setError(null);
    try {
      const r = await reindexNotes('all');
      setNote(`${r.queued} notes are re-indexed in the background. Search by meaning returns when they are done.`);
      setStatus(await getEmbeddingProvider());
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  const hint = reindexHint(status);
  const field = 'w-full rounded-lg border border-apple-gray-200 bg-surface px-2.5 py-1.5 text-sm';
  const button = 'px-3 py-1.5 text-xs font-medium rounded-lg transition-colors disabled:opacity-50 disabled:cursor-not-allowed';
  const canSave = kind === 'ollama' ? status?.provider !== 'ollama' : Boolean(baseUrl.trim() && model.trim() && confirmed);

  return (
    <div className="bz-card bg-surface rounded-xl shadow-sm border border-apple-gray-200 p-5" data-testid="embedding-provider-card" data-ai-control>
      <h3 id="sc-embedding-model" className="text-base font-semibold text-apple-gray-900 mb-1 flex items-center gap-2">
        <Binary className="w-4 h-4 text-apple-gray-400" /> Search index model
      </h3>
      <p className="text-xs text-apple-gray-500 mb-3">{status ? embeddingSummary(status) : 'Loading…'}</p>

      <div className="flex flex-wrap gap-4 text-sm mb-3" role="radiogroup" aria-label="Who makes the vectors">
        <label className="inline-flex items-center gap-1.5">
          <input type="radio" name="embedding-provider" checked={kind === 'ollama'} onChange={() => setKind('ollama')} />
          Local Ollama (default)
        </label>
        <label className="inline-flex items-center gap-1.5">
          <input type="radio" name="embedding-provider" checked={kind === 'openai'} onChange={() => setKind('openai')} />
          OpenAI-compatible server
        </label>
      </div>

      {kind === 'openai' && (
        <div className="space-y-2 mb-3">
          <div className="grid gap-2 sm:grid-cols-2">
            <label className="text-xs text-apple-gray-600">Address
              <input className={field} value={baseUrl} onChange={(e) => setBaseUrl(e.target.value)} placeholder="https://api.openai.com/v1" data-suggest />
            </label>
            <label className="text-xs text-apple-gray-600">Model
              <input className={field} value={model} onChange={(e) => setModel(e.target.value)} placeholder="text-embedding-3-small" data-suggest />
            </label>
            <label className="text-xs text-apple-gray-600">API key
              <input className={field} type="password" autoComplete="off" value={apiKey} onChange={(e) => setApiKey(e.target.value)}
                placeholder={status?.has_key ? `A key is stored (${status.key_stored_in})` : 'Your key for this server'} />
            </label>
            <label className="text-xs text-apple-gray-600">Vector size (optional)
              <input className={field} inputMode="numeric" value={size} onChange={(e) => setSize(e.target.value.replace(/[^0-9]/g, ''))}
                placeholder="the model's own size" />
            </label>
          </div>
          <div className="flex gap-2 rounded-lg border border-warning/40 bg-warning/10 px-3 py-2 text-xs text-apple-gray-800" role="note">
            <AlertTriangle className="w-4 h-4 flex-none text-warning" aria-hidden="true" />
            <span>{OUTSIDE_WARNING}</span>
          </div>
          <label className="inline-flex items-center gap-1.5 text-xs text-apple-gray-700">
            <input type="checkbox" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} data-testid="embedding-confirm" />
            I understand: this server receives the text of my notes.
          </label>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className={`${button} bg-primary text-white`} disabled={busy || !canSave} onClick={() => void save()}>
          {busy ? <AiBubbles variant="dots" label="Testing" /> : kind === 'openai' ? 'Test and save' : 'Use the local Ollama'}
        </button>
        {status?.has_key && kind === 'ollama' && status.provider === 'ollama' && (
          <button type="button" className={`${button} bg-apple-gray-100 text-apple-gray-700`} disabled={busy}
            onClick={() => void saveEmbeddingProvider({ provider: 'ollama', clear_key: true })
              .then((s) => { apply(s); setNote('The stored key was deleted.'); }).catch((e) => setError(errorText(e)))}>
            Delete the stored key
          </button>
        )}
      </div>

      {hint && (
        <div className="mt-3 flex flex-wrap items-center gap-2 text-xs text-warning" data-testid="embedding-reindex">
          <span>{hint}</span>
          <button type="button" className={`${button} bg-apple-gray-100 text-apple-gray-700`} disabled={busy} onClick={() => void reindexAll()}>
            Re-index all notes
          </button>
        </div>
      )}
      {note && <p className="mt-2 text-xs text-apple-gray-600" role="status">{note}</p>}
      {error && <p className="mt-2 text-xs text-error" role="alert">{error}</p>}
    </div>
  );
}
