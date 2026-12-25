import { useEffect, useRef, useState } from 'react';
import { Building2, ExternalLink } from 'lucide-react';
import { searchCompanyPages, type CompanySearchResult } from '../../services/api';
import { useOptInFeature } from '../../hooks/useFeatureFlags';
import { getErrorMessage } from '../../utils/errorHandler';
import AiBubbles from '../common/AiBubbles';

/** Search Confluence and SharePoint for the submitted words. Asks only on a click; a new search clears the list. */
export default function CompanySearch({ query, run }: { query: string; run: number }) {
  const on = useOptInFeature('company_search');
  const [result, setResult] = useState<CompanySearchResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const seq = useRef(0);
  useEffect(() => { seq.current += 1; setResult(null); setBusy(false); setError(''); }, [query, run]);

  if (!on || !query.trim()) return null;
  const search = async () => {
    const mine = ++seq.current;
    setBusy(true);
    setError('');
    try {
      const r = await searchCompanyPages(query.trim());
      if (mine === seq.current) setResult(r);
    } catch (e) { if (mine === seq.current) setError(getErrorMessage(e)); }
    if (mine === seq.current) setBusy(false);
  };
  const problems = result?.sources.filter((s) => s.error) ?? [];

  return (
    <section className="bg-surface rounded-xl border border-apple-gray-200 mb-4 px-4 py-3 flex flex-col gap-3" aria-label="Company pages">
      <div className="flex flex-wrap items-center gap-2">
        <Building2 className="w-4 h-4 text-primary" />
        <span className="text-sm font-semibold text-apple-gray-900">Company pages</span>
        {result && <span className="text-xs text-apple-gray-600">{result.pages.length} {result.pages.length === 1 ? 'page' : 'pages'}</span>}
        <button type="button" className="btn btn-secondary ml-auto" disabled={busy} onClick={search}>{result ? 'Search again' : 'Search Confluence and SharePoint'}</button>
      </div>
      {!result && !busy && !error && <p className="text-xs text-apple-gray-600">Sends the words “{query.trim()}” to the services you connected.</p>}
      {busy && <AiBubbles variant="field" label="Searching company pages" />}
      {error && <p className="text-sm text-error" role="alert">{error}</p>}
      {problems.map((s) => <p key={s.name} className="text-sm text-error" role="alert">{s.error}</p>)}
      {result && !busy && result.pages.length === 0 && !problems.length && <p className="text-sm text-apple-gray-700">No page has all of these words.</p>}
      {result && !busy && result.pages.length > 0 && (
        <ul className="flex flex-col divide-y divide-apple-gray-100">
          {result.pages.map((p) => (
            <li key={p.url} className="py-2">
              <a href={p.url} target="_blank" rel="noopener noreferrer" className="text-sm font-medium text-primary hover:underline break-words">{p.title}<ExternalLink className="inline w-3 h-3 ml-1" aria-hidden="true" /></a>
              <p className="text-xs text-apple-gray-600">{[p.source, p.place, p.changed?.split('-').reverse().join('.')].filter(Boolean).join(' · ')}</p>
              {p.excerpt && <p className="text-sm text-apple-gray-700 break-words">{p.excerpt}</p>}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
