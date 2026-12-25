import { useCallback, useEffect, useState } from 'react';
import { FileUp, NotebookText } from 'lucide-react';
import { getNotebookState, signOutGoogle, startGoogleSignIn, type NotebookState } from '../../../../services/api';
import { useOptInFeature } from '../../../../hooks/useFeatureFlags';
import { readGoogleClient } from '../../../../utils/connections/googleClient';
import { DOCS_URL } from '../../../../utils/projectLinks';
import { getErrorMessage } from '../../../../utils/errorHandler';
import AiBubbles from '../../../common/AiBubbles';
import ConnectionCard, { inputClass } from './ConnectionCard';

export default function NotebookCard() {
  const on = useOptInFeature('notebook_export');
  const [state, setState] = useState<NotebookState | null>(null);
  const [clientId, setClientId] = useState('');
  const [secret, setSecret] = useState('');
  const [url, setUrl] = useState('');
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    try {
      const s = await getNotebookState();
      setState(s);
      if (s.problem) setError(s.problem);
      if (!s.waiting) setUrl('');
      if (s.signed_in) setSecret('');
      return s;
    } catch (e) { setError(getErrorMessage(e)); return null; }
  }, []);
  useEffect(() => { if (on) void load().then((s) => s && setClientId(s.client_id)); }, [on, load]);
  useEffect(() => {
    if (!url) return;
    const timer = window.setInterval(() => { void load(); }, 2000);
    return () => window.clearInterval(timer);
  }, [url, load]);

  const start = async (id = clientId, key = secret) => {
    setError('');
    try { setUrl((await startGoogleSignIn(id, key)).url); } catch (e) { setError(getErrorMessage(e)); }
  };
  const pick = async (file?: File) => {
    if (!file) return;
    try {
      const client = readGoogleClient(await file.text());
      setClientId(client.id);
      setSecret(client.secret); // kept in this field until the sign-in worked, for a second try
      await start(client.id, client.secret);
    } catch (e) { setError((e as Error).message); }
  };
  const signOut = async () => {
    setError('');
    try { await signOutGoogle(); setUrl(''); await load(); } catch (e) { setError(getErrorMessage(e)); }
  };

  return (
    <ConnectionCard id="sc-notebook-export" flag="notebook_export" title="NotebookLM" icon={<NotebookText className="w-4 h-4" />}
      text="Send a note or the notes of an account to a notebook, from the note menu and the account page. You see the exact text first. Sensitive and archived notes are never sent.">
      <div className="flex flex-col gap-3">
        <p className="text-sm text-apple-gray-700">Without a sign-in you can still save the text as a Markdown file and add it to a notebook by hand.</p>
        {state?.signed_in && !url ? (
          <div className="flex flex-wrap items-center gap-3 text-sm text-apple-gray-800"><span>Signed in to Google.</span>
            <button type="button" className="btn btn-secondary" onClick={signOut}>Sign out</button></div>
        ) : url ? (
          <div className="flex flex-col gap-2 text-sm text-apple-gray-800">
            <p><a className="text-primary underline" href={url} target="_blank" rel="noreferrer">Open the Google sign-in</a> in a browser on the computer Bublex runs on, and allow the access. If Google says <em>Access blocked</em>, add your address as a test user in your Google project first.</p>
            <AiBubbles variant="field" label="Waiting for your sign-in" />
            <button type="button" className="btn btn-secondary self-start" onClick={signOut}>Cancel</button>
          </div>
        ) : state && (
          <form className="flex flex-col gap-3" onSubmit={(e) => { e.preventDefault(); void start(); }}>
            <div className="flex flex-wrap items-center gap-3">
              <label className="btn btn-primary cursor-pointer inline-flex items-center gap-2 focus-within:ring-2">
                <FileUp className="w-4 h-4" aria-hidden="true" /> Choose the file from Google…
                <input type="file" accept=".json,application/json" className="sr-only" aria-label="Client file from Google" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; void pick(f); }} />
              </label>
              <span className="text-sm text-apple-gray-600">client_secret_….json, or enter the two values.{' '}
                <a className="text-primary underline" href={`${DOCS_URL}features/notebooklm/#connect-google`} target="_blank" rel="noreferrer">How to get this file</a></span>
            </div>
            <label className="text-sm text-apple-gray-800">Client ID of your Google project
              <input className={`${inputClass} mt-1`} spellCheck={false} placeholder="….apps.googleusercontent.com" value={clientId} onChange={(e) => setClientId(e.target.value)} />
            </label>
            <label className="text-sm text-apple-gray-800">Client secret
              <input type="password" autoComplete="off" className={`${inputClass} mt-1`} value={secret} onChange={(e) => setSecret(e.target.value)} />
            </label>
            <button type="submit" className="btn btn-secondary self-start" disabled={!clientId.trim() || !secret.trim()}>Sign in to Google</button>
          </form>
        )}
        {error && <p className="text-sm text-error" role="alert">{error}</p>}
      </div>
    </ConnectionCard>
  );
}
