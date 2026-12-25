/** Microsoft sign-in of one connected tool: the person enters a short code on microsoft.com; Bublex never sees the password. */
import { useCallback, useEffect, useState } from 'react';
import { getMicrosoft, pollMicrosoft, signOutMicrosoft, startMicrosoft, type MicrosoftFeature, type MicrosoftState } from '../../../../services/api';
import { getErrorMessage } from '../../../../utils/errorHandler';
import AiBubbles from '../../../common/AiBubbles';
import { inputClass } from './ConnectionCard';

interface Props {
  feature: MicrosoftFeature;
  /** What the extra permission is for, when the feature has one. */
  wideLabel?: string;
  onChange?: (signedIn: boolean) => void;
}

export default function MicrosoftSignIn({ feature, wideLabel, onChange }: Props) {
  const [state, setState] = useState<MicrosoftState | null>(null);
  const [clientId, setClientId] = useState('');
  const [tenant, setTenant] = useState('');
  const [wide, setWide] = useState(false);
  const [code, setCode] = useState<{ user_code: string; verification_uri: string; interval: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    try {
      const s = await getMicrosoft(feature);
      setState(s);
      setClientId(s.client_id);
      setTenant(s.tenant);
      setWide(s.wide);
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
    try { setCode(await startMicrosoft(feature, clientId, tenant, wide)); } catch (e) { setError(getErrorMessage(e)); }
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
          {wideLabel && state.wide_scope && (
            <label className="flex items-start gap-2 text-sm text-apple-gray-800"><input type="checkbox" className="mt-1" checked={wide} onChange={(e) => setWide(e.target.checked)} />
              <span>{wideLabel}. Your administrator may have to approve this.</span></label>
          )}
          <p className="text-xs text-apple-gray-600">You register an app in your own Microsoft tenant once. Permission it needs: {state.scope}{wide && state.wide_scope ? `, ${state.wide_scope}` : ''}. The steps are in the documentation.</p>
          <button type="button" className="btn btn-primary self-start" disabled={busy || !clientId.trim()} onClick={start}>Sign in to Microsoft</button>
        </>
      )}
      {error && <p className="text-sm text-error" role="alert">{error}</p>}
    </div>
  );
}
