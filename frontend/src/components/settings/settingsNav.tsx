/**
 * Settings navigation and overview (Bubble).
 * ===========================================
 * One list of section metadata (label, hint, icon) drives the left-hand navigation, its search box
 * and the overview landing page. Section ids, order and groups come from `sectionData.ts`.
 */
import { useEffect, useMemo, useRef, useState, type ComponentType } from 'react';
import { Link } from 'react-router-dom';
import {
  Search,
  X,
  ChevronRight,
  Palette,
  BarChart3,
  Target,
  Building2,
  Users,
  Contact,
  UserCog,
  Link as LinkIcon,
  Highlighter,
  ListChecks,
  CalendarDays,
  Mail,
  Mic,
  Image,
  FolderSync,
  Cpu,
  Linkedin,
  Webhook,
  Plug,
  Cable,
  HardDrive,
  PackageOpen,
  ShieldCheck,
  KeyRound,
  Info,
  Bug,
  Database,
  LayoutGrid,
  Sparkles, Grid3x3, Heart, Archive as ArchiveIcon } from 'lucide-react';
import type { SettingsSection } from './useSettingsPage';
import { CLEANUP_GROUP, SETTINGS_NAV_GROUPS } from './sectionData';
import { searchCards, scrollToCard, type SettingsCard } from './settingsSearch';
import {
  getAccounts,
  getClusters,
  getPersons,
  getRoles,
  getCustomers,
  getProductHighlights,
  getOpportunities,
  getBackupSettings,
} from '../../services/api';
import { getFeatureFlags } from '../../services/api/admin.api';
import type { BackupSettings } from '../../types';
import { countOpenOpportunities } from './openOpportunities';
import { SectionHeader } from './sections/SectionHeader';
import { SLOGAN } from '../common/CreditMarker';
import { useFeatureFlags } from '../../hooks/useFeatureFlags';

type Icon = ComponentType<{ className?: string }>;

export interface SectionMeta {
  label: string;
  hint: string;
  icon: Icon;
}

/** Label, one-line hint and icon of every section that has a place in the navigation. */
export const SECTION_META: Partial<Record<SettingsSection, SectionMeta>> = {
  appearance: { label: 'Appearance', hint: 'Layout, light or dark mode, and privacy options', icon: Palette },
  statistics: { label: 'Statistics', hint: 'Notes, activities and usage at a glance', icon: BarChart3 },
  products: { label: 'Products', hint: 'Which account talks about which product', icon: Grid3x3 },
  clusters: { label: 'Clusters', hint: 'Groups of accounts you work on together', icon: Target },
  accounts: { label: 'Accounts', hint: 'The accounts you work with, their icons and colours', icon: Building2 },
  roles: { label: 'Roles', hint: 'Job roles you give to people', icon: UserCog },
  persons: { label: 'People', hint: 'Colleagues and their assignments to accounts', icon: Users },
  customers: { label: 'Customers', hint: 'Customer contacts and the accounts they belong to', icon: Contact },
  opportunities: { label: 'Opportunities & pipeline', hint: 'Pipeline board, Salesforce opportunities and other links', icon: LinkIcon },
  'product-highlights': { label: 'Product highlights', hint: 'Products you want picked out in notes', icon: Highlighter },
  activities: { label: 'Activities', hint: 'Follow-ups, auto-archive and reminders', icon: ListChecks },
  calendar: { label: 'Calendar', hint: 'Calendar feeds and the meetings you pull in', icon: CalendarDays },
  'email-capture': { label: 'E-mail', hint: 'Turn e-mails into notes and activities', icon: Mail },
  'voice-notes': { label: 'Voice notes', hint: 'Dictation and transcription', icon: Mic },
  images: { label: 'Images', hint: 'Pictures attached to notes, and what is unused', icon: Image },
  'my-sources': { label: 'My sources', hint: 'Folders and files you keep as reference', icon: FolderSync },
  ai: { label: 'AI & prompts', hint: 'Ollama connection, models per feature and prompts', icon: Cpu },
  linkedin: { label: 'LinkedIn', hint: 'Outreach drafts and message templates', icon: Linkedin },
  webhooks: { label: 'Webhooks', hint: 'Call a URL when a note, activity or opportunity changes', icon: Webhook },
  connections: { label: 'Connected tools', hint: 'Contacts, tasks, chats, company search and NotebookLM', icon: Cable },
  mcp: { label: 'MCP', hint: 'Connect other AI tools to your notes', icon: Plug },
  backup: { label: 'Backup', hint: 'Schedule, encryption, restore', icon: HardDrive },
  security: { label: 'Security', hint: 'Password, login, recovery codes, sessions and script tokens', icon: KeyRound },
  archive: { label: 'Archive', hint: 'Archived notes, activities, accounts, people, contacts and clusters: restore or delete', icon: ArchiveIcon },
  'import-export': { label: 'Import / Export', hint: 'Bring data in or take a copy out', icon: PackageOpen },
  sponsorship: { label: 'Sponsorship', hint: 'Your plan, the note limit and the sponsor token', icon: Heart },
  about: { label: 'About', hint: 'Version and build of this Bublex', icon: Info },
  admin: { label: 'Admin & features', hint: 'Feature switches, migrations, updates', icon: ShieldCheck },
  debug: { label: 'Debug', hint: 'Backend monitoring, frontend console, API docs', icon: Bug },
  databases: { label: 'Databases', hint: 'Browse the SQLite and Milvus data', icon: Database },
};

export type StatusTone = 'ok' | 'warn' | 'info';
export interface SectionStatus {
  tone: StatusTone;
  text: string;
}

interface OverviewData {
  counts: Partial<Record<SettingsSection, number>>;
  backup: BackupSettings | null;
  featuresOff: number | null;
}

/** Read-only numbers for the overview; nothing here changes data. */
export function useSettingsOverview(): OverviewData {
  const [data, setData] = useState<OverviewData>({ counts: {}, backup: null, featuresOff: null });
  useEffect(() => {
    let alive = true;
    const len = (r: PromiseSettledResult<unknown[]>) => (r.status === 'fulfilled' ? r.value.length : undefined);
    Promise.allSettled([
      getAccounts(), getClusters(), getPersons(), getRoles(), getCustomers(), getProductHighlights(),
      getOpportunities({ archived: false }), getBackupSettings(), getFeatureFlags(),
    ]).then(([acc, clu, per, rol, cus, hig, opp, bak, fea]) => {
      if (!alive) return;
      const counts: OverviewData['counts'] = {};
      const put = (id: SettingsSection, r: PromiseSettledResult<unknown[]>) => {
        const n = len(r);
        if (n !== undefined) counts[id] = n;
      };
      put('accounts', acc); put('clusters', clu); put('persons', per); put('roles', rol);
      put('customers', cus); put('product-highlights', hig);
      if (opp.status === 'fulfilled') counts.opportunities = countOpenOpportunities(opp.value);
      setData({
        counts,
        backup: bak.status === 'fulfilled' ? bak.value : null,
        featuresOff: fea.status === 'fulfilled' ? fea.value.filter((f) => !f.enabled).length : null,
      });
    });
    return () => { alive = false; };
  }, []);
  return data;
}

function ago(iso: string): string {
  const ms = Date.now() - new Date(iso).getTime();
  if (Number.isNaN(ms)) return 'unknown';
  const h = Math.floor(ms / 3_600_000);
  if (h < 1) return 'just now';
  if (h < 48) return `${h}h ago`;
  return `${Math.floor(h / 24)}d ago`;
}

/** Status dots for the few sections where a quick look says "all fine" or "needs you". */
export function sectionStatuses(
  ollamaConnected: boolean | undefined,
  data: OverviewData,
): Partial<Record<SettingsSection, SectionStatus>> {
  const out: Partial<Record<SettingsSection, SectionStatus>> = {};
  if (ollamaConnected !== undefined) {
    out.ai = ollamaConnected ? { tone: 'ok', text: 'AI connected' } : { tone: 'warn', text: 'AI not reachable' };
  }
  if (data.backup) {
    const b = data.backup;
    if (!b.backup_enabled) out.backup = { tone: 'warn', text: 'Backups are off' };
    else if (!b.last_backup_at) out.backup = { tone: 'warn', text: 'No backup yet' };
    else {
      const days = (Date.now() - new Date(b.last_backup_at).getTime()) / 86_400_000;
      out.backup = { tone: days > 2 ? 'warn' : 'ok', text: `Backed up ${ago(b.last_backup_at)}` };
    }
  }
  if (data.featuresOff !== null && data.featuresOff > 0) {
    out.admin = { tone: 'info', text: `${data.featuresOff} feature${data.featuresOff === 1 ? '' : 's'} off` };
  }
  return out;
}

const CLEANUP_HINT = 'Notes without people, incomplete contacts, overdue activities: tidy them in one click';
/** Words that show the Clean-up link while searching; its group then shows even when none of its sections match. */
const CLEANUP_TERMS = 'clean-up cleanup tidy up incomplete';

type SearchResult = { kind: 'section'; section: SettingsSection } | { kind: 'card'; card: SettingsCard };

/**
 * What Enter opens for a query: a section whose name matches, else the first matching card, else a
 * section that matches by its hint or group. Null when nothing matches.
 */
export function searchSettingsOrder(query: string, linkedInEnabled: boolean): SearchResult | null {
  const q = query.trim().toLowerCase();
  if (!q) return null;
  const ids = SETTINGS_NAV_GROUPS.flatMap((g) => [...g.ids]).filter((id) => (id === 'linkedin' ? linkedInEnabled : true)) as SettingsSection[];
  const byName = ids.find((id) => SECTION_META[id]?.label.toLowerCase().includes(q));
  if (byName) return { kind: 'section', section: byName };
  const card = searchCards(q, { linkedInEnabled })[0];
  if (card) return { kind: 'card', card };
  for (const g of SETTINGS_NAV_GROUPS) {
    const hit = g.ids.find((id) => {
      const m = SECTION_META[id];
      return !!m && (id !== 'linkedin' || linkedInEnabled) && `${m.label} ${m.hint} ${g.label}`.toLowerCase().includes(q);
    });
    if (hit) return { kind: 'section', section: hit as SettingsSection };
  }
  return null;
}

/** One tint per group of SETTINGS_NAV_GROUPS, in order; neighbouring groups differ. */
const GROUP_TINTS = ['sky', 'lilac', 'mint', 'butter', 'peach', 'sky', 'lilac', 'mint', 'peach'] as const;

interface NavProps {
  active: SettingsSection;
  /** false = the user stays, because something is not saved yet. */
  onSelect: (id: SettingsSection) => Promise<boolean>;
  /** A result whose card is not there: the feature to switch on, or a reason. */
  onMissing: (title: string, why: { feature?: string; reason?: string }) => void;
  linkedInEnabled: boolean;
  status: Partial<Record<SettingsSection, SectionStatus>>;
  debugExpanded: boolean;
  setDebugExpanded: (v: boolean) => void;
  databasesExpanded: boolean;
  setDatabasesExpanded: (v: boolean) => void;
}

const DEBUG_SUBS: Array<{ id: SettingsSection; label: string }> = [
  { id: 'debug-monitoring', label: 'Backend monitoring' },
  { id: 'debug-frontend', label: 'Frontend console' },
  { id: 'debug-docs', label: 'FastAPI docs' },
];
const DB_SUBS: Array<{ id: SettingsSection; label: string }> = [
  { id: 'databases-sqlite', label: 'SQLite browser' },
  { id: 'databases-milvus', label: 'Milvus browser' },
];

/** Grouped navigation with a search box. Typing filters the sections; Enter opens the first match. */
export function SettingsNav({ active, onSelect, onMissing, linkedInEnabled, status, debugExpanded, setDebugExpanded, databasesExpanded, setDatabasesExpanded }: NavProps) {
  const [query, setQuery] = useState('');
  const q = query.trim().toLowerCase();

  const groups = useMemo(
    () =>
      SETTINGS_NAV_GROUPS.map((group, gi) => ({
        label: group.label,
        tint: GROUP_TINTS[gi % GROUP_TINTS.length],
        items: group.ids
          .filter((id) => (id === 'linkedin' ? linkedInEnabled : true))
          .filter((id) => {
            const m = SECTION_META[id];
            if (!m) return false;
            return !q || `${m.label} ${m.hint} ${group.label}`.toLowerCase().includes(q);
          }),
        cleanup: group.label === CLEANUP_GROUP && (!q || CLEANUP_TERMS.includes(q)),
      })).filter((g) => g.items.length > 0 || g.cleanup),
    [q, linkedInEnabled],
  );
  const cardHits = useMemo(() => searchCards(q, { linkedInEnabled }), [q, linkedInEnabled]);
  const target = useMemo(() => searchSettingsOrder(query, linkedInEnabled), [query, linkedInEnabled]);
  const stopScroll = useRef<(() => void) | null>(null);
  const waitingIn = useRef<SettingsSection | null>(null);
  const stopWaiting = () => { stopScroll.current?.(); stopScroll.current = null; waitingIn.current = null; };
  useEffect(() => stopWaiting, []);
  // Left for another section: a card that never came is no news there
  useEffect(() => { if (waitingIn.current && waitingIn.current !== active) stopWaiting(); }, [active]);

  const feature = useFeatureFlags();
  const openCard = async (card: SettingsCard) => {
    stopWaiting();
    const off = card.needs?.find((key) => !feature(key));
    if (off && !(await card.shownAnyway?.().catch(() => false))) { onMissing(card.title, { feature: off }); return; }
    if (!(await onSelect(card.section))) return;
    stopWaiting(); // of a card that was chosen meanwhile
    waitingIn.current = card.section;
    stopScroll.current = scrollToCard(card.id, () => onMissing(card.title, { reason: card.absent }));
  };

  const open = (id: SettingsSection) => {
    if (id === 'debug') {
      const next = !debugExpanded;
      setDebugExpanded(next);
      if (next) onSelect('debug-monitoring');
    } else if (id === 'databases') {
      const next = !databasesExpanded;
      setDatabasesExpanded(next);
      if (next) onSelect('databases-sqlite');
    } else {
      onSelect(id);
    }
  };

  const isActive = (id: SettingsSection) =>
    active === id || (id === 'debug' && active.startsWith('debug-')) || (id === 'databases' && active.startsWith('databases-'));

  return (
    <>
      <div className="bx-sn-search">
        <Search className="w-4 h-4" aria-hidden="true" />
        <input
          type="text"
          value={query}
          placeholder="Find a setting"
          aria-label="Find a setting"
          data-testid="settings-nav-search"
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              const r = target;
              if (!r) return;
              if (r.kind === 'card') void openCard(r.card);
              else open(r.section);
              setQuery('');
            } else if (e.key === 'Escape') setQuery('');
          }}
        />
        {query && (
          <button type="button" aria-label="Clear search" onClick={() => setQuery('')}>
            <X className="w-3.5 h-3.5" />
          </button>
        )}
      </div>
      <nav>
        <button
          type="button"
          className={`bx-sn-row bx-sn-home ${active === 'overview' ? 'is-active' : ''}`}
          onClick={() => onSelect('overview')}
          title="All settings at a glance"
        >
          <span className="bx-sn-ico tint-acc"><LayoutGrid className="w-4 h-4" /></span>
          <span className="bx-sn-lab">Overview</span>
        </button>
        {groups.length === 0 && cardHits.length === 0 && <p className="bx-sn-none">No setting matches “{query}”.</p>}
        {cardHits.length > 0 && (
          <div className="bx-sn-group" data-testid="settings-nav-cards">
            <div className="bx-sn-glabel">Settings inside sections</div>
            {cardHits.map((c) => (
              <button
                key={c.id}
                type="button"
                className={`bx-sn-row bx-sn-card ${target?.kind === 'card' && target.card.id === c.id ? 'is-enter' : ''}`}
                onClick={() => { void openCard(c); setQuery(''); }}
                data-testid={`settings-nav-card-${c.id}`}
              >
                <span className="bx-sn-lab">
                  {SECTION_META[c.section]?.label ?? c.section}<span className="bx-sn-crumb"> › {c.title}</span>
                </span>
              </button>
            ))}
          </div>
        )}
        {groups.map((group) => (
          <div key={group.label} className="bx-sn-group">
            <div className="bx-sn-glabel">{group.label}</div>
            {group.items.map((id) => {
              const m = SECTION_META[id]!;
              const Ico = m.icon;
              const st = status[id];
              const expandable = id === 'debug' || id === 'databases';
              const expanded = (id === 'debug' && debugExpanded) || (id === 'databases' && databasesExpanded);
              const subs = id === 'debug' ? DEBUG_SUBS : id === 'databases' ? DB_SUBS : [];
              return (
                <div key={id}>
                  <button
                    type="button"
                    className={`bx-sn-row ${isActive(id) ? 'is-active' : ''} ${target?.kind === 'section' && target.section === id ? 'is-enter' : ''}`}
                    onClick={() => open(id)}
                    title={st ? `${m.hint}. ${st.text}` : m.hint}
                    data-testid={`settings-nav-${id}`}
                  >
                    <span className={`bx-sn-ico tint-${group.tint}`}><Ico className="w-4 h-4" /></span>
                    <span className="bx-sn-lab">{m.label}</span>
                    {st && <span className={`bx-sn-dot tone-${st.tone}`} aria-label={st.text} />}
                    {expandable && <ChevronRight className={`bx-sn-chev w-4 h-4 ${expanded ? 'is-open' : ''}`} />}
                  </button>
                  {expandable && expanded && (
                    <div className="bx-sn-subs">
                      {subs.map((s) => (
                        <button key={s.id} type="button" className={`bx-sn-sub ${active === s.id ? 'is-active' : ''}`} onClick={() => onSelect(s.id)}>
                          {s.label}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
            {group.cleanup && (
              <Link to="/cleanup" className="bx-sn-row" title={CLEANUP_HINT} data-testid="settings-nav-cleanup">
                <span className={`bx-sn-ico tint-${group.tint}`}><Sparkles className="w-4 h-4" /></span>
                <span className="bx-sn-lab">Clean-up</span>
              </Link>
            )}
          </div>
        ))}
      </nav>
    </>
  );
}

const COUNT_WORD: Partial<Record<SettingsSection, [string, string]>> = {
  accounts: ['account', 'accounts'],
  clusters: ['cluster', 'clusters'],
  persons: ['person', 'people'],
  roles: ['role', 'roles'],
  customers: ['customer', 'customers'],
  opportunities: ['open link', 'open links'],
  'product-highlights': ['product', 'products'],
};

interface OverviewProps {
  onSelect: (id: SettingsSection) => void;
  linkedInEnabled: boolean;
  status: Partial<Record<SettingsSection, SectionStatus>>;
  data: OverviewData;
  /** The "N features off" chip opens the Features card, not the top of Admin. */
  onOpenFeatures?: () => void;
}

/** Landing page of Settings: a card per group, each row shows the section's key number or status. */
export function SettingsOverview({ onSelect, linkedInEnabled, status, data, onOpenFeatures }: OverviewProps) {
  const chips = (['ai', 'backup', 'admin'] as SettingsSection[]).filter((id) => status[id]);
  return (
    <div className="bx-so">
      <SectionHeader title="Settings" description="Everything that shapes your workspace, grouped by what you do with it." />
      <p className="bx-slogan">{SLOGAN}</p>
      {chips.length > 0 && (
        <div className="bx-so-chips" aria-label="Status">
          {chips.map((id) => (
            <button key={id} type="button" className={`bx-so-chip tone-${status[id]!.tone}`} onClick={() => (id === 'admin' && onOpenFeatures ? onOpenFeatures() : onSelect(id))}>
              <span className="bx-sn-dot" />
              {status[id]!.text}
            </button>
          ))}
        </div>
      )}
      <div className="bx-so-grid">
        {SETTINGS_NAV_GROUPS.map((group, gi) => (
          <section key={group.label} className="bx-so-card">
            <h3>{group.label}</h3>
            <ul>
              {group.ids
                .filter((id) => (id === 'linkedin' ? linkedInEnabled : true))
                .map((id) => {
                  const m = SECTION_META[id];
                  if (!m) return null;
                  const Ico = m.icon;
                  const n = data.counts[id];
                  const word = COUNT_WORD[id];
                  const st = status[id];
                  const sub = st ? st.text : n !== undefined && word ? `${n} ${n === 1 ? word[0] : word[1]}` : m.hint;
                  return (
                    <li key={id}>
                      <button type="button" title={`${m.label}: ${sub}`} onClick={() => onSelect(id === 'debug' ? 'debug-monitoring' : id === 'databases' ? 'databases-sqlite' : id)}>
                        <span className={`bx-sn-ico tint-${GROUP_TINTS[gi % GROUP_TINTS.length]}`}><Ico className="w-4 h-4" /></span>
                        <span className="bx-so-tx">
                          <b>{m.label}</b>
                          <small className={st ? `tone-${st.tone}` : ''}>{sub}</small>
                        </span>
                        <ChevronRight className="w-4 h-4 bx-so-go" />
                      </button>
                    </li>
                  );
                })}
              {group.label === CLEANUP_GROUP && (
                <li>
                  <Link to="/cleanup" title={`Clean-up: ${CLEANUP_HINT}`} data-testid="settings-overview-cleanup">
                    <span className={`bx-sn-ico tint-${GROUP_TINTS[gi % GROUP_TINTS.length]}`}><Sparkles className="w-4 h-4" /></span>
                    <span className="bx-so-tx">
                      <b>Clean-up</b>
                      <small>{CLEANUP_HINT}</small>
                    </span>
                    <ChevronRight className="w-4 h-4 bx-so-go" />
                  </Link>
                </li>
              )}
            </ul>
          </section>
        ))}
      </div>
    </div>
  );
}
