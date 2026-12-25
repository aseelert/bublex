/** Microsoft sign-in of one connected tool: the person enters a short code on microsoft.com; Bublex never sees the password. */
import { useCallback, useEffect, useState } from 'react';
import { getMicrosoft, pollMicrosoft, signOutMicrosoft, startMicrosoft, type MicrosoftFeature, type MicrosoftState } from '../../../../services/api';
import { getErrorMessage } from '../../../../utils/errorHandler';
import AiBubbles from '../../../common/AiBubbles';
import { inputClass } from './ConnectionCard';

export default function MicrosoftSignIn({ feature, onChange }: { feature: MicrosoftFeature; onChange?: (signedIn: boolean) => void }) {
  const [state, setState] = useState<MicrosoftState | null>(null);
  const [clientId, setClientId] = useState('');
  const [tenant, setTenant] = useState('');
  const [code, setCode] = useState<{ user_code: string; verification_uri: string; interval: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    try {
      const s = await getMicrosoft(feature);
      setState(s);
      setClientId(s.client_id);
      setTenant(s.tenant);
      if (s.pending) setCode({ ...s.pending, interval: 5 });
    } catch (e) { setError(getErrorMessage(e)); }
  }, [feature]);
  useEffect(() => { void load(); }, [load]);

  useEffect(() => {
    if (!code) return;
    let live = true;
    let timer = 0;
    const ask = async () => {
      try {
        const { state: now } = await pollMicrosoft(feature);
        if (!live) return;
        if (now === 'waiting') { timer = window.setTimeout(ask, code.interval * 1000); return; }
        setCode(null);
        await load();
        onChange?.(true);
      } catch (e) {
        if (live) { setCode(null); setError(getErrorMessage(e)); }
      }
    };
    timer = window.setTimeout(ask, code.interval * 1000);
    return () => { live = false; window.clearTimeout(timer); };
  }, [code, feature, load, onChange]);

  const start = async () => {
    setBusy(true);
    setError('');
    try { setCode(await startMicrosoft(feature, clientId, tenant)); } catch (e) { setError(getErrorMessage(e)); }
    setBusy(false);
  };
  const signOut = async () => {
    try { await signOutMicrosoft(feature); setCode(null); await load(); onChange?.(false); } catch (e) { setError(getErrorMessage(e)); }
  };

  if (!state) return error ? <p className="text-sm text-error" role="alert">{error}</p> : <AiBubbles variant="field" label="Reading the sign-in" />;
  return (
    <div className="flex flex-col gap-3">
      {state.signed_in ? (
        <div className="flex flex-wrap items-center gap-3 text-sm text-apple-gray-800">
          <span>Signed in to Microsoft.</span>
          <button type="button" className="btn btn-secondary" onClick={signOut}>Sign out</button>
        </div>
      ) : code ? (
        <div className="text-sm text-apple-gray-800 flex flex-col gap-2">
          <p>Open <a className="text-primary underline" href={code.verification_uri} target="_blank" rel="noreferrer">{code.verification_uri}</a> and enter this code:</p>
          <p className="text-2xl font-mono tracking-widest select-all">{code.user_code}</p>
          <AiBubbles variant="field" label="Waiting for your sign-in" />
          <button type="button" className="btn btn-secondary self-start" onClick={signOut}>Cancel</button>
        </div>
      ) : (
        <>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="text-sm text-apple-gray-800">Application (client) ID
              <input className={`${inputClass} mt-1`} value={clientId} spellCheck={false} placeholder="00000000-0000-0000-0000-000000000000" onChange={(e) => setClientId(e.target.value)} />
            </label>
            <label className="text-sm text-apple-gray-800">Tenant
              <input className={`${inputClass} mt-1`} value={tenant} spellCheck={false} onChange={(e) => setTenant(e.target.value)} />
            </label>
          </div>
          <p className="text-xs text-apple-gray-600">You register an app in your own Microsoft tenant once. Permissions it needs: {state.scopes.join(', ')}. The steps are in the documentation.</p>
          <button type="button" className="btn btn-primary self-start" disabled={busy || !clientId.trim()} onClick={start}>Sign in to Microsoft</button>
        </>
      )}
      {error && <p className="text-sm text-error" role="alert">{error}</p>}
    </div>
  );
}
