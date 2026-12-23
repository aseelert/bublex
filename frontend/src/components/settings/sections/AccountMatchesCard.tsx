import { useCallback, useEffect, useRef, useState } from 'react';
import { ChevronDown, ChevronRight, Link2, Save } from 'lucide-react';
import { getAccountMatches, updatePersonalSources, type AccountMatches, type PersonalSources } from '../../../services/api';
import { card as cardBase, errorText, inputClass as input } from '../../personal-sources/shared';
import LinesField from '../../personal-sources/LinesField';
import { aliasesToText, applyChanges, choiceOf, DONT_SYNC, matchCounts, SOURCE_LABEL, textToAliases, visibleRows, type MatchChoice } from './accountMatches';
import BxSelect from '../../common/BxSelect';
import { useUnsavedInput } from '../../../hooks/useUnsavedInput';

const card = `${cardBase} p-5`;
const secondary = 'inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-apple-gray-100 text-apple-gray-800 text-sm font-medium hover:bg-apple-gray-200 transition-colors disabled:opacity-50 disabled:cursor-not-allowed';
const AUTO = 'auto';

/** The 403 of a switched-off feature reads better as a sentence than as the backend's detail. */
const loadError = (error: unknown) =>
  (error as { response?: { status?: number } })?.response?.status === 403
    ? 'Account matching is not available: My sources are switched off.'
    : errorText(error, 'Could not load the account matches.');

/**
 * Which Bublex account each wiki page, PreSales Loop account and monday.com account belongs to.
 * Edits stay in a draft until Save, which sends the full account_map and the name aliases.
 */
export default function AccountMatchesCard({ savedMap, aliases, refreshKey, onSaved, onMessage }: {
  savedMap: Record<string, number>;
  aliases: Record<string, string[]>;
  /** Changes when the rest of My sources was saved, so new sources show up. */
  refreshKey: number;
  onSaved: (d: PersonalSources) => void;
  onMessage: (message: { type: 'success' | 'error'; text: string }) => void;
}) {
  const [matches, setMatches] = useState<AccountMatches | null>(null);
  const [error, setError] = useState('');
  const [changes, setChanges] = useState<Record<string, MatchChoice>>({});
  const [aliasText, setAliasText] = useState(() => aliasesToText(aliases));
  useUnsavedInput(Object.keys(changes).length > 0 || aliasText !== aliasesToText(aliases), true);
  const [onlyUnmatched, setOnlyUnmatched] = useState(false);
  const [query, setQuery] = useState('');
  const [showAliases, setShowAliases] = useState(false);
  const [saving, setSaving] = useState(false);
  // Only the latest request may set state: an older, slower answer is dropped, and none lands after unmount.
  const seq = useRef(0);
  useEffect(() => () => { seq.current = -1; }, []);

  const load = useCallback(async () => {
    const mine = ++seq.current;
    setError('');
    try {
      const m = await getAccountMatches();
      if (seq.current === mine) setMatches(m);
    } catch (e) {
      if (seq.current === mine) { setMatches(null); setError(loadError(e)); }
    }
  }, []);
  useEffect(() => { void load(); }, [load, refreshKey]);

  const save = async () => {
    setSaving(true);
    try {
      const d = await updatePersonalSources({ account_map: applyChanges(savedMap, changes), account_aliases: textToAliases(aliasText) });
      if (seq.current < 0) return;
      setChanges({});
      setAliasText(aliasesToText(d.config.account_aliases ?? {}));
      onSaved(d);
      onMessage({ type: 'success', text: 'Account matches saved' });
      void load();
    } catch (e) {
      onMessage({ type: 'error', text: errorText(e, 'Could not save the account matches') });
    } finally {
      if (seq.current >= 0) setSaving(false);
    }
  };

  const rows = matches?.sources ?? [];
  const counts = matchCounts(rows);
  const shown = visibleRows(rows, onlyUnmatched, query);
  const pending = Object.keys(changes).length;
  const pick = (key: string, value: string) =>
    setChanges({ ...changes, [key]: value === AUTO ? null : Number(value) });

  return (
    <div className={card}>
      <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
        <h3 id="sc-account-matches" className="text-base font-semibold text-apple-gray-900 flex items-center gap-2"><Link2 className="w-4 h-4 text-apple-gray-400" /> Accounts</h3>
        {matches && rows.length > 0 && (
          <span className="text-xs text-apple-gray-500" data-testid="match-counts">{counts.matched} matched · {counts.unmatched} unmatched · {counts.skipped} not synced</span>
        )}
      </div>
      <p className="text-xs text-apple-gray-500 mb-3">Which Bublex account each account in your sources belongs to. Automatic matches by name; pick an account where it guesses wrong.</p>

      {!matches && !error && <p className="text-sm text-apple-gray-500" role="status">Loading accounts…</p>}
      {error && <p className="text-sm text-error" role="alert">{error}</p>}
      {matches && matches.accounts.length === 0 && (
        <p className="text-sm text-amber-700 mb-3">There are no accounts in Bublex yet. Accounts are never created from your sources: create them first, then match them here.</p>
      )}
      {matches && rows.length === 0 && (
        <p className="text-sm text-apple-gray-600">No accounts found in your sources yet. Set a wiki folder, the PreSales Loop or monday.com boards above and save.</p>
      )}

      {rows.length > 0 && (
        <>
          <div className="flex flex-wrap items-center gap-3 mb-3 text-sm">
            <input className={`${input} max-w-xs`} type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Filter by name" aria-label="Filter accounts" />
            <label className="flex items-center gap-2 text-apple-gray-700">
              <input type="checkbox" checked={onlyUnmatched} onChange={(e) => setOnlyUnmatched(e.target.checked)} /> Show only unmatched
            </label>
          </div>
          <div className="max-h-96 overflow-y-auto border border-apple-gray-200 rounded-lg">
            <table className="w-full text-sm">
              <thead className="bg-apple-gray-50 text-left text-xs text-apple-gray-500 sticky top-0">
                <tr><th scope="col" className="px-3 py-2 font-medium">In your sources</th><th scope="col" className="px-3 py-2 font-medium">Source</th><th scope="col" className="px-3 py-2 font-medium">Bublex account</th></tr>
              </thead>
              <tbody>
                {shown.map((r) => {
                  const choice = choiceOf(r, changes);
                  return (
                    <tr key={`${r.source}:${r.key}`} className="border-t border-apple-gray-100">
                      <td className="px-3 py-1.5 text-apple-gray-800">{r.title}{r.state === 'unmatched' && <span className="ml-2 text-xs text-amber-700">unmatched</span>}</td>
                      <td className="px-3 py-1.5"><span className="px-1.5 py-0.5 rounded bg-apple-gray-100 text-xs text-apple-gray-600">{SOURCE_LABEL[r.source] ?? r.source}</span></td>
                      <td className="px-3 py-1.5">
                        <BxSelect className="w-full px-2 py-1 border border-apple-gray-300 rounded-lg bg-surface" aria-label={`Bublex account for ${r.title}`}
                          value={choice === null ? AUTO : String(choice)} onChange={(e) => pick(r.key, e.target.value)}>
                          <option value={AUTO}>Automatic: {r.auto ? r.auto.name : 'no match'}</option>
                          {matches?.accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
                          <option value={DONT_SYNC}>Don&apos;t sync</option>
                        </BxSelect>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            {shown.length === 0 && <p className="px-3 py-2 text-sm text-apple-gray-500">No account fits the filter.</p>}
          </div>
        </>
      )}

      <button type="button" className="mt-4 inline-flex items-center gap-1.5 text-sm font-medium text-apple-gray-700" onClick={() => setShowAliases(!showAliases)}
        aria-expanded={showAliases} aria-controls="account-aliases">
        {showAliases ? <ChevronDown className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />} Advanced: name aliases
      </button>
      {showAliases && (
        <div id="account-aliases" className="mt-3">
          <LinesField label="One alias per line: short = long name, other long name" rows={3} placeholder="uc = umbrella&#10;si = stark, industries"
            value={aliasText} onCommit={setAliasText}
            hint="Used by automatic matching, so a short name in a source finds the account with the long name." />
        </div>
      )}

      <div className="mt-4 flex items-center gap-3">
        <button type="button" className={secondary} onClick={() => void save()} disabled={saving || (!matches && !error)}><Save className="w-4 h-4" /> {saving ? 'Saving…' : 'Save matches'}</button>
        {pending > 0 && <span className="text-xs text-apple-gray-500" role="status">{pending} unsaved change{pending === 1 ? '' : 's'}</span>}
      </div>
    </div>
  );
}
