import { useState } from 'react';
import { KeyRound, Loader2, PlugZap, Trash2 } from 'lucide-react';
import { deleteMondayToken, setMondayToken, testMondayToken } from '../../services/api';
import { errorText, inputClass } from './shared';
import { useUnsavedInput } from '../../hooks/useUnsavedInput';

const button = 'inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-apple-gray-100 text-apple-gray-800 text-sm font-medium hover:bg-apple-gray-200 disabled:opacity-50 disabled:cursor-not-allowed';

/** "Token saved (system credential store)" or "No token saved". */
export function tokenStatusText(tokenSet: boolean, storedIn?: string): string {
  return tokenSet ? `Token saved${storedIn ? ` (${storedIn})` : ''}` : 'No token saved';
}

/**
 * The monday.com API token. It goes straight to the backend, which keeps it in the system credential store;
 * the field is never pre-filled and the token is never shown again.
 */
export default function MondayTokenField({ initial }: { initial?: { token_set: boolean; token_stored_in: string } }) {
  const [token, setToken] = useState('');
  useUnsavedInput(!!token.trim(), true);
  const [tokenSet, setTokenSet] = useState(!!initial?.token_set);
  const [storedIn, setStoredIn] = useState(initial?.token_stored_in ?? '');
  const [busy, setBusy] = useState<'' | 'save' | 'test' | 'remove'>('');
  const [result, setResult] = useState<{ error: boolean; text: string } | null>(null);

  const act = async (kind: 'save' | 'test' | 'remove') => {
    setBusy(kind);
    setResult(null);
    try {
      if (kind === 'save') {
        const r = await setMondayToken(token.trim());
        setToken('');
        setTokenSet(r.token_set);
        setStoredIn(r.stored_in);
        setResult({ error: false, text: 'Token saved.' });
      } else if (kind === 'test') {
        const r = await testMondayToken();
        setResult(r.ok ? { error: false, text: `monday.com accepted the token${r.name ? `: signed in as ${r.name}` : ''}.` } : { error: true, text: r.error ?? 'monday.com did not accept the token.' });
      } else {
        const r = await deleteMondayToken();
        setTokenSet(r.token_set);
        setResult({ error: false, text: r.token_set ? 'Removed from the credential store; a token file from the settings file is still used.' : 'Token removed.' });
      }
    } catch (e) {
      setResult({ error: true, text: errorText(e, kind === 'save' ? 'Could not save the token.' : kind === 'test' ? 'Could not test the token.' : 'Could not remove the token.') });
    } finally {
      setBusy('');
    }
  };

  return (
    <div className="block">
      <label htmlFor="monday-token" className="block text-sm font-medium text-apple-gray-700 mb-1">API token</label>
      <div className="flex flex-wrap items-center gap-2">
        <input id="monday-token" type="password" autoComplete="off" spellCheck={false} value={token} onChange={(e) => setToken(e.target.value)}
          placeholder={tokenSet ? 'Paste a new token to replace the saved one' : 'Paste your monday.com token'} className={`${inputClass} flex-1 min-w-[12rem]`} />
        <button type="button" className={button} disabled={!!busy || token.trim().length < 8} onClick={() => void act('save')}>
          {busy === 'save' ? <Loader2 className="w-4 h-4 animate-spin" /> : <KeyRound className="w-4 h-4" />} Save
        </button>
        <button type="button" className={button} disabled={!!busy || !tokenSet} onClick={() => void act('test')}>
          {busy === 'test' ? <Loader2 className="w-4 h-4 animate-spin" /> : <PlugZap className="w-4 h-4" />} Test
        </button>
        <button type="button" className={button} disabled={!!busy || !tokenSet} onClick={() => void act('remove')}>
          {busy === 'remove' ? <Loader2 className="w-4 h-4 animate-spin" /> : <Trash2 className="w-4 h-4" />} Remove
        </button>
      </div>
      <div className="mt-1 text-xs" role="status" aria-live="polite">
        <span className={tokenSet ? 'text-green-700' : 'text-apple-gray-500'}>{tokenStatusText(tokenSet, storedIn)}</span>
        {result && <span className={`block mt-0.5 ${result.error ? 'text-error' : 'text-apple-gray-600'}`}>{result.text}</span>}
      </div>
      <span className="block mt-1 text-xs text-apple-gray-500">
        Create it in monday.com → Avatar → Developers → My access tokens. Stored in your system's credential store, never in Bublex's settings or database, and never shown again.
      </span>
    </div>
  );
}
