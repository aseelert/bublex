import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useIsActiveTab } from '../../contexts/PageTabsContext';
import { Link } from 'react-router-dom';
import { CalendarClock, ClipboardPaste, ExternalLink, ListTodo, MessageSquarePlus, RefreshCw, Search, Settings as SettingsIcon, X } from 'lucide-react';
import { getAccounts, getSourcesSchedule, runSourcesNow, type PresalesLoopSummary } from '../../services/api';
import AddActivitiesCard from './AddActivitiesCard';
import PersonalSourcesLayout from './PersonalSourcesLayout';
import { errorText, isBusyConflict, itemKey, localDate } from './shared';
import {
  countBy, EMPTY_FILTERS, filterEntries, groupEntries, initials, overviewTiles, shortDate, toneFor, typeLabel, typeTone,
  type EntryFilters, type GroupBy, type RangeKey,
} from './presalesTimeline';
import BxSelect from '../common/BxSelect';

const SETTINGS_SOURCES = '/settings?section=my-sources';
const RANGES: { key: RangeKey; label: string }[] = [{ key: 'week', label: 'This week' }, { key: '30', label: 'Last 30 days' }, { key: 'all', label: 'All' }];

interface Props {
  enabled: boolean | null;
  data: PresalesLoopSummary | null;
  error: string;
  loading: boolean;
  onReload: () => void;
  /** Slots for the parts the classic page already renders (KPIs, charts, goals and lessons). */
  kpis: ReactNode;
  charts: ReactNode;
  pages: ReactNode;
}

const SETUP_STEPS = [
  { n: 1, title: 'Switch the feature on', text: 'Personal sources and PreSales Loop, in Settings → Admin → Features.', to: '/settings?section=admin', cta: 'Open Features' },
  { n: 2, title: 'Point to your ledger folder', text: 'Choose the folder of your PreSales Loop in Settings → My sources.', to: SETTINGS_SOURCES, cta: 'Open My sources' },
  { n: 3, title: 'Sync', text: 'Sync now reads the ledger. Entries show up here, notes and activities in your accounts.', to: SETTINGS_SOURCES, cta: 'Open sync' },
];

function EmptyState({ off }: { off: boolean }) {
  return (
    <section className="bx-psl-empty" aria-label="Set up the PreSales Loop">
      <div className="bx-psl-empty-ic" aria-hidden="true"><CalendarClock className="w-7 h-7" /></div>
      <h2>{off ? 'The PreSales Loop is switched off' : 'No ledger found yet'}</h2>
      <p>{off ? 'Three steps and your customer activities appear here as a timeline.' : 'The feature is on, but there is no ledger folder to read. Finish the steps below.'}</p>
      <ol>
        {SETUP_STEPS.map((s) => (
          <li key={s.n}>
            <span className="bx-psl-step" aria-hidden="true">{s.n}</span>
            <div><b>{s.title}</b><span>{s.text}</span></div>
            <Link className="bx-psl-pill" to={s.to}>{s.cta}</Link>
          </li>
        ))}
      </ol>
    </section>
  );
}

export default function PresalesLoopBubble({ enabled, data, error, loading, onReload, kpis, charts, pages }: Props) {
  const today = localDate();
  const [filters, setFilters] = useState<EntryFilters>(EMPTY_FILTERS);
  const [by, setBy] = useState<GroupBy>('week');
  const [sheet, setSheet] = useState(false);
  const [prefill, setPrefill] = useState<{ account: string; nonce: number } | null>(null);
  const [accountIds, setAccountIds] = useState<Record<string, number>>({});
  const [lastSync, setLastSync] = useState<string | null | undefined>(undefined);
  const [syncInfo, setSyncInfo] = useState('');
  const [syncing, setSyncing] = useState(false);
  const searchRef = useRef<HTMLInputElement>(null);
  const timers = useRef<number[]>([]);

  useEffect(() => () => timers.current.forEach((t) => window.clearTimeout(t)), []);

  const loadSchedule = useCallback(() => {
    getSourcesSchedule()
      .then((s) => setLastSync(s.status.last_finished ?? s.status.last_started ?? null))
      .catch(() => setLastSync(undefined));
  }, []);
  useEffect(() => {
    if (!enabled) return;
    loadSchedule();
    let alive = true;
    getAccounts()
      .then((list: { id: number; name: string }[]) => {
        if (alive) setAccountIds(Object.fromEntries(list.map((a) => [a.name.toLowerCase(), a.id])));
      })
      .catch(() => undefined);
    return () => { alive = false; };
  }, [enabled, loadSchedule]);

  // "/" jumps to the search, like everywhere else in the app (not while typing).
  // A page kept open in a background tab must not react to the shortcuts of the current page
  const tabActive = useIsActiveTab();
  const tabActiveRef = useRef(tabActive);
  tabActiveRef.current = tabActive;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!tabActiveRef.current) return;
      if (e.key !== '/' || e.metaKey || e.ctrlKey || e.altKey) return;
      const t = e.target as HTMLElement | null;
      if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
      if (!searchRef.current) return;
      e.preventDefault();
      searchRef.current.focus();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const syncNow = async () => {
    setSyncing(true);
    setSyncInfo('');
    try {
      const r = await runSourcesNow();
      setSyncInfo(r.started ? 'Sync started' : (r.reason || 'Could not start the sync'));
      if (r.started) {
        // the run takes a while; look again a little later
        timers.current.push(window.setTimeout(() => { onReload(); loadSchedule(); }, 6000));
      }
    } catch (e) {
      setSyncInfo(isBusyConflict(e) ? 'A sync is already running' : errorText(e, 'Could not start the sync'));
    } finally {
      setSyncing(false);
    }
  };

  const entries = useMemo(() => data?.recent ?? [], [data]);
  const shown = useMemo(() => filterEntries(entries, filters, today), [entries, filters, today]);
  const groups = useMemo(() => groupEntries(shown, by, today), [shown, by, today]);
  const accountsList = useMemo(() => countBy(entries, (e) => e.account), [entries]);
  const typesList = useMemo(() => countBy(entries, (e) => e.type), [entries]);
  const tiles = data ? overviewTiles(entries, data.by_account, data.by_outcome, data.todos.length, today) : null;
  const planned = useMemo(() => (data ? data.planned.filter((p) => !p.date || p.date >= today) : []), [data, today]);
  const filtering = filters.q !== '' || filters.account !== '' || filters.types.length > 0 || filters.range !== 'all';
  const set = (patch: Partial<EntryFilters>) => setFilters((f) => ({ ...f, ...patch }));
  const toggleType = (t: string) => set({ types: filters.types.includes(t) ? filters.types.filter((x) => x !== t) : [...filters.types, t] });
  const openSheet = (account?: string) => {
    setSheet(true);
    if (account) setPrefill({ account, nonce: Date.now() });
  };

  const found = !!data?.found;
  const status = enabled === false ? { tone: 'off', text: 'Off' } : found ? { tone: 'on', text: 'On · folder set' } : { tone: 'warn', text: 'On · no folder' };
  const accountLink = (name: string) => accountIds[name.toLowerCase()];

  const accountChip = (name: string) => {
    const id = accountLink(name);
    const inner = (
      <>
        <span className={`bx-psl-av bx-t-${toneFor(name)}`} aria-hidden="true">{initials(name)}</span>
        <span className="bx-psl-chip-t">{name}</span>
      </>
    );
    return id ? <Link to={`/accounts/${id}`} className="bx-psl-chip" title={`Open ${name}`}>{inner}</Link> : <span className="bx-psl-chip">{inner}</span>;
  };

  return (
    <PersonalSourcesLayout>
      <main className="bx-psl flex-1 overflow-y-auto">
        <div className="bx-psl-wrap">
          <header className="bx-psl-head">
            <div>
              <h1>PreSales Loop</h1>
              <p>
                Your year from the PreSales Loop ledger, read-only.{' '}
                {enabled ? <>Last sync: {lastSync === undefined ? '…' : lastSync ? lastSync.replace('T', ' ').slice(0, 16) : 'never'}.</> : null}
              </p>
            </div>
            <div className="bx-psl-act">
              <span className={`bx-psl-status is-${status.tone}`} role="status"><i aria-hidden="true" />{status.text}</span>
              {enabled && (
                <>
                  <button type="button" className="bx-psl-pill" onClick={() => void syncNow()} disabled={syncing}>
                    <RefreshCw className={syncing ? 'animate-spin' : ''} aria-hidden="true" /> Sync now
                  </button>
                  <button type="button" className="bx-psl-pill" onClick={onReload} disabled={loading}>
                    <RefreshCw className={loading ? 'animate-spin' : ''} aria-hidden="true" /> {loading ? 'Loading…' : 'Reload'}
                  </button>
                </>
              )}
              <Link to={SETTINGS_SOURCES} className="bx-psl-pill"><SettingsIcon aria-hidden="true" /> Settings</Link>
              {enabled && (
                <button type="button" className="bx-psl-pill is-pri" onClick={() => (sheet ? setSheet(false) : openSheet())} aria-expanded={sheet}>
                  <ClipboardPaste aria-hidden="true" /> Add activities
                </button>
              )}
            </div>
          </header>
          {syncInfo && <p className="bx-psl-note" role="status" aria-live="polite">{syncInfo}</p>}

          {enabled && sheet && <AddActivitiesCard variant="sheet" prefill={prefill} onClose={() => setSheet(false)} />}

          {enabled === false && <EmptyState off />}
          {enabled && loading && !data && (
            <div className="bx-psl-skel" role="status" aria-live="polite"><span className="sr-only">Reading the PreSales Loop…</span><i /><i /><i /><i /></div>
          )}
          {error && <div className="bx-psl-err" role="alert">{error}</div>}
          {enabled && data && !found && <EmptyState off={false} />}

          {enabled && data?.found && tiles && (
            <>
              <div className="bx-psl-tiles">
                <div className="bx-psl-tile bx-t-sky"><b>{tiles.thisWeek}</b><span>Entries this week</span></div>
                <div className="bx-psl-tile bx-t-mint"><b>{tiles.accounts}</b><span>Accounts covered</span></div>
                <div className="bx-psl-tile bx-t-butter"><b>{tiles.openNext}</b><span>Open next actions</span></div>
                <div className="bx-psl-tile bx-t-lilac"><b>{tiles.notLogged}</b><span>Not logged yet</span></div>
              </div>

              <div className="bx-psl-cols">
                <section aria-label="Entries">
                  <div className="bx-psl-filters">
                    <label className="bx-psl-search">
                      <Search aria-hidden="true" />
                      <input ref={searchRef} type="search" value={filters.q} onChange={(e) => set({ q: e.target.value })} placeholder="Search entries" aria-label="Search entries" />
                      <kbd aria-hidden="true">/</kbd>
                    </label>
                    <BxSelect value={filters.account} onChange={(e) => set({ account: e.target.value })} aria-label="Account" className="bx-psl-select">
                      <option value="">All accounts</option>
                      {accountsList.map((a) => <option key={a.value} value={a.value}>{a.value} ({a.count})</option>)}
                    </BxSelect>
                    <div role="group" aria-label="Date range" className="bx-psl-seg">
                      {RANGES.map((r) => (
                        <button key={r.key} type="button" aria-pressed={filters.range === r.key} onClick={() => set({ range: r.key })}>{r.label}</button>
                      ))}
                    </div>
                    <div role="group" aria-label="Group by" className="bx-psl-seg ml-auto">
                      {([['week', 'By week'], ['account', 'By account']] as const).map(([k, label]) => (
                        <button key={k} type="button" aria-pressed={by === k} onClick={() => setBy(k)}>{label}</button>
                      ))}
                    </div>
                  </div>
                  {typesList.length > 0 && (
                    <div role="group" aria-label="Types" className="bx-psl-types">
                      {typesList.map((t) => (
                        <button key={t.value} type="button" aria-pressed={filters.types.includes(t.value)} className={`bx-psl-type bx-t-${typeTone(t.value)}`} onClick={() => toggleType(t.value)}>
                          {typeLabel(t.value)} <small>{t.count}</small>
                        </button>
                      ))}
                      {filtering && <button type="button" className="bx-psl-clear" onClick={() => setFilters(EMPTY_FILTERS)}><X aria-hidden="true" /> Clear filters</button>}
                    </div>
                  )}

                  {groups.length === 0 ? (
                    <div className="bx-psl-none">
                      {entries.length === 0 ? 'No entries in the ledger yet.' : 'No entries match these filters.'}
                      {filtering && <button type="button" className="bx-psl-pill" onClick={() => setFilters(EMPTY_FILTERS)}>Clear filters</button>}
                    </div>
                  ) : groups.map((g) => (
                    <div key={g.key} className="bx-psl-group">
                      <h3>{g.label}<span>{g.entries.length}</span></h3>
                      <ol className="bx-psl-line">
                        {g.entries.map((e) => (
                          <li key={e.id} className="bx-psl-entry">
                            <div className="bx-psl-meta">
                              <time dateTime={e.date}>{shortDate(e.date)}</time>
                              {by === 'week' && e.account && accountChip(e.account)}
                              <span className={`bx-psl-type is-static bx-t-${typeTone(e.type)}`}>{typeLabel(e.type)}</span>
                              {e.outcome && <span className="bx-psl-out">{e.outcome.replace(/_/g, ' ')}</span>}
                              {e.role && <span className="bx-psl-out">{e.role}</span>}
                            </div>
                            <p className="bx-psl-title">{e.title}</p>
                            {e.notes && <p className="bx-psl-text">{e.notes}</p>}
                            <div className="bx-psl-acts">
                              {accountLink(e.account) && (
                                <Link to={`/accounts/${accountLink(e.account)}`} className="bx-psl-mini"><ExternalLink aria-hidden="true" /> Open account and notes</Link>
                              )}
                              <button type="button" className="bx-psl-mini" onClick={() => openSheet(e.account)}><MessageSquarePlus aria-hidden="true" /> Log follow-up</button>
                            </div>
                          </li>
                        ))}
                      </ol>
                    </div>
                  ))}
                  {data.entries > entries.length && (
                    <p className="bx-psl-foot">Showing the latest {entries.length} of {data.entries} entries.</p>
                  )}
                </section>

                <aside className="bx-psl-side">
                  <section className="bx-psl-box">
                    <h3><CalendarClock aria-hidden="true" /> Planned</h3>
                    <ul>
                      {planned.map((p) => (
                        <li key={itemKey(p)}>
                          <time>{p.date ? shortDate(p.date) : 'no date'}</time>
                          <span>{p.title}{p.account && <small> · {p.account}</small>}</span>
                        </li>
                      ))}
                      {planned.length === 0 && <li className="is-empty">Nothing planned from today.</li>}
                    </ul>
                  </section>
                  <section className="bx-psl-box">
                    <h3><ListTodo aria-hidden="true" /> Not logged yet</h3>
                    <p>Happened, but no date in the ledger yet. Add them with Add activities.</p>
                    <ul className="is-scroll">
                      {data.todos.map((t) => (
                        <li key={t.key}><span>{t.label}{t.account && <small> · {t.account}</small>}</span></li>
                      ))}
                      {data.todos.length === 0 && <li className="is-empty">All caught up.</li>}
                    </ul>
                  </section>
                </aside>
              </div>

              {kpis}
              {charts}
              {pages}
            </>
          )}
        </div>
      </main>
    </PersonalSourcesLayout>
  );
}
