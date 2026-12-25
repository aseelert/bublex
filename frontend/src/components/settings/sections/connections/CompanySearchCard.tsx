import { useEffect, useState } from 'react';
import { Building2 } from 'lucide-react';
import { connectConfluence, disconnectConfluence, getCompanySearch, type CompanySearchState } from '../../../../services/api';
import { useOptInFeature } from '../../../../hooks/useFeatureFlags';
import { getErrorMessage } from '../../../../utils/errorHandler';
import ConnectionCard, { inputClass } from './ConnectionCard';
import MicrosoftSignIn from './MicrosoftSignIn';

export default function CompanySearchCard() {
  const on = useOptInFeature('company_search');
  const [state, setState] = useState<CompanySearchState | null>(null);
  const [form, setForm] = useState({ address: '', email: '', token: '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => { if (on) getCompanySearch().then(setState).catch((e) => setError(getErrorMessage(e))); }, [on]);

  const act = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError('');
    try { await fn(); } catch (e) { setError(getErrorMessage(e)); }
    setBusy(false);
  };
  const field = (key: keyof typeof form, label: string, placeholder: string, type = 'text') => (
    <label className="text-sm text-apple-gray-800">{label}
      <input type={type} autoComplete="off" spellCheck={false} className={`${inputClass} mt-1`} placeholder={placeholder} value={form[key]} onChange={(e) => setForm({ ...form, [key]: e.target.value })} />
    </label>
  );

  return (
    <ConnectionCard id="sc-company-search" flag="company_search" title="Company search" icon={<Building2 className="w-4 h-4" />}
      text="A button on the Search page that looks for the same words in Confluence and SharePoint. Only the words are sent, only when you click, and the results are not stored.">
      <div className="flex flex-col gap-5">
        <section className="flex flex-col gap-3">
          <h4 className="text-sm font-semibold text-apple-gray-900">Confluence</h4>
          {state?.confluence.connected ? (
            <div className="flex flex-wrap items-center gap-3 text-sm text-apple-gray-800"><span className="break-all">Connected to {state.confluence.address}</span>
              <button type="button" className="btn btn-secondary" disabled={busy} onClick={() => act(async () => { await disconnectConfluence(); setState(await getCompanySearch()); })}>Remove</button></div>
          ) : (
            <form className="flex flex-col gap-3" onSubmit={(e) => { e.preventDefault(); void act(async () => { setState(await connectConfluence(form)); setForm({ address: '', email: '', token: '' }); }); }}>
              <div className="grid gap-3 sm:grid-cols-2">
                {field('address', 'Address', 'https://acme.atlassian.net')}
                {field('email', 'E-mail (only for atlassian.net)', 'alex@acme.example')}
              </div>
              {field('token', 'API token, or personal access token of your own server', '', 'password')}
              <button type="submit" className="btn btn-primary self-start" disabled={busy || !form.address.trim() || form.token.trim().length < 10}>Connect</button>
            </form>
          )}
          {error && <p className="text-sm text-error" role="alert">{error}</p>}
        </section>
        <section className="flex flex-col gap-2">
          <h4 className="text-sm font-semibold text-apple-gray-900">SharePoint and OneDrive</h4>
          <MicrosoftSignIn feature="company_search" wideLabel="Also search SharePoint pages and lists, not only files" />
        </section>
      </div>
    </ConnectionCard>
  );
}
