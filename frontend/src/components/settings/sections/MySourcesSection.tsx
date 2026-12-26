/**
 * Settings → My sources: eight tabs (utils/settings/sourcesTabs.ts), kept in `?tab=` by SettingsTabs.
 * Overview (tiles per source + feature switches) · Wiki · Documents · Loop & tasks (PreSales Loop, Bob Shell,
 * monday.com) · Playbooks · News · Accounts · Sync (Save, Preview, Sync now, schedule).
 * Folders and feeds save themselves; the other fields wait for Save, and the bar under the tabs shows that on
 * every tab. The card → tab map of "Find a setting" is in settingsSearch.ts.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { BookMarked, BookOpen, Bot, CalendarClock, CheckCircle2, ChevronDown, ChevronRight, Eye, FileText, FolderOpen, LayoutDashboard, LayoutGrid, LineChart, Newspaper, RefreshCw, Save, SlidersHorizontal, XCircle } from 'lucide-react';
import {
  getAccounts,
  getPersonalSources,
  getPersons,
  getPlaybooks,
  getSourcesSchedule,
  runSourcesNow,
  type SourcesSchedule,
  syncPersonalSources,
  updatePersonalSources,
  type PersonalSources,
  type PersonalSourcesConfig,
  type PersonalSourcesSyncReport,
  type NewsFeed,
  type MondayBoard,
} from '../../../services/api';
import type { Person } from '../../../types';
import { card as cardBase, errorText, inputClass as input, isBusyConflict } from '../../personal-sources/shared';
import LinesField from '../../personal-sources/LinesField';
import MondayTokenField from '../../personal-sources/MondayTokenField';
import FolderChips from '../../personal-sources/FolderChips';
import WikiFolderCheck from '../../personal-sources/WikiFolderCheck';
import NewsFeedsEditor from '../../personal-sources/NewsFeedsEditor';
import NewsSwitchButton from '../../personal-sources/NewsSwitchButton';
import { useAutosave } from '../../personal-sources/useAutosave';
import { documentsReportLines, documentsStatusText, missingFolders } from '../../personal-sources/documentFolders';
import { getFeatureFlags, setFeatureFlag, type FeatureFlag } from '../../../services/api/admin.api';
import { SectionHeader } from './SectionHeader';
import AccountMatchesCard from './AccountMatchesCard';
import BxSelect from '../../common/BxSelect';
import AiBubbles from '../../common/AiBubbles';
import { SettingsTabs, SettingsTabPanel, useSettingsTab } from '../SettingsTabs';
import { SOURCES_DEFAULT_TAB, SOURCES_TAB_IDS, type SourcesTab } from '../../../utils/settings/sourcesTabs';
import { sourceTiles, sourcesTabBadges, type SourceTile } from '../../personal-sources/sourcesOverview';
import { useUnsavedInput } from '../../../hooks/useUnsavedInput';

interface MySourcesSectionProps {
  onMessage: (message: { type: 'success' | 'error'; text: string }) => void;
  /** Opens Settings → Admin at the Features block. */
  onOpenFeatures?: () => void;
}

/** The feature switches that belong to My sources, in the order they are shown. */
export const SOURCE_FLAGS = ['personal_sources', 'personal_sources_presales_loop', 'personal_sources_default_plays', 'personal_sources_builtin_playbooks', 'personal_sources_play_status', 'personal_sources_verify_people', 'personal_sources_knowledge_pages', 'personal_sources_monday', 'personal_sources_news'] as const;

/** What a feature switch does, in a few words, for the card on top of My sources. */
const FLAG_SHORT: Record<string, string> = {
  personal_sources: 'Wiki, documents, Bob, the sync and the account overview',
  personal_sources_presales_loop: 'The PreSales Loop page and its entries (needs Personal sources)',
  personal_sources_default_plays: 'Shipped plays when no plays file is set (needs Personal sources)',
  personal_sources_builtin_playbooks: 'Shipped sales methods as playbooks (needs Personal sources)',
  personal_sources_verify_people: 'Checks names, units and titles in playbook answers (needs Personal sources)',
  personal_sources_play_status: 'Opportunity or gap per play on the account (needs Personal sources)',
  personal_sources_knowledge_pages: 'Wiki pages that name no customer answer questions on every account (needs Personal sources)',
  personal_sources_monday: 'monday.com boards (needs Personal sources)',
  personal_sources_news: 'Public news feeds (needs Personal sources)',
};

/** Switches for the My sources features, with a link to the full list in Settings → Admin → Features. */
function FeaturesCard({ onOpenFeatures, onChanged }: { onOpenFeatures?: () => void; onChanged: () => void }) {
  const [flags, setFlags] = useState<FeatureFlag[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState('');
  const load = useCallback(() => {
    getFeatureFlags().then((all) => setFlags(SOURCE_FLAGS.map((k) => all.find((f) => f.key === k)).filter((f): f is FeatureFlag => !!f))).catch(() => setFlags([]));
  }, []);
  useEffect(() => { load(); }, [load]);
  const toggle = async (f: FeatureFlag) => {
    setBusy(f.key);
    setError('');
    try {
      const updated = await setFeatureFlag(f.key, !f.enabled);
      setFlags((prev) => prev.map((x) => (x.key === updated.key ? updated : x)));
      window.dispatchEvent(new CustomEvent('feature-flags-changed'));
      onChanged();
    } catch (e) {
      setError(errorText(e, 'Could not change the feature.'));
    } finally {
      setBusy(null);
    }
  };
  if (flags.length === 0) return null;
  const sourcesOn = flags.find((f) => f.key === 'personal_sources')?.enabled;
  return (
    <div className={`${card} bx-cs-features`} data-testid="features-card">
      <div className="flex items-center justify-between mb-3">
        <h3 id="sc-sources-features" className="text-base font-semibold text-apple-gray-900 flex items-center gap-2"><SlidersHorizontal className="w-4 h-4 text-apple-gray-400" /> Features</h3>
        {onOpenFeatures && <button type="button" onClick={onOpenFeatures} className="text-sm font-medium text-primary hover:underline">All features in Settings → Admin →</button>}
      </div>
      <ul className="divide-y divide-apple-gray-200">
        {flags.map((f) => {
          const dependent = f.key !== 'personal_sources';
          return (
            <li key={f.key} className="bx-cs-feat flex items-center gap-4 py-2.5">
              <div className="min-w-0 flex-1">
                <div className="text-sm font-medium text-apple-gray-900">{f.label}</div>
                <div className="text-xs text-apple-gray-500">{FLAG_SHORT[f.key] ?? f.description}{dependent && !sourcesOn ? ' · inactive until Personal sources is on' : ''}</div>
              </div>
              <span className={`w-6 text-right text-xs font-semibold ${f.enabled ? 'text-success-dark' : 'text-apple-gray-500'}`}>{f.enabled ? 'On' : 'Off'}</span>
              <button type="button" role="switch" aria-checked={f.enabled} aria-label={`${f.label}: ${f.enabled ? 'enabled' : 'disabled'}`} disabled={busy === f.key} onClick={() => void toggle(f)}
                className={`relative inline-flex h-6 w-11 flex-shrink-0 items-center rounded-full transition-colors disabled:opacity-60 ${f.enabled ? 'bg-primary' : 'bg-apple-gray-300'}`}>
                <span className={`inline-block h-5 w-5 rounded-full bg-white shadow transition-transform ${f.enabled ? 'translate-x-5' : 'translate-x-0.5'}`} />
              </button>
            </li>
          );
        })}
      </ul>
      {error && <p className="mt-2 text-sm text-error" role="alert">{error}</p>}
    </div>
  );
}

const card = `${cardBase} p-5`;
const EMPTY_MONDAY: NonNullable<PersonalSourcesConfig['monday']> = { me: '', boards: [] };
const ACCOUNT_LIST_ID = 'my-sources-accounts';
const primary = 'inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-primary text-white text-sm font-medium hover:bg-primary-hover transition-colors disabled:opacity-50 disabled:cursor-not-allowed';
const secondary = 'inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-apple-gray-100 text-apple-gray-800 text-sm font-medium hover:bg-apple-gray-200 transition-colors disabled:opacity-50 disabled:cursor-not-allowed';

function Found({ ok, text }: { ok: boolean; text: string }) {
  return (
    <span className={`inline-flex items-center gap-1 text-xs ${ok ? 'text-green-700' : 'text-apple-gray-500'}`}>
      {ok ? <CheckCircle2 className="w-3.5 h-3.5" /> : <XCircle className="w-3.5 h-3.5" />} {text}
    </span>
  );
}

function Field({ label, hint, value, onChange, placeholder, list }: {
  label: string; hint?: string; value: string; onChange: (v: string) => void; placeholder?: string; list?: string;
}) {
  return (
    <label className="block">
      <span className="block text-sm font-medium text-apple-gray-700 mb-1">{label}</span>
      <input className={input} value={value} onChange={(e) => onChange(e.target.value)} spellCheck={false} placeholder={placeholder} list={list} />
      {hint && <span className="block mt-1 text-xs text-apple-gray-500">{hint}</span>}
    </label>
  );
}

/** Lines of a text box as a list: trimmed, empty lines left out. */
export const textToLines = (text: string) => text.split('\n').map((l) => l.trim()).filter(Boolean);

/** Feeds whose URL is not https: they are still saved, but the user is told. */
export const feedWarnings = (feeds: NewsFeed[]) =>
  feeds.filter((f) => !/^https:\/\//i.test(f.url)).map((f) => `${f.name}: not an https URL (${f.url})`);

/** monday.com boards as editable text: "id | account" or "id | column:Account" per line, and back. */
export const boardsToText = (boards: MondayBoard[]) =>
  boards.map((b) => `${b.id} | ${b.account_column ? `column:${b.account_column}` : b.account ?? ''}`).join('\n');
export const textToBoards = (text: string): MondayBoard[] =>
  text.split('\n').map((l) => l.split('|').map((x) => x.trim())).filter((p) => /^\d+$/.test(p[0] ?? ''))
    .map(([id, target = '']) => (target.startsWith('column:') ? { id, account_column: target.slice(7).trim() } : { id, account: target }));

/** Feeds as editable text: "name | url | accounts" per line, and back. */
export const feedsToText = (feeds: NewsFeed[]) =>
  feeds.map((f) => [f.name, f.url, (f.accounts ?? ['*']).join(', ')].join(' | ')).join('\n');
export const textToFeeds = (text: string): NewsFeed[] =>
  text.split('\n').map((l) => l.split('|').map((x) => x.trim())).filter((p) => p.length >= 2 && p[1])
    .map(([name, url, accounts]) => ({ name: name || url, url, accounts: accounts ? accounts.split(',').map((a) => a.trim()).filter(Boolean) : ['*'] }));

/** One line per number in a sync report, e.g. "notes 20 · activities 12". */
export const reportLine = (counts: Record<string, number>) =>
  Object.keys(counts).length ? Object.entries(counts).map(([k, v]) => `${k} ${v}`).join(' · ') : 'nothing';

const DAYS = ['daily', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'];

/** "created notes 2 · updated notes 187" for the last scheduled run. */
export const lastRunText = (r?: SourcesSchedule['status']['last_result']) => {
  if (!r) return 'never';
  if (!r.ok) return `failed: ${r.error ?? 'see the log'}`;
  const parts = [`new ${reportLine(r.sync?.created ?? {})}`, `updated ${reportLine(r.sync?.updated ?? {})}`];
  const failed = (r.commands ?? []).filter((c) => !c.ok).length;
  return parts.join(' · ') + (failed ? ` · ${failed} pre-sync command(s) failed` : '');
};

function ScheduleCard({ cfg, setCfg, className = '' }: { cfg: PersonalSourcesConfig; setCfg: (c: PersonalSourcesConfig) => void; className?: string }) {
  const [st, setSt] = useState<SourcesSchedule | null>(null);
  const [runInfo, setRunInfo] = useState<{ error: boolean; text: string } | null>(null);
  const mounted = useRef(true);
  const reloadTimer = useRef<number | undefined>(undefined);
  useEffect(() => () => { mounted.current = false; window.clearTimeout(reloadTimer.current); }, []);
  const load = useCallback(() => {
    getSourcesSchedule().then((s) => { if (mounted.current) setSt(s); }).catch(() => { if (mounted.current) setSt(null); });
  }, []);
  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    if (!st?.status.running) return;
    const t = window.setInterval(load, 5000);
    return () => window.clearInterval(t);
  }, [st?.status.running, load]);
  const sched = cfg.schedule ?? { enabled: false, day: 'monday', time: '06:00' };
  const setSched = (patch: Partial<typeof sched>) => setCfg({ ...cfg, schedule: { ...sched, ...patch } });
  const runNow = async () => {
    setRunInfo(null);
    try {
      const r = await runSourcesNow();
      if (!r.started && mounted.current) setRunInfo({ error: false, text: r.reason ?? 'Not started: a run is already going on.' });
    } catch (error) {
      if (!mounted.current) return;
      setRunInfo(isBusyConflict(error)
        ? { error: false, text: errorText(error, 'A sync is already running. Try again when it is done.') }
        : { error: true, text: errorText(error, 'Could not start the run.') });
    }
    window.clearTimeout(reloadTimer.current);
    reloadTimer.current = window.setTimeout(load, 800);
  };
  const preSync = st?.pre_sync_commands ?? [];
  return (
    <div className={`${card} ${className}`.trim()}>
      <h3 id="sc-sources-schedule" className="text-base font-semibold text-apple-gray-900 flex items-center gap-2 mb-4"><CalendarClock className="w-4 h-4 text-apple-gray-400" /> Schedule</h3>
      <div className="flex flex-wrap items-center gap-3 text-sm">
        <label className="flex items-center gap-2"><input type="checkbox" checked={!!sched.enabled} onChange={(e) => setSched({ enabled: e.target.checked })} /> Sync all sources automatically</label>
        <BxSelect className="px-2 py-1.5 border border-apple-gray-300 rounded-lg bg-surface" value={sched.day ?? 'monday'} onChange={(e) => setSched({ day: e.target.value })} aria-label="Day">
          {DAYS.map((d) => <option key={d} value={d}>{d === 'daily' ? 'every day' : `every ${d}`}</option>)}
        </BxSelect>
        <input type="time" className="px-2 py-1.5 border border-apple-gray-300 rounded-lg bg-surface" value={sched.time ?? '06:00'} onChange={(e) => setSched({ time: e.target.value })} aria-label="Time" />
        <button type="button" onClick={() => void runNow()} disabled={!!st?.status.running} className={secondary}>
          <RefreshCw className={`w-4 h-4 ${st?.status.running ? 'animate-spin' : ''}`} /> {st?.status.running ? 'Running…' : 'Run now'}
        </button>
      </div>
      {runInfo && <p className={`mt-2 text-sm ${runInfo.error ? 'text-error' : 'text-apple-gray-600'}`} role={runInfo.error ? 'alert' : 'status'}>{runInfo.text}</p>}
      <div className="mt-3 text-xs text-apple-gray-500 space-y-0.5">
        <div>Next run: {st?.next_run ? st.next_run.replace('T', ' ') : sched.enabled ? 'after saving' : 'off'}. A run missed while the computer was asleep is caught up within 15 minutes.</div>
        <div>Last run: {st?.status.last_started ? `${st.status.last_started.replace('T', ' ')} (${st.status.trigger}) · ${lastRunText(st.status.last_result)}` : 'never'}</div>
        {preSync.length > 0 && (
          <div>Before each run: {preSync.map((c) => <code key={c} className="mx-1 px-1 rounded bg-apple-gray-100">{c.length > 70 ? `${c.slice(0, 70)}…` : c}</code>)} (set in the settings file only)</div>
        )}
      </div>
    </div>
  );
}

/** One tile per source on the tab Overview; a click opens the tab that sets the source up. */
function SourcesOverviewCard({ tiles, onOpen }: { tiles: SourceTile[]; onOpen: (tab: SourcesTab) => void }) {
  const on = tiles.filter((t) => t.tone === 'on').length;
  return (
    <div className={`${card} bx-cs-c12`} data-testid="sources-overview">
      <div className="flex items-center justify-between gap-3 mb-1">
        <h3 id="sc-sources-overview" className="text-base font-semibold text-apple-gray-900 flex items-center gap-2"><LayoutDashboard className="w-4 h-4 text-apple-gray-400" /> Sources at a glance</h3>
        <span className="text-xs text-apple-gray-500">{on} of {tiles.length} in use</span>
      </div>
      <p className="text-xs text-apple-gray-500 mb-4">Each source works on its own. Open a tile to set it up or change it.</p>
      <div className="bx-src-tiles grid grid-cols-2 lg:grid-cols-4 gap-3">
        {tiles.map((t) => (
          <button key={t.id} type="button" onClick={() => onOpen(t.tab)} data-testid={`source-tile-${t.id}`}
            className={`bx-src-tile is-${t.tone} text-left rounded-lg border border-apple-gray-200 p-3 hover:bg-apple-gray-50`}
            title={`${t.label}: ${t.value} · ${t.detail}`}>
            <span className="bx-src-tile-h flex items-center gap-1.5 text-xs font-medium text-apple-gray-600">
              <span className="bx-src-dot" aria-hidden="true" />{t.label}
            </span>
            <b className="block text-lg font-semibold text-apple-gray-900">{t.value}</b>
            <small className="block text-xs text-apple-gray-500 truncate">{t.detail}</small>
          </button>
        ))}
      </div>
    </div>
  );
}

const TAB_LABELS: Record<SourcesTab, string> = {
  overview: 'Overview',
  wiki: 'Wiki',
  documents: 'Documents',
  trackers: 'Loop & tasks',
  playbooks: 'Playbooks',
  news: 'News',
  accounts: 'Accounts',
  sync: 'Sync',
};
const TAB_TITLES: Record<SourcesTab, string> = {
  overview: 'Every source at a glance, and the feature switches',
  wiki: 'Markdown wiki folders, plays and org chart',
  documents: 'Folders with PDF, Word, PowerPoint, Excel or text files',
  trackers: 'PreSales Loop, Bob Shell tasks and monday.com boards',
  playbooks: 'Skill folders and the playbooks on the account page',
  news: 'Public news feeds for your accounts',
  accounts: 'Which Bublex account each account name in your sources belongs to',
  sync: 'Save, Preview, Sync now and the schedule',
};

export function MySourcesSection({ onMessage, onOpenFeatures }: MySourcesSectionProps) {
  const [data, setData] = useState<PersonalSources | null>(null);
  const [cfg, setCfg] = useState<PersonalSourcesConfig | null>(null);
  const [people, setPeople] = useState<Person[]>([]);
  const [busy, setBusy] = useState<'' | 'save' | 'preview' | 'sync'>('');
  const [report, setReport] = useState<PersonalSourcesSyncReport | null>(null);
  const [syncInfo, setSyncInfo] = useState('');
  const [accountNames, setAccountNames] = useState<string[]>([]);
  const [advanced, setAdvanced] = useState(false);
  const [savedCount, setSavedCount] = useState(0);
  const [newsOn, setNewsOn] = useState<boolean | null>(null); // null = not known yet
  // Fields without autosave (plays, org chart, Bob, team and role, playbooks, monday.com, schedule, owner) wait for Save:
  // the bar under the tabs says so on every tab, so a change in one tab is not lost behind another.
  const [dirty, setDirty] = useState(false);
  useUnsavedInput(dirty);
  const [tab, setTab] = useSettingsTab({ scope: 'my-sources', tabs: SOURCES_TAB_IDS, defaultTab: SOURCES_DEFAULT_TAB });
  // Folders and feeds are saved the moment they change (only the changed part is sent), so there is no Save to forget.
  const sendPatch = useCallback(async (patch: Partial<PersonalSourcesConfig>) => { await updatePersonalSources(patch); }, []);
  const notifyError = useCallback((message: string) => onMessage({ type: 'error', text: `Could not save: ${message}` }), [onMessage]);
  const autosave = useAutosave<Partial<PersonalSourcesConfig>>(sendPatch, notifyError);

  const load = useCallback(async () => {
    try {
      const d = await getPersonalSources();
      setData(d);
      setCfg(d.config);
      setDirty(false);
    } catch (error) {
      onMessage({ type: 'error', text: errorText(error, 'Could not load the sources') });
    }
  }, [onMessage]);

  const loadFlags = useCallback(() => {
    getFeatureFlags().then((all) => setNewsOn(!!all.find((f) => f.key === 'personal_sources_news')?.enabled)).catch(() => setNewsOn(null));
  }, []);
  useEffect(() => {
    loadFlags();
    window.addEventListener('feature-flags-changed', loadFlags);
    return () => window.removeEventListener('feature-flags-changed', loadFlags);
  }, [loadFlags]);

  useEffect(() => {
    load();
    getPersons().then(setPeople).catch(() => setPeople([]));
    getAccounts().then((a) => setAccountNames(a.map((x) => x.name).sort((x, y) => x.localeCompare(y)))).catch(() => setAccountNames([]));
  }, [load]);

  const [skills, setSkills] = useState<{ name: string; description: string }[] | null>(null);
  useEffect(() => {
    if (data?.enabled) getPlaybooks(true).then((r) => setSkills(r.playbooks)).catch(() => setSkills([]));
  }, [data?.enabled, data?.config.skills_folders]);

  if (!data || !cfg) return <AiBubbles variant="field" label="Loading your sources…" />;

  if (!data.enabled) {
    return (
      <div className="space-y-6">
        <SectionHeader title="My sources" description="Your own wiki, the PreSales Loop and Bob Shell tasks, read-only." />
        <p className="text-sm text-apple-gray-600">My sources are switched off. Switch on <span className="font-medium">Personal sources</span> below to set them up.</p>
        <FeaturesCard onOpenFeatures={onOpenFeatures} onChanged={() => void load()} />
      </div>
    );
  }

  const skillList = skills ?? [];
  const chosen = cfg.playbook_skills ?? [];
  const ask = cfg.ask ?? { team: '', role: '' };
  /** A change that waits for Save. */
  const editCfg = (next: PersonalSourcesConfig) => { setCfg(next); setDirty(true); };
  const setAsk = (patch: Partial<typeof ask>) => editCfg({ ...cfg, ask: { ...ask, ...patch } });
  // Only the parts the Accounts card saved: the rest of the form may hold unsaved edits.
  const matchesSaved = (d: PersonalSources) => {
    setData(d);
    setCfg((c) => (c ? { ...c, account_map: d.config.account_map, account_aliases: d.config.account_aliases } : d.config));
  };
  const setWiki = (patch: Partial<PersonalSourcesConfig['wiki']>) => editCfg({ ...cfg, wiki: { ...cfg.wiki, ...patch } });
  /** A change that is saved right away: shown in the form and sent as a small patch. */
  const setWikiSaved = (patch: Partial<PersonalSourcesConfig['wiki']>) => {
    setCfg({ ...cfg, wiki: { ...cfg.wiki, ...patch } });
    autosave.save({ wiki: patch } as Partial<PersonalSourcesConfig>);
  };
  const setMonday = (patch: Partial<NonNullable<PersonalSourcesConfig['monday']>>) =>
    editCfg({ ...cfg, monday: { ...(cfg.monday ?? EMPTY_MONDAY), ...patch } });

  const save = async () => {
    setBusy('save');
    try {
      const d = await updatePersonalSources(cfg);
      setData(d);
      setCfg(d.config);
      setDirty(false);
      setSavedCount((n) => n + 1);
      onMessage({ type: 'success', text: 'Sources saved' });
      return true;
    } catch (error) {
      onMessage({ type: 'error', text: errorText(error, 'Could not save the sources') });
      return false;
    } finally {
      setBusy('');
    }
  };

  const run = async (dryRun: boolean) => {
    setSyncInfo('');
    if (!(await save())) return;
    setBusy(dryRun ? 'preview' : 'sync');
    try {
      const r = await syncPersonalSources(dryRun);
      setReport(r);
      if (!dryRun) {
        void load(); // fresh status, e.g. how many documents are indexed now
        onMessage({ type: 'success', text: `Synced: new ${reportLine(r.created)}` });
        window.dispatchEvent(new Event('accounts-changed'));
      }
    } catch (error) {
      if (isBusyConflict(error)) setSyncInfo(errorText(error, 'A sync is already running. Try again when it is done.'));
      else onMessage({ type: 'error', text: errorText(error, 'Sync failed') });
    } finally {
      setBusy('');
    }
  };

  const st = data.status;
  const tiles = sourceTiles({ data, cfg, skills: skills ? skills.length : null, newsOn: newsOn !== false });
  const badges = sourcesTabBadges(tiles, { dirty, scheduleOn: !!cfg.schedule?.enabled });
  const tabs = SOURCES_TAB_IDS.map((id) => ({ id, label: TAB_LABELS[id], count: badges[id]?.count, tone: badges[id]?.tone, title: badges[id]?.title ?? TAB_TITLES[id] }));
  const autosaveText = autosave.state === 'saving' ? ' · saving…' : autosave.state === 'saved' ? ' · saved' : autosave.state === 'error' ? ' · NOT saved' : '';

  return (
    <div className="bx-cs-board bx-src space-y-6">
      <SectionHeader
        title="My sources"
        description="Your own wiki, documents, news feeds, monday.com, the PreSales Loop and Bob Shell tasks. Bublex only reads these and never changes them. Accounts are never created: sources are matched to the accounts you have. Each source works on its own: you do not need the PreSales Loop to use the wiki, documents and news."
        badge={<span className="bx-cs-pill is-on"><span className="bx-cs-dot" />Read-only</span>}
      />

      <SettingsTabs label="My sources" idPrefix="my-sources" tabs={tabs} active={tab} onChange={setTab} />

      <div className={`bx-src-savebar flex flex-wrap items-center gap-3 ${dirty ? 'is-dirty' : ''}`} data-testid="sources-savebar">
        <p className="flex-1 min-w-0 text-xs text-apple-gray-500" role="status" aria-live="polite" data-testid="autosave-note">
          {dirty
            ? <><b>Unsaved changes.</b> Folders and news feeds are saved at once{autosaveText}; the other fields wait for Save.</>
            : <>Folders and news feeds are saved as soon as you change them{autosaveText}. The other fields are saved with Save, Preview or Sync now.</>}
        </p>
        {dirty && (
          <button type="button" className={`${primary} bx-src-save`} onClick={() => void save()} disabled={!!busy} data-testid="sources-save">
            <Save className="w-4 h-4" /> {busy === 'save' ? 'Saving…' : 'Save'}
          </button>
        )}
      </div>

      <datalist id={ACCOUNT_LIST_ID}>{accountNames.map((n) => <option key={n} value={n} />)}</datalist>

      <SettingsTabPanel idPrefix="my-sources" active={tab} className="bx-cs-board space-y-6">
        {tab === 'overview' && (
          <>
            <SourcesOverviewCard tiles={tiles} onOpen={setTab} />
            <FeaturesCard onOpenFeatures={onOpenFeatures} onChanged={() => void load()} />
          </>
        )}

        {tab === 'wiki' && (
          <div className={`${card} bx-cs-c12`} data-testid="wiki-card">
            <div className="flex items-center justify-between mb-4">
              <h3 id="sc-markdown-wiki" className="text-base font-semibold text-apple-gray-900 flex items-center gap-2"><BookOpen className="w-4 h-4 text-apple-gray-400" /> Markdown wiki</h3>
              {st && <Found ok={st.wiki.found} text={st.wiki.found ? `${st.wiki.pages != null ? `${st.wiki.pages} pages · ` : ''}${st.wiki.account_pages} account pages · ${st.wiki.people_pages} people · ${st.wiki.next_actions} next actions · ${st.wiki.plays} plays` : 'not found'} />}
            </div>
            <div className="grid grid-cols-1 gap-4">
              <FolderChips label="Wiki folder" single pickerTitle="Choose the wiki folder"
                hint="Any folder of markdown files: an Obsidian vault, a MkDocs docs folder, a wiki kept by an AI assistant or plain notes. Bublex only reads it. Choose the folder with the pages, not one that also holds customer files."
                entries={cfg.wiki.path ? [{ path: cfg.wiki.path }] : []} onChange={(e) => setWikiSaved({ path: e[0]?.path ?? '' })} />
            </div>
            <div className="mt-4">
              <FolderChips label="More wiki folders (optional)" pickerTitle="Choose another wiki folder"
                hint="For example a deck wiki written by your local model. Read only on this computer, used in questions, playbooks and the initiatives on the account; never synced into notes."
                entries={(cfg.wiki.extra_paths ?? []).map((p) => ({ path: p }))} onChange={(e) => setWikiSaved({ extra_paths: e.map((x) => x.path) })} />
            </div>
            <button type="button" className="mt-4 inline-flex items-center gap-1.5 text-sm font-medium text-apple-gray-700" onClick={() => setAdvanced(!advanced)}
              aria-expanded={advanced} aria-controls="wiki-advanced">
              {advanced ? <ChevronDown className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />} Advanced: plays and org chart
            </button>
            {advanced && (
              <div id="wiki-advanced" className="mt-3 grid grid-cols-1 sm:grid-cols-2 gap-4">
                <Field label="Plays file (optional)"
                  hint={'JSON with hand-picked groups of people. Plays apply to every account; "account" in a play limits it to one.'}
                  value={cfg.wiki.plays_file} onChange={(v) => setWiki({ plays_file: v })} />
                <Field label="Org chart (optional)" hint="YAML with name, unit and title per person" value={cfg.wiki.org_chart_file} onChange={(v) => setWiki({ org_chart_file: v })} />
                <Field label="Org chart belongs to" hint="The account whose people are in the org chart (and in the plays' groups)"
                  placeholder="Acme Motors" list={ACCOUNT_LIST_ID} value={cfg.wiki.org_chart_account ?? ''} onChange={(v) => setWiki({ org_chart_account: v })} />
              </div>
            )}
            <WikiFolderCheck paths={[cfg.wiki.path, ...(cfg.wiki.extra_paths ?? [])].filter(Boolean).join('\n')} saving={autosave.state === 'saving'} buttonClass={secondary} />
          </div>
        )}

        {tab === 'documents' && (
          <div className={`${card} bx-cs-c12`}>
            <div className="flex items-center justify-between mb-4">
              <h3 id="sc-document-folders" className="text-base font-semibold text-apple-gray-900 flex items-center gap-2"><FileText className="w-4 h-4 text-apple-gray-400" /> Document folders</h3>
              {st?.documents && st.documents.folders > 0 && <Found ok={st.documents.indexed > 0} text={documentsStatusText(st.documents)} />}
            </div>
            <FolderChips label="Document folders" withAccount accountListId={ACCOUNT_LIST_ID} pickerTitle="Choose a document folder"
              entries={cfg.documents?.folders ?? []} onChange={(e) => { setCfg({ ...cfg, documents: { folders: e } }); autosave.save({ documents: { folders: e } }); }}
              missing={missingFolders(cfg.documents?.folders ?? [], st?.documents?.found)}
              hint="Folders with PDF, Word, PowerPoint, Excel or text files, e.g. from Box or OneDrive. Without an account, each subfolder is an account (…/Customers/Acme Motors/…). Read on this computer only, used for the account overview, questions and playbooks; never copied into notes. Online-only cloud files are skipped: make them available offline." />
          </div>
        )}

        {tab === 'trackers' && (
          <>
            <div className={`${card} bx-cs-c7`}>
              <div className="flex items-center justify-between mb-4">
                <h3 id="sc-presales-loop" className="text-base font-semibold text-apple-gray-900 flex items-center gap-2"><LineChart className="w-4 h-4 text-apple-gray-400" /> PreSales Loop</h3>
                {st && <Found ok={st.presales_loop.found} text={st.presales_loop.found ? `${st.presales_loop.entries} entries · ${st.presales_loop.todos} to-dos · ${st.presales_loop.planned} planned · ${st.presales_loop.review_pages} review pages` : 'not found'} />}
              </div>
              <FolderChips label="PreSales Loop folder" single pickerTitle="Choose the PreSales Loop folder"
                hint="The folder with data/ledger.json and wiki/pages/"
                entries={cfg.presales_loop.path ? [{ path: cfg.presales_loop.path }] : []}
                onChange={(e) => { setCfg({ ...cfg, presales_loop: { ...cfg.presales_loop, path: e[0]?.path ?? '' } }); autosave.save({ presales_loop: { path: e[0]?.path ?? '' } } as Partial<PersonalSourcesConfig>); }} />
            </div>

            <div className={`${card} bx-cs-c5`}>
              <div className="flex items-center justify-between mb-4">
                <h3 id="sc-bob-shell" className="text-base font-semibold text-apple-gray-900 flex items-center gap-2"><Bot className="w-4 h-4 text-apple-gray-400" /> Bob Shell</h3>
                {st && <Found ok={st.bob.found} text={st.bob.found ? `${st.bob.open_tasks} open tasks` : 'no open tasks found'} />}
              </div>
              <label className="flex items-center gap-2 text-sm text-apple-gray-700 mb-3">
                <input type="checkbox" checked={!!cfg.bob.enabled} onChange={(e) => editCfg({ ...cfg, bob: { ...cfg.bob, enabled: e.target.checked } })} />
                Sync open Bob tasks as activities
              </label>
              {cfg.bob.enabled && <Field label="Bob task database" value={cfg.bob.db_file} onChange={(v) => editCfg({ ...cfg, bob: { ...cfg.bob, db_file: v } })} />}
            </div>

            <div className={`${card} bx-cs-c12`}>
              <h3 id="sc-monday" className="text-base font-semibold text-apple-gray-900 flex items-center gap-2 mb-4"><LayoutGrid className="w-4 h-4 text-apple-gray-400" /> monday.com</h3>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="sm:col-span-2"><MondayTokenField initial={st?.monday} /></div>
                <Field label="Your name in Owner columns" hint="Your own open items with a date become activities" value={cfg.monday?.me ?? ''} onChange={(v) => setMonday({ me: v })} />
              </div>
              <div className="mt-4">
                <LinesField label="Boards, one per line: board id | account name, or board id | column:<column with the account>" rows={4}
                  value={boardsToText(cfg.monday?.boards ?? [])} onCommit={(t) => setMonday({ boards: textToBoards(t) })}
                  hint={<>Read-only, only while <span className="font-medium">monday.com boards for accounts</span> is on in Settings → Admin → Features. Fetched with Sync now and by the weekly job.</>} />
              </div>
            </div>
          </>
        )}

        {tab === 'playbooks' && (
          <div className={`${card} bx-cs-c12`}>
            <h3 id="sc-playbooks" className="text-base font-semibold text-apple-gray-900 flex items-center gap-2 mb-4"><BookMarked className="w-4 h-4 text-apple-gray-400" /> Playbooks (skills)</h3>
            <FolderChips label="Skill folders" pickerTitle="Choose a skills folder"
              entries={(cfg.skills_folders ?? []).map((p) => ({ path: p }))} onChange={(e) => { const paths = e.map((x) => x.path); setCfg({ ...cfg, skills_folders: paths }); autosave.save({ skills_folders: paths }); }}
              hint="Skills below these folders (folders with a SKILL.md, e.g. ~/.claude/skills) can become playbook buttons on the account page. Only read, never changed." />
            <div className="mt-4 grid grid-cols-1 sm:grid-cols-2 gap-4">
              <Field label="Your team" placeholder="your company" value={ask.team} onChange={(v) => setAsk({ team: v })} />
              <Field label="Your role" placeholder="seller" value={ask.role} onChange={(v) => setAsk({ role: v })} />
            </div>
            <p className="mt-1 text-xs text-apple-gray-500">Used in Ask and playbook prompts, e.g. &apos;You help a seller at your company&apos;.</p>
            {skillList.length > 0 && (
              <div className="mt-4">
                <div className="text-sm font-medium text-apple-gray-700 mb-1">Shown as playbooks ({chosen.length || skillList.length} of {skillList.length}; none ticked = all)</div>
                <div className="max-h-56 overflow-y-auto grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-1 border border-apple-gray-200 rounded-lg p-3">
                  {skillList.map((sk) => (
                    <label key={sk.name} className="flex items-start gap-2 text-sm" title={sk.description}>
                      <input type="checkbox" className="mt-0.5" checked={chosen.includes(sk.name)}
                        onChange={(e) => editCfg({ ...cfg, playbook_skills: e.target.checked ? [...chosen, sk.name] : chosen.filter((n) => n !== sk.name) })} />
                      <span className="text-apple-gray-800">{sk.name}</span>
                    </label>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        {tab === 'news' && (
          <div className={`${card} bx-cs-c12`}>
            <h3 id="sc-news-feeds" className="text-base font-semibold text-apple-gray-900 flex items-center gap-2 mb-4"><Newspaper className="w-4 h-4 text-apple-gray-400" /> News feeds</h3>
            {newsOn === false && (
              <div className="mb-4 flex flex-wrap items-center gap-3 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-800" data-testid="news-off">
                <span className="flex-1 min-w-[16rem]"><b>News feeds for accounts</b> is switched off: feeds are saved, but nothing is downloaded and no news is shown.</span>
                <NewsSwitchButton className={primary} />
              </div>
            )}
            <NewsFeedsEditor feeds={cfg.news?.feeds ?? []} accountListId={ACCOUNT_LIST_ID} enabled={!!newsOn} accountNames={accountNames} saveState={autosave.state}
              onChange={(feeds) => { setCfg({ ...cfg, news: { ...cfg.news, feeds } }); autosave.save({ news: { feeds } } as Partial<PersonalSourcesConfig>); }} />
            <p className="mt-3 text-xs text-apple-gray-500">Only these public feeds are downloaded, and only while <span className="font-medium">News feeds for accounts</span> is on. Matching to accounts happens on this computer; nothing about your accounts is sent.</p>
          </div>
        )}

        {tab === 'accounts' && (
          <div className="bx-cs-c12">
            <AccountMatchesCard savedMap={cfg.account_map ?? {}} aliases={cfg.account_aliases ?? {}} refreshKey={savedCount}
              onSaved={matchesSaved} onMessage={onMessage} />
          </div>
        )}

        {tab === 'sync' && (
          <>
            <div className={`${card} bx-cs-c12`}>
              <h3 id="sc-sources-sync" className="text-base font-semibold text-apple-gray-900 flex items-center gap-2 mb-4"><FolderOpen className="w-4 h-4 text-apple-gray-400" /> Sync</h3>
              <label className="block max-w-sm mb-4">
                <span className="block text-sm font-medium text-apple-gray-700 mb-1">New activities are assigned to</span>
                <BxSelect className={input} value={cfg.owner_person_id ?? ''} onChange={(e) => editCfg({ ...cfg, owner_person_id: e.target.value ? Number(e.target.value) : null })}>
                  <option value="">nobody</option>
                  {people.map((p) => (<option key={p.id} value={p.id}>{p.name}</option>))}
                </BxSelect>
              </label>
              <div className="flex flex-wrap gap-2">
                <button className={secondary} onClick={save} disabled={!!busy}><Save className="w-4 h-4" /> Save</button>
                <button className={secondary} onClick={() => run(true)} disabled={!!busy}><Eye className="w-4 h-4" /> {busy === 'preview' ? 'Checking…' : 'Preview'}</button>
                <button className={primary} onClick={() => run(false)} disabled={!!busy}><RefreshCw className={`w-4 h-4 ${busy === 'sync' ? 'animate-spin' : ''}`} /> {busy === 'sync' ? 'Syncing…' : 'Sync now'}</button>
              </div>
              {(busy === 'preview' || busy === 'sync') && <div className="mt-3"><AiBubbles variant="field" label={busy === 'sync' ? 'Syncing your sources…' : 'Counting what would change…'} /></div>}
              {syncInfo && <p className="mt-2 text-sm text-apple-gray-600" role="status" aria-live="polite">{syncInfo}</p>}
              <p className="mt-2 text-xs text-apple-gray-500">Preview counts what would change and writes nothing. Sync is safe to repeat: it updates what it added before instead of adding copies.</p>
              {report && (
                <div className="mt-4 rounded-lg bg-apple-gray-50 border border-apple-gray-200 p-4 text-sm space-y-1" data-testid="sync-report" role="status" aria-live="polite">
                  <div className="font-medium text-apple-gray-900">{report.dry_run ? 'Preview (nothing written)' : 'Synced'}</div>
                  <div>New: {reportLine(report.created)}</div>
                  <div>Updated: {reportLine(report.updated)}</div>
                  <div>Matched accounts: {Object.keys(report.matched).length}</div>
                  {report.skipped.length > 0 && <div className="text-amber-700">Not in Bublex (skipped, nothing created): {report.skipped.join('; ')}</div>}
                  {report.documents && documentsReportLines(report.documents).map((l) => <div key={l.text} className={l.warn ? 'text-amber-700' : undefined}>{l.text}</div>)}
                </div>
              )}
              <p className="mt-3 text-xs text-apple-gray-400">Settings file: {data.config_file}</p>
            </div>

            <ScheduleCard cfg={cfg} setCfg={editCfg} className="bx-cs-c12" />
          </>
        )}
      </SettingsTabPanel>
    </div>
  );
}
