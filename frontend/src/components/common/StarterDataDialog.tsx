import { useEffect, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { Database, FlaskConical, Lock, X } from 'lucide-react';
import { getStarters, loadStarter } from '../../services/api';
import type { StarterListing, StarterTemplate } from '../../types';
import { STARTER_DISMISSED_KEY, describeCounts, needsPassword, passwordReady, shouldOfferStarter } from '../../utils/starter/starter';
import { useEscapeClose } from '../../hooks/useDialogClose';
import { appStorage } from '../../utils/storage';

const readDismissed = (): boolean => {
  try {
    return appStorage.getItem(STARTER_DISMISSED_KEY) === '1';
  } catch {
    return false;
  }
};

/** First start: an empty Bublex offers the Example data. Asked again with ?starter=1. */
function StarterDataDialog() {
  const location = useLocation();
  const requested = new URLSearchParams(location.search).get('starter') === '1';
  const [listing, setListing] = useState<StarterListing | null>(null);
  const [closed, setClosed] = useState(false);
  const [loading, setLoading] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  // A protected template (none ships today) first asks for its password.
  const [asking, setAsking] = useState<StarterTemplate | null>(null);
  const [password, setPassword] = useState('');

  useEffect(() => {
    let alive = true;
    getStarters().then((l) => alive && setListing(l)).catch(() => undefined);
    return () => {
      alive = false;
    };
  }, []);

  // Esc closes for now without remembering it ("Skip" is what remembers).
  useEscapeClose(() => setClosed(true), !closed && !loading);

  if (closed || !shouldOfferStarter(listing, readDismissed(), requested)) return null;

  const dismiss = () => {
    try {
      appStorage.setItem(STARTER_DISMISSED_KEY, '1');
    } catch {
      /* private window: the dialog may show again, nothing is lost */
    }
    setClosed(true);
  };

  const choose = (template: StarterTemplate) => {
    if (needsPassword(template)) {
      setAsking(template);
      setPassword('');
      setError(null);
    } else {
      void load(template);
    }
  };

  const load = async (template: StarterTemplate, secret?: string) => {
    setLoading(template.id);
    setError(null);
    try {
      await loadStarter(template.id, secret);
      window.location.assign('/');
    } catch (e) {
      const detail = (e as { response?: { data?: { detail?: unknown } } })?.response?.data?.detail;
      setError(typeof detail === 'string' ? detail : 'The starter database could not be loaded. Nothing was changed.');
      setLoading(null);
    }
  };

  return (
    <div className="modal-backdrop" role="dialog" aria-label="Start with data">
      <div role="presentation" className="modal-content max-w-2xl" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-start justify-between gap-4 mb-2">
          <h2 className="text-xl font-semibold text-apple-gray-900">Welcome to Bublex</h2>
          <button onClick={dismiss} className="p-1.5 hover:bg-apple-gray-100 rounded-lg" aria-label="Start empty" disabled={loading !== null}>
            <X className="w-5 h-5 text-apple-gray-600" />
          </button>
        </div>
        <p className="text-sm text-apple-gray-600 mb-4">
          This installation is empty. You can start with ready-made data, or with nothing. Loading is possible only now, while there is no data of your own.
        </p>
        {error && <div className="mb-3 p-2 bg-error-light border border-error rounded-md text-xs text-error-dark">{error}</div>}
        <div className="grid gap-3 sm:grid-cols-2">
          {listing!.templates.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => choose(t)}
              disabled={loading !== null}
              className="text-left rounded-xl border border-apple-gray-200 p-4 hover:border-primary hover:bg-apple-gray-50 transition-colors disabled:opacity-60"
              data-testid={`starter-${t.id}`}
            >
              <div className="flex items-center gap-2 font-semibold text-apple-gray-900">
                <FlaskConical className="w-4 h-4 text-primary" />
                {t.name}
                {needsPassword(t) && <><Lock className="w-3.5 h-3.5 text-apple-gray-500" aria-hidden="true" /><span className="sr-only">Password protected</span></>}
              </div>
              <p className="text-xs text-apple-gray-600 mt-1.5">{t.description}</p>
              <p className="text-[11px] text-apple-gray-500 mt-2">{loading === t.id ? 'Loading…' : needsPassword(t) ? `Password protected · ${describeCounts(t)}` : describeCounts(t)}</p>
            </button>
          ))}
        </div>
        {asking && (
          <form
            className="mt-4 rounded-xl border border-apple-gray-200 p-3 space-y-2"
            onSubmit={(e) => {
              e.preventDefault();
              if (passwordReady(password)) void load(asking, password);
            }}
          >
            <label className="block text-xs font-medium text-apple-gray-700" htmlFor="starter-password">
              Password for {asking.name}
            </label>
            <input
              id="starter-password"
              type="password"
              autoFocus
              autoComplete="off"
              className="input text-sm"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="The password you were given"
              data-testid="starter-password"
            />
            <p className="text-[11px] text-apple-gray-500">This starter database is password protected. Enter the password you were given.</p>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => { setAsking(null); setPassword(''); setError(null); }} disabled={loading !== null} className="px-3 py-1.5 text-xs font-medium bg-apple-gray-200 text-apple-gray-700 rounded-md hover:bg-apple-gray-300 disabled:opacity-50">
                Cancel
              </button>
              <button type="submit" disabled={loading !== null || !passwordReady(password)} className="px-3 py-1.5 text-xs font-medium bg-primary text-white rounded-md hover:bg-primary-hover disabled:opacity-50">
                {loading ? 'Loading…' : `Load ${asking.name}`}
              </button>
            </div>
          </form>
        )}
        <div className="flex justify-between items-center mt-4">
          <span className="inline-flex items-center gap-1 text-[11px] text-apple-gray-500">
            <Database className="w-3 h-3" /> A safety copy of the empty database is kept.
          </span>
          <button onClick={dismiss} disabled={loading !== null} className="px-3 py-1.5 text-xs font-medium bg-apple-gray-200 text-apple-gray-700 rounded-md hover:bg-apple-gray-300 disabled:opacity-50">
            Start empty
          </button>
        </div>
      </div>
    </div>
  );
}

export default StarterDataDialog;
