import { useIsActiveTab } from '../../../contexts/PageTabsContext';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { featuresLink } from '../../../utils/settings/featuresLink';
import { aiSwitchesLink } from '../../../utils/settings/aiSwitchesLink';
import { formatDueShort } from '../../../utils/date';
import { useAgentDataChanged } from '../../../utils/agent/dataChanged';
import { Link, useNavigate } from 'react-router-dom';
import { ArrowRight, CalendarPlus, FileUp, LayoutGrid, Mail, MessagesSquare, Mic, MoonStar, NotebookPen, Pin, Plus, RotateCcw, Search, Users } from 'lucide-react';
import DashboardGrid, { AddCardDialog } from '../../home/DashboardGrid';
import DashboardEditBar from '../../home/DashboardEditBar';
import { ActivityListCard, GoalsCard, KpisCard, NotesChartCard, OpportunitiesCard, ProductsCard, RecentNotesCard, TrendingCard, type WidgetCtx } from '../../home/widgets';
import { addCard, metaOf, normalizeDashboard, type Card, type Dashboard } from '../../../utils/home/dashboard';
import { getJSON, setJSON } from '../../../utils/storage';
import TopNav from '../../common/TopNav';
import { SLOGAN } from '../../common/CreditMarker';
import AiBubbles from '../../common/AiBubbles';
import AiSendButton from '../../common/AiSendButton';
import IncludePrivateChip, { PersonalLock } from '../../common/IncludePrivateChip';
import { useIncludePrivate } from '../../../hooks/useIncludePrivate';
import { useHidePersonalAccounts, withoutPersonalWhen } from '../../../utils/account/personalAccounts';
import { getAccounts, getAccountsHealth } from '../../../services/api/accounts.api';
import { healthBadge, healthClass, healthCounts, healthTooltip, matchesHealthFilter, visibleHealthFilters, type AccountHealth, type HealthFilter } from '../../../utils/account/accountHealth';
import HealthPopover, { type HealthTarget } from '../../accounts/HealthPopover';
import { getActionItems } from '../../../services/api/action-items.api';
import { getOpportunities, type Opportunity } from '../../../services/api/opportunities.api';
import { useNotifications } from '../../../hooks/useNotifications';
import { useFeatureFlags, useOptInFeature } from '../../../hooks/useFeatureFlags';
import type { Account, ActionItem } from '../../../types';
import { staleOpportunityCount } from '../../../utils/opportunity/accountStale';
import { overdueRingWidth, staleOpportunitiesTooltip } from '../../../utils/opportunity/staleBadge';
import { DEFAULT_STALE_DAYS } from '../../../utils/opportunity/pipeline';
import { getAccountBrand } from '../../../utils/account';
import { packBubbles, settleDrop, type PackedBubble } from './packBubbles';
import AccountPeek from '../../home/AccountPeek';
import { getProductHeatmap } from '../../../services/api/product-heatmap.api';
import BubbleMark from './BubbleMark';
import FirstRunChecklist from './FirstRunChecklist';
import HomeActivityBoard from './HomeActivityBoard';
import { AccountsChart, ActivityStatusChart, PipelineBody, RecentChart, TodayChart } from '../../home/builtinViews';
import { shortMoney } from '../../../utils/home/cardViews';
import { onTimeShare, parseTarget, shownCount, statusCounts } from '../../../utils/home/builtinCardViews';
import ChatCaptureDialog from '../../connections/ChatCaptureDialog';
import { AccountPickDialog, CaptureDialog, TeamsTranscriptDialog } from './BubbleCapture';
import { stashNewNoteDraft } from '../../../utils/newNoteDraft';
import { detectCaptureKind, type CaptureKind } from './captureKind';
import { ACCOUNT_NAME_CLASS, maskAccountText, useAccountMask } from '../../../utils/account/accountMask';

const SUGGESTIONS = ['What changed at my accounts this week?', 'Which renewals are at risk?', 'What do I owe customers this week?'];

type Dlg =
  | { t: 'pick'; mode: 'note' | 'voice' }
  | { t: 'capture'; kind: CaptureKind; file?: File | null; text?: string }
  | { t: 'teams'; file?: File | null }
  | { t: 'chat' };

const STAGES: Array<{ id: string; label: string; color: string }> = [
  { id: 'engage', label: 'Engage', color: '#A9B4F5' },
  { id: 'qualify', label: 'Qualify', color: '#7C8BF2' },
  { id: 'design', label: 'Design', color: '#B39DFF' },
  { id: 'propose', label: 'Propose', color: '#F2B13A' },
  { id: 'negotiate', label: 'Negotiate', color: '#F08A5D' },
  { id: 'closing', label: 'Closing', color: '#3DBE7E' },
];

const greeting = () => {
  const h = new Date().getHours();
  return h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening';
};

const fmtDue = (d?: string) => formatDueShort(d);
const isOverdue = (a: ActionItem) => !!a.due_date && a.status !== 'completed' && a.status !== 'cancelled' && new Date(`${a.due_date}T23:59:59`) < new Date();
const money = (v: number, cur: string) => shortMoney(v, cur);

/**
 * Home board of the Bubble layout (/home): the day at a glance. Today's counts
 * with an Open link, quick capture, the assistant, accounts drawn as
 * bubbles (size = notes, red ring = overdue), recently active accounts, the
 * activity columns and the open pipeline. Everything links to the full page.
 */
/** A gentle float per bubble (3-6 px, a 9-15 s loop), different for each account but stable between renders. */
function driftOf(id: number): Record<string, string> {
  const r = (n: number) => { const x = Math.sin(id * 12.9898 + n * 78.233) * 43758.5453; return x - Math.floor(x); };
  return {
    '--dx': `${((r(1) < 0.5 ? -1 : 1) * (3.5 + r(5) * 2.5)).toFixed(1)}px`, '--dy': `${((r(2) < 0.5 ? -1 : 1) * (3 + r(6) * 2)).toFixed(1)}px`,
    '--dur': `${(9 + r(3) * 6).toFixed(1)}s`, '--delay': `${(-r(4) * 15).toFixed(1)}s`,
  };
}

/** The account's own icon and colour when one is set (Settings, AI, MCP), else pastel initials. */
function AccountAvatar({ a }: { a: Account }) {
  if (a.icon_name || a.color) {
    const b = getAccountBrand(a);
    const Icon = b.Icon;
    return <span className="bx-ini" style={{ background: `${b.bgColor}26`, color: b.iconColor }}><Icon className="w-4 h-4" aria-hidden="true" /></span>;
  }
  return <span className="bx-ini" style={{ background: `hsl(${hueOf(a)} 70% 91%)`, color: `hsl(${hueOf(a)} 45% 28%)` }}>{initials(a.name)}</span>;
}

export default function BubbleHome() {
  const navigate = useNavigate();
  /** Makes a whole card a link; buttons, links and fields inside keep their own action. */
  const cardLink = (to: string, label: string) => ({
    role: 'link' as const,
    tabIndex: 0,
    'aria-label': label,
    onClick: (e: React.MouseEvent<HTMLElement>) => {
      if ((e.target as HTMLElement).closest('a,button,input,textarea,select,form,label')) return;
      navigate(to);
    },
    onKeyDown: (e: React.KeyboardEvent<HTMLElement>) => {
      if (e.key === 'Enter' && e.target === e.currentTarget) navigate(to);
    },
  });
  const flags = useFeatureFlags();
  const chats = useOptInFeature('chat_capture');
  const todayEnabled = flags('today_digest');
  const { feed } = useNotifications(todayEnabled);
  const [loadedAccounts, setAccounts] = useState<Account[] | null>(null);
  const [accountsFailed, setAccountsFailed] = useState(false);
  const [loadedItems, setItems] = useState<ActionItem[] | null>(null);
  const [loadedOpps, setOpps] = useState<Opportunity[] | null>(null);
  const [health, setHealth] = useState<Record<string, AccountHealth>>({});
  const [healthFilter, setHealthFilter] = useState<HealthFilter>('all');
  const [healthTarget, setHealthTarget] = useState<HealthTarget | null>(null);
  const longPress = useRef<{ timer?: number; fired: boolean }>({ fired: false });
  const [dlg, setDlg] = useState<Dlg | null>(null);
  // Edit dashboard: a free grid of cards (place, size, settings), saved per window; the older list layout is read once
  const [dash, setDashState] = useState<Dashboard>(() => normalizeDashboard(getJSON('homeGrid', null) ?? getJSON('homeLayout', null)));
  const [editing, setEditing] = useState(false);
  const [adding, setAdding] = useState(false);
  const setDash = (next: Dashboard) => { setDashState(next); setJSON('homeGrid', next); };
  // the Ask card can come with a question already in the box (its settings); typed text always wins
  const askPrompt = String(dash.cards.find((c) => c.type === 'ask')?.settings.prompt ?? '');
  useEffect(() => { if (askPrompt) setQuestion((q) => q || askPrompt); }, [askPrompt]);
  const goalsOn = flags('goals');
  const [dragging, setDragging] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [question, setQuestion] = useState('');
  const fileRef = useRef<HTMLInputElement>(null);
  const fileKind = useRef<CaptureKind>('email');
  const assistantOn = flags('agent_chat') && flags('ai'); // the Bubbler needs AI on (one switch for all AI)
  const [cloud, setCloud] = useState<HTMLDivElement | null>(null);
  const [cloudW, setCloudW] = useState(0);
  const [cloudFitH, setCloudFitH] = useState(0);

  // the bubble cloud fills its card: the width, and the height left below the chips
  useEffect(() => {
    if (!cloud) return;
    const body = cloud.closest('.dash-body') as HTMLElement | null;
    const measure = () => {
      setCloudW(Math.floor(cloud.clientWidth));
      if (body) setCloudFitH(Math.max(0, Math.floor(body.getBoundingClientRect().bottom - cloud.getBoundingClientRect().top - 18)));
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(cloud);
    if (body) ro.observe(body);
    return () => ro.disconnect();
  }, [cloud]);

  const openFile = useCallback(async (file: File | null | undefined, hint?: CaptureKind) => {
    if (!file) return;
    if (/\.vtt$/i.test(file.name)) { setNotice(null); setDlg({ t: 'teams', file }); return; }
    let kind = detectCaptureKind(file.name) ?? hint ?? null;
    if (!kind) kind = detectCaptureKind(null, await file.slice(0, 4000).text().catch(() => ''));
    if (!kind) { setNotice(`“${file.name}” is not an e-mail (.eml) or an invitation (.ics).`); return; }
    setNotice(null);
    setDlg({ t: 'capture', kind, file });
  }, []);

  // drop an .eml / .ics anywhere on the board, or paste e-mail / invitation text
  useEffect(() => {
    const hasFiles = (e: DragEvent) => !!e.dataTransfer && Array.from(e.dataTransfer.types).includes('Files');
    const over = (e: DragEvent) => { if (hasFiles(e)) { e.preventDefault(); setDragging(true); } };
    const leave = (e: DragEvent) => { if (!e.relatedTarget) setDragging(false); };
    const drop = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault(); setDragging(false);
      void openFile(e.dataTransfer?.files?.[0]);
    };
    const paste = (e: ClipboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
      const text = e.clipboardData?.getData('text/plain') ?? '';
      const kind = detectCaptureKind(null, text);
      if (kind) { e.preventDefault(); setDlg({ t: 'capture', kind, text }); }
    };
    window.addEventListener('dragover', over); window.addEventListener('dragleave', leave);
    window.addEventListener('drop', drop); window.addEventListener('paste', paste);
    return () => {
      window.removeEventListener('dragover', over); window.removeEventListener('dragleave', leave);
      window.removeEventListener('drop', drop); window.removeEventListener('paste', paste);
    };
  }, [openFile]);

  const [includePrivate, setIncludePrivate] = useIncludePrivate('home');
  const hidePersonal = useHidePersonalAccounts();
  // What was loaded before the switch still has them, and the account list stays when the next load fails
  const accounts = useMemo(() => loadedAccounts && withoutPersonalWhen(loadedAccounts, hidePersonal), [loadedAccounts, hidePersonal]);
  const personalIds = useMemo(() => new Set((loadedAccounts ?? []).filter((a) => a.is_personal).map((a) => a.id)), [loadedAccounts]);
  const items = useMemo(() => loadedItems && loadedItems.filter((i) => !hidePersonal || !personalIds.has(i.account_id)), [loadedItems, hidePersonal, personalIds]);
  const opps = useMemo(() => loadedOpps && loadedOpps.filter((o) => !hidePersonal || !personalIds.has(o.account_id)), [loadedOpps, hidePersonal, personalIds]);
  const [reload, setReload] = useState(0);
  const shown = useIsActiveTab();
  useAgentDataChanged(({ kinds }) => {
    if (kinds.some((kind) => ['account', 'note', 'activity', 'opportunity'].includes(kind))) setReload((key) => key + 1);
  });
  useEffect(() => {
    if (!shown) return; // Home stays open behind other pages: load again when it comes back
    let old = false; // an answer that comes after the next load has started does not count
    const now = <T,>(set: (value: T) => void) => (value: T) => { if (!old) set(value); };
    // The account list always carries personal accounts (unless hidden); the cross-account numbers leave them out
    getAccounts().then((list) => { now(setAccounts)(list); now(setAccountsFailed)(false); }).catch(() => { now(setAccounts)((had) => had ?? []); now(setAccountsFailed)(true); }); // a failed reload keeps the list
    getAccountsHealth(undefined, includePrivate).then(now(setHealth)).catch(() => now(setHealth)({}));
    getActionItems(includePrivate ? { include_private: true } : undefined).then(now(setItems)).catch(() => now(setItems)([]));
    getOpportunities(includePrivate ? { include_private: true } : undefined).then(now(setOpps)).catch(() => now(setOpps)([]));
    return () => { old = true; };
  }, [includePrivate, hidePersonal, reload, shown]);
  // Personal accounts take part in the bubbles, recent list and health counts only with "Include private"
  const shownAccounts = useMemo(() => (accounts ?? []).filter((a) => includePrivate || !a.is_personal), [accounts, includePrivate]);

  const byKind = feed?.counts.by_kind ?? {};
  const overdue = byKind.activity_overdue ?? 0;
  const dueSoon = (byKind.activity_due_today ?? 0) + (byKind.activity_due_soon ?? 0);
  const quiet = byKind.account_stale ?? 0;
  const staleDays = feed?.thresholds.stale_opportunity_days ?? DEFAULT_STALE_DAYS;

  const overdueByAccount = useMemo(() => {
    const m = new Map<number, number>();
    (items ?? []).filter(isOverdue).forEach((a) => m.set(a.account_id, (m.get(a.account_id) ?? 0) + 1));
    return m;
  }, [items]);

  const bubbles = useMemo(() => {
    // the cloud keeps its shape when a health chip is picked: the other bubbles fade instead of moving (mock "Clean cloud")
    // the 18 biggest, plus every account that needs a look (at risk, watch, snoozed), so each chip has its bubbles
    const ranked = [...shownAccounts].filter((a) => (a.notes_count ?? 0) > 0)
      .sort((a, b) => (b.notes_count ?? 0) - (a.notes_count ?? 0));
    const top = ranked.slice(0, 18);
    const flagged = ranked.slice(18).filter((a) => ['risk', 'watch', 'snoozed'].includes(health[String(a.id)]?.level ?? ''));
    const all = [...top, ...flagged].slice(0, 28);
    // loosely sorted: at risk on the left, then watch, good, and snoozed or no data on the right
    const ANCHOR: Record<string, number> = { risk: 0.3, watch: 0.42, good: 0.56, snoozed: 0.72, no_data: 0.72 };
    return cloudW > 0 ? packBubbles(all.map((a) => ({ id: a.id, value: a.notes_count ?? 1, anchor: ANCHOR[health[String(a.id)]?.level ?? 'no_data'] ?? 0.62 })), cloudW, Math.max(cloudFitH, all.length > 18 ? 320 : 220), 14) : [];
    // (the cloud's height follows: see cloudH)
  }, [shownAccounts, cloudW, cloudFitH, health]);

  // Bubbles you moved by hand stay where you put them (saved per window: x as a share of the width, y in px)
  const [bubblePos, setBubblePos] = useState<Record<string, [number, number]>>(() => getJSON('homeBubblePos', {}) ?? {});
  const [bubDrag, setBubDrag] = useState<{ id: number; x: number; y: number } | null>(null);
  const drag = useRef<{ id: number; sx: number; sy: number; bx: number; by: number; moved: boolean } | null>(null);
  const packedH = Math.max(cloudFitH, 220, ...bubbles.map((b) => b.y + b.r + 4));
  const cloudH = Math.max(packedH, ...bubbles.map((b) => (bubblePos[String(b.id)] ? bubblePos[String(b.id)][1] + b.r + 4 : 0)));
  const placed: PackedBubble[] = useMemo(() => bubbles.map((b) => {
    if (bubDrag?.id === b.id) return { ...b, x: bubDrag.x, y: bubDrag.y };
    const p = bubblePos[String(b.id)];
    return p && cloudW > 0 ? { ...b, x: Math.min(cloudW - b.r, Math.max(b.r, p[0] * cloudW)), y: Math.max(b.r, p[1]) } : b;
  }), [bubbles, bubblePos, bubDrag, cloudW, cloudH]);
  const dropBubble = (id: number, x: number, y: number) => {
    const me = placed.find((b) => b.id === id);
    if (!me || cloudW <= 0) return;
    // the nearest free spot; when the cloud is full there, it may grow downwards a little
    const spot = settleDrop({ x, y, r: me.r }, placed.filter((b) => b.id !== id), cloudW, cloudH + 2 * me.r + 28, 14);
    const next = { ...bubblePos, [String(id)]: [spot.x / cloudW, Math.round(spot.y)] as [number, number] };
    setBubblePos(next);
    setJSON('homeBubblePos', next);
  };
  const resetBubbles = () => { setBubblePos({}); setJSON('homeBubblePos', {}); };

  // Hover summary: open after a short pause on a bubble, stay while the pointer is on the bubble or the panel
  const [peekId, setPeekId] = useState<number | null>(null);
  const peekH = Math.min(440, Math.max(280, cloudH));
  const peekTimer = useRef<number | undefined>(undefined);
  const peekWant = (id: number | null, delay: number) => { window.clearTimeout(peekTimer.current); peekTimer.current = window.setTimeout(() => setPeekId(id), delay); };
  useEffect(() => () => window.clearTimeout(peekTimer.current), []);
  const [productsByAccount, setProductsByAccount] = useState<Map<number, string[]> | null>(null);
  useEffect(() => {
    if (peekId === null || productsByAccount) return;
    getProductHeatmap(180, true).then((h) => {
      const m = new Map<number, string[]>();
      [...h.cells].sort((a, b) => b.notes - a.notes).forEach((c) => m.set(c.account_id, [...(m.get(c.account_id) ?? []), c.product]));
      setProductsByAccount(m);
    }).catch(() => setProductsByAccount(new Map()));
  }, [peekId, productsByAccount]);
  const healthTotals = useMemo(() => healthCounts(health, shownAccounts.filter((a) => (a.notes_count ?? 0) > 0).map((a) => a.id)), [shownAccounts, health]);
  const accountById = useMemo(() => new Map((accounts ?? []).map((a) => [a.id, a])), [accounts]);

  const recentAll = useMemo(() => [...shownAccounts].filter((a) => a.last_note_activity)
    .sort((a, b) => (b.last_note_activity ?? '').localeCompare(a.last_note_activity ?? '')), [shownAccounts]);

  const isPersonalAccount = useCallback((id: number) => personalIds.has(id), [personalIds]);

  const pipeline = useMemo(() => {
    const open = (opps ?? []).filter((o) => !o.archived && !o.outcome && o.stage && o.stage !== 'closed');
    const currency = open.find((o) => o.currency)?.currency ?? 'EUR';
    const total = open.reduce((s, o) => s + (o.amount ?? 0), 0);
    const parts = STAGES.map((st) => ({ ...st, value: open.filter((o) => o.stage === st.id).reduce((s, o) => s + (o.amount ?? 0), 0) }))
      .filter((p) => p.value > 0);
    return { count: open.length, currency, total, parts, open };
  }, [opps]);

  const ask = (text: string) => {
    const q = text.trim();
    if (!q) return;
    window.dispatchEvent(new CustomEvent('bublex:ask', { detail: { text: q, send: true } }));
    setQuestion('');
  };

  /** Notes and voice need an account: ask which, then open the editor on it. */
  const startNote = (mode: 'note' | 'voice') => setDlg({ t: 'pick', mode });

  const openBubbler = () => {
    const btn = document.querySelector<HTMLButtonElement>('button[aria-label="Open My AI Bubbler"]');
    if (btn) btn.click(); else navigate('/settings?section=ai');
  };

  const masked = useAccountMask();
  const accountName = (id: number) => maskAccountText(accountById.get(id)?.name ?? '', masked);
  const loading = accounts === null || items === null;

  // one card of the dashboard: its content from its type and settings (view, design, tiles, filters)
  const widgetCtx: WidgetCtx = {
    items: items ?? [], opps: opps ?? [], accountsCount: shownAccounts.length, accountName, isPersonal: isPersonalAccount,
    includePrivate, fmtDue: (d) => fmtDue(d ?? undefined), pipelineTotal: money(pipeline.total, pipeline.currency),
  };
  const renderCard = (card: Card): React.ReactNode => {
    const set = card.settings as Record<string, unknown> & { design?: string; view?: string; health?: string; limit?: string; account?: string; drop?: boolean; suggestions?: boolean; hot?: boolean };
    const title = (typeof set.title === 'string' && set.title) || metaOf(card.type).label;
    const tiles = (Array.isArray(set.tiles) ? set.tiles : []) as string[];
    const cardItems = (items ?? []).filter((i) => !set.account || String(i.account_id) === set.account);
    // the non-bubble views of Accounts: the card's own Health setting and the chips above the cloud both narrow them
    const viewAccounts = shownAccounts.filter((a) => (set.health === 'all' || !set.health || matchesHealthFilter(health[String(a.id)], (set.health === 'at_risk' ? 'risk' : set.health) as HealthFilter))
      && matchesHealthFilter(health[String(a.id)], healthFilter));
    switch (card.type) {
      case 'today': return (
          <section className={`bx-card${set.design === 'dark' || !set.design ? ' bx-today' : ''}${todayEnabled ? ' is-link' : ''}`} {...(todayEnabled ? cardLink('/today', 'Open Today') : {})}>
            <div className="bx-card-h"><h3>{title}</h3>{todayEnabled && <Link to="/today" className="bx-pill bx-pill-ghost">Open <ArrowRight className="w-3.5 h-3.5" /></Link>}</div>
            {todayEnabled ? (
              <>
                {set.view === 'tiles' || set.view === 'gauge' || set.view === 'bars' ? (
                  <TodayChart view={set.view} overdue={overdue} dueSoon={dueSoon} quiet={quiet} share={onTimeShare(cardItems)} go={() => navigate('/today')} />
                ) : (
                  <div className={`bx-today-nums${set.view === 'list' ? ' is-list' : ''}`}>
                    <Link to="/today" title="Open Today"><b className="bad">{overdue}</b><small>overdue</small></Link>
                    <Link to="/today" title="Open Today"><b>{dueSoon}</b><small>due this week</small></Link>
                    <Link to="/today" title="Open Today"><b className="calm">{quiet}</b><small>quiet accounts</small></Link>
                  </div>
                )}
                {/* Counts and Open only: the bell is where items are worked off (decision 2026-12-02) */}
                {overdue + dueSoon === 0 && (!set.view || set.view === 'numbers' || set.view === 'list') && <p className="bx-today-calm">Nothing urgent. Enjoy the quiet.</p>}
              </>
            ) : (
              <p className="bx-today-calm">The Today digest is switched off. Turn it on in Settings, Admin, Features.</p>
            )}
          </section>

          
      );
      case 'capture': return (
          <section className="bx-card">
            <div className="bx-card-h"><h3>{title}</h3></div>
            <div className={`bx-capture${set.view === 'list' ? ' is-list' : set.view === 'compact' ? ' is-compact' : set.view === 'round' ? ' is-round' : ''}`}>
              {tiles.includes('note') && (<button className="c-sky" aria-label="Note" title="New note" onClick={() => startNote('note')}><span><NotebookPen /></span>Note</button>)}
              {tiles.includes('voice') && (<button className="c-peach" aria-label="Voice" onClick={() => startNote('voice')} title="Pick the account, then talk: the recording starts at once and the text goes into a new note"><span><Mic /></span>Voice</button>)}
              {tiles.includes('email') && (<button className="c-butter" aria-label="E-mail" onClick={() => setDlg({ t: 'capture', kind: 'email' })} title="An e-mail (.eml or pasted text) as a new note"><span><Mail /></span>E-mail</button>)}
              {tiles.includes('ics') && (<button className="c-mint" aria-label="Invitation" onClick={() => setDlg({ t: 'capture', kind: 'ics' })} title="A meeting invitation (.ics) as a new note"><span><CalendarPlus /></span>Invitation</button>)}
              {tiles.includes('teams') && (<button className="c-lilac" aria-label="Transcript" onClick={() => setDlg({ t: 'teams' })} title="A Teams meeting transcript (.vtt or copied text) as a new note"><span><Users /></span>Transcript</button>)}
              {chats && (<button className="c-sky" aria-label="Chat" onClick={() => setDlg({ t: 'chat' })} title="A Slack or Teams chat (copied text or a link) as a new note"><span><MessagesSquare /></span>Chat</button>)}
            </div>
            {set.drop !== false && <button className="bx-drop" onClick={() => { fileKind.current = 'email'; fileRef.current?.click(); }}>
              <FileUp className="w-4 h-4" />Drop an e-mail, an invitation, a Teams transcript (.vtt) or files anywhere
            </button>}
            <input ref={fileRef} type="file" hidden accept=".eml,.ics,.vtt,message/rfc822,text/calendar,text/vtt"
              onChange={(e) => { void openFile(e.target.files?.[0], fileKind.current); e.target.value = ''; }} />
            {notice && <p className="bx-err" role="alert">{notice}</p>}
          </section>

          
      );
      case 'ask': {
        const sugs = (typeof set.own === 'string' && set.own.trim()) ? set.own.split('\n').map((x) => x.trim()).filter(Boolean).slice(0, 8) : SUGGESTIONS;
        const bubblerBtn = assistantOn && (
          <button type="button" className="bx-bubbler-open" onClick={openBubbler} title="Open the Bubbler, the assistant chat">
            <BubbleMark size={18} />Open Bubbler<ArrowRight className="w-3.5 h-3.5" />
          </button>
        );
        const askForm = (
          <form className="bx-askbox bx-askbox-lg" onSubmit={(e) => { e.preventDefault(); ask(question); }}>
            <input value={question} onChange={(e) => setQuestion(e.target.value)} placeholder={sugs[0] ?? 'Ask anything about your accounts…'} data-suggest={sugs[0]} aria-label="Ask the Bubbler" />
            <AiSendButton disabled={!question.trim()} />
          </form>
        );
        // AI off: the switch is in Settings, AI (the Bubbler needs it); otherwise only the assistant is off
        const off = flags('ai')
          ? <p className="bx-today-calm bx-off">The assistant is switched off. <Link to={featuresLink('agent_chat')}>Turn it on in Settings, Admin, Features</Link>.</p>
          : <p className="bx-today-calm bx-off">AI is switched off. <Link to={aiSwitchesLink()}>Turn it on in Settings, AI</Link>.</p>;
        // one line: the box and a round Bubbler button, no title
        if (set.view === 'compact') return (
          <section className="bx-card bx-side bx-askcard is-compact" aria-label={title}>
            {assistantOn ? (
              <div className="bx-ask-line">
                <button type="button" className="bx-ask-mark" onClick={openBubbler} title="Open the Bubbler, the assistant chat" aria-label="Open the Bubbler"><BubbleMark size={22} /></button>
                {askForm}
              </div>
            ) : off}
          </section>
        );
        // only the suggested questions, as chips
        if (set.view === 'chips') return (
          <section className="bx-card bx-side bx-askcard is-chips">
            <div className="bx-card-h"><h3>{title}</h3>{bubblerBtn}</div>
            {assistantOn ? (
              <div className="bx-ask-chips">
                {sugs.map((q) => <button key={q} type="button" className="bx-ask-chip" onClick={() => ask(q)}>{q}</button>)}
              </div>
            ) : off}
          </section>
        );
        return (
          <section className="bx-card bx-side bx-askcard">
            <div className="bx-card-h"><h3>{title}</h3>{bubblerBtn}</div>
            {assistantOn ? (
              <>
                {askForm}
                {set.suggestions !== false && <><div className="bx-ask-try">Try</div>
                <div className="bx-ask-sugs">
                  {sugs.map((q) => (
                    <button key={q} type="button" className="bx-ask-sug" onClick={() => ask(q)}>{q}<ArrowRight className="w-3.5 h-3.5" /></button>
                  ))}
                </div></>}
              </>
            ) : off}
          </section>
        );
      }
      case 'accounts': return (
          <section className="bx-card is-link" {...cardLink('/', 'Open all accounts')}>
            <div className="bx-card-h bx-card-h-wrap"><h3>{title}</h3><span className="bx-count">{shownAccounts.length}</span>
              {(!set.view || set.view === 'bubbles') && <span className="bx-legend">size = notes · colour = health · red ring = overdue · amber dot = opportunities to check</span>}
              <span role="presentation" onClick={(e) => e.stopPropagation()}><IncludePrivateChip value={includePrivate} onChange={setIncludePrivate} /></span>
              <Link to="/" className="bx-pill bx-pill-ghost">All accounts</Link></div>
            {set.view !== 'donut' && set.view !== 'tiles' && <div className="bx-hfilter" role="group" aria-label="Filter by health">
              {visibleHealthFilters(healthTotals, healthFilter).map((f) => (
                <button key={f.id} type="button" className={`bx-hchip h-${f.id}${healthFilter === f.id ? ' on' : ''}`} aria-pressed={healthFilter === f.id}
                  onClick={() => setHealthFilter(f.id)}>{f.label} <b>{healthTotals[f.id]}</b></button>
              ))}
              {(!set.view || set.view === 'bubbles') && Object.keys(bubblePos).length > 0 && (
                <button type="button" className="bx-bub-reset" onClick={(e) => { e.stopPropagation(); resetBubbles(); }} title="Put the bubbles you moved back into the cloud">
                  <RotateCcw className="w-3 h-3" aria-hidden="true" />Reset positions
                </button>
              )}
            </div>}
            {set.view === 'bars' || set.view === 'donut' || set.view === 'tiles' ? (
              <AccountsChart view={set.view} accounts={viewAccounts} health={health} nameOf={(a) => maskAccountText(a.name, masked)} go={() => navigate('/')} />
            ) : set.view === 'list' || set.view === 'grid' ? (
              <ul className={`dash-acc ${set.view === 'grid' ? 'is-grid' : ''}`}>
                {viewAccounts.map((a) => {
                  const od = overdueByAccount.get(a.id) ?? 0;
                  const h = health[String(a.id)];
                  return (
                    <li key={a.id}>
                      <button type="button" onClick={(e) => { e.stopPropagation(); navigate(`/?account=${a.id}`); }} className={h ? `bx-health ${healthClass(h)}` : undefined}>
                        <AccountAvatar a={a} />
                        <span className="tx"><b><span className={ACCOUNT_NAME_CLASS}>{a.name}</span>{a.is_personal && <PersonalLock />}</b><small>{a.notes_count ?? 0} notes{od ? ` · ${od} overdue` : ''}</small></span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            ) : (<div className="bx-bubbles" ref={setCloud} style={{ height: cloudH }}>
              {placed.map((b) => {
                const a = accountById.get(b.id);
                if (!a) return null;
                const hue = hueOf(a);
                const od = overdueByAccount.get(a.id) ?? 0;
                const stale = staleOpportunityCount(a, staleDays);
                const ring = overdueRingWidth(od);
                const h = health[String(a.id)];
                return (
                  <button
                    key={a.id}
                    className={`bx-bub${h ? ` bx-health ${healthClass(h)}` : ''}${od ? ' has-od' : ''}${od >= 5 ? ' is-hot' : ''}${matchesHealthFilter(h, healthFilter) ? '' : ' is-dim'}${bubDrag?.id === a.id ? ' is-drag' : ''}`}
                    aria-hidden={matchesHealthFilter(h, healthFilter) ? undefined : true}
                    tabIndex={matchesHealthFilter(h, healthFilter) ? undefined : -1}
                    style={{ '--ring': `${ring}px`, ...driftOf(a.id), left: b.x - b.r, top: b.y - b.r, width: b.r * 2, height: b.r * 2, ...(h ? {} : { '--tint': `hsl(${hue} 60% 55%)` }) } as React.CSSProperties}
                    title={`${maskAccountText(a.name, masked)}${h ? ` · ${healthTooltip(h)}` : ''} · ${a.notes_count ?? 0} notes${od ? `, ${od} overdue ${od === 1 ? 'activity' : 'activities'}` : ''}${stale ? `, ${staleOpportunitiesTooltip(stale, staleDays)}` : ''}`}
                    onClick={(e) => { e.stopPropagation(); if ((e.target as HTMLElement).closest('.bx-hmore')) return; if (longPress.current.fired || drag.current?.moved) { longPress.current.fired = false; drag.current = null; return; } navigate(`/?account=${a.id}`); }}
                    onContextMenu={(e) => { e.preventDefault(); setHealthTarget({ id: a.id, name: maskAccountText(a.name, masked), health: h, x: e.clientX, y: e.clientY }); }}
                    onPointerDown={(e) => {
                      if (e.button !== 0) return;
                      // the "…" health button is its own control: no drag, no pointer capture (capture sent its click to the bubble)
                      if ((e.target as HTMLElement).closest('.bx-hmore')) return;
                      // grab to move: the bubble follows the pointer once it moved a few px; a plain click still opens the account
                      drag.current = { id: a.id, sx: e.clientX, sy: e.clientY, bx: b.x, by: b.y, moved: false };
                      (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
                      if (e.pointerType === 'mouse') return;
                      const { clientX: x, clientY: y } = e;
                      longPress.current.fired = false;
                      longPress.current.timer = window.setTimeout(() => { if (drag.current?.moved) return; longPress.current.fired = true; setHealthTarget({ id: a.id, name: maskAccountText(a.name, masked), health: h, x, y }); }, 550);
                    }}
                    onPointerMove={(e) => {
                      const d = drag.current;
                      if (!d || d.id !== a.id) return;
                      const dx = e.clientX - d.sx, dy = e.clientY - d.sy;
                      if (!d.moved && Math.hypot(dx, dy) < 5) return;
                      if (!d.moved) { d.moved = true; window.clearTimeout(longPress.current.timer); }
                      setBubDrag({ id: a.id, x: Math.min(cloudW - b.r, Math.max(b.r, d.bx + dx)), y: Math.min(cloudH + b.r, Math.max(b.r, d.by + dy)) });
                    }}
                    onPointerUp={(e) => {
                      window.clearTimeout(longPress.current.timer);
                      const d = drag.current;
                      if (d?.moved && d.id === a.id) dropBubble(a.id, Math.min(cloudW - b.r, Math.max(b.r, d.bx + e.clientX - d.sx)), Math.min(cloudH + b.r, Math.max(b.r, d.by + e.clientY - d.sy)));
                      setBubDrag(null);
                      if (!d?.moved) drag.current = null;
                    }}
                    onPointerCancel={() => { window.clearTimeout(longPress.current.timer); drag.current = null; setBubDrag(null); }}
                    onMouseEnter={() => { if (!bubDrag) peekWant(a.id, 280); }}
                    onMouseLeave={() => peekWant(null, 220)}
                  >
                    {healthBadge(h) && (
                      <i className="bx-hbadge" aria-hidden="true" title={healthBadge(h) === 'snoozed' ? 'Snoozed' : 'Level set by hand'}>
                        {healthBadge(h) === 'snoozed' ? <MoonStar /> : <Pin />}
                      </i>
                    )}
                    <span style={{ fontSize: b.r > 44 ? 13 : 11 }}>{b.r > 34 ? maskAccountText(a.name, masked) : initials(a.name)}{a.is_personal && <PersonalLock className="!ml-1" />}</span>
                    {b.r > 52 && <small>{a.notes_count} notes</small>}
                    {stale > 0 && <i className="bx-bub-st" aria-hidden="true" />}
                    <span className="bx-hmore" role="button" aria-label="Health settings" title="Health settings: expected rhythm, snooze, manual level"
                      onClick={(e) => { e.stopPropagation(); const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); setHealthTarget({ id: a.id, name: maskAccountText(a.name, masked), health: h, x: r.left, y: r.bottom + 4 }); }}>…</span>
                  </button>
                );
              })}
              {(() => {
                const pb = placed.find((x) => x.id === peekId);
                const pa = pb ? accountById.get(pb.id) : undefined;
                if (!pb || !pa || bubDrag || healthTarget) return null; // the health menu wins over the summary
                return (
                  <AccountPeek
                    account={pa}
                    displayName={maskAccountText(pa.name, masked)}
                    health={health[String(pa.id)]}
                    items={(items ?? []).filter((i) => i.account_id === pa.id)}
                    opps={(opps ?? []).filter((o) => o.account_id === pa.id)}
                    products={productsByAccount?.get(pa.id) ?? []}
                    side={pb.x > cloudW / 2 ? 'left' : 'right'}
                    maxHeight={peekH}
                    pos={(() => {
                      // right beside the bubble (the side with room), vertically centred on it, kept inside the cloud
                      const w = Math.min(300, cloudW * 0.42);
                      const right = pb.x + pb.r + 12, left = pb.x - pb.r - 12 - w;
                      const x = right + w <= cloudW ? right : left >= 0 ? left : Math.max(0, Math.min(cloudW - w, right));
                      const y = Math.max(0, Math.min(cloudH - peekH, pb.y - peekH / 2));
                      return { left: Math.round(x), top: Math.round(y) };
                    })()}
                    onOpen={() => navigate(`/?account=${pa.id}`)}
                    go={(path) => navigate(path)}
                    onHealth={(x, y) => { setPeekId(null); setHealthTarget({ id: pa.id, name: maskAccountText(pa.name, masked), health: health[String(pa.id)], x, y }); }}
                    onNewNote={() => navigate(`/?account=${pa.id}&new=1`)}
                    onEnter={() => window.clearTimeout(peekTimer.current)}
                    onLeave={() => peekWant(null, 220)}
                  />
                );
              })()}
            </div>
            )}
            {healthTarget && <HealthPopover target={healthTarget} onClose={() => setHealthTarget(null)} onChanged={(id, nh) => setHealth((prev) => ({ ...prev, [String(id)]: nh }))} />}
          </section>

          
      );
      case 'recent': {
        const rows = recentAll.slice(0, set.limit === 'auto' ? 40 : Number(set.limit) || 5);
        const open = (a: Account) => navigate(`/?account=${a.id}`);
        return (
          <section className="bx-card bx-side is-link" {...cardLink('/', 'Open accounts')}>
            <div className="bx-card-h"><h3>{title}</h3></div>
            {set.view === 'tiles' || set.view === 'bars' ? (
              <RecentChart view={set.view} rows={rows} avatar={(a) => <AccountAvatar a={a} />} nameOf={(a) => maskAccountText(a.name, masked)} lastNote={(a) => fmtDue(a.last_note_activity?.slice(0, 10))} open={open} />
            ) : (
              <ul className={`bx-list${set.view === 'grid' ? ' is-grid' : ''}`}>
                {rows.map((a) => (
                  <li key={a.id}>
                    <button onClick={() => open(a)}>
                      <AccountAvatar a={a} />
                      <span className="tx"><b><span className={ACCOUNT_NAME_CLASS}>{a.name}</span>{a.is_personal && <PersonalLock />}</b><small>{a.notes_count ?? 0} notes · last note {fmtDue(a.last_note_activity?.slice(0, 10))}</small></span>
                      {(a.open_action_items_count ?? 0) > 0 && <span className="bx-count">{a.open_action_items_count} open</span>}
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>
        );
      }
      case 'activities': return (
          <section className="bx-card is-link" {...cardLink('/activity', 'Open the activities board')}>
            <div className="bx-card-h"><h3>{title}</h3><span className="bx-count">{cardItems.filter((i) => i.status !== 'completed' && i.status !== 'cancelled').length} open</span><Link to="/activity" className="bx-pill bx-pill-ghost">Board</Link></div>
            {set.view === 'list' ? (
              <ActivityListCard card={{ ...card, settings: { ...set, limit: '20' } }} ctx={widgetCtx} mode="open" bare />
            ) : set.view === 'grouped' ? (
              <ActivityListCard card={{ ...card, settings: { ...set, limit: '10' } }} ctx={widgetCtx} mode="open" bare />
            ) : set.view === 'accounts' ? (
              <ActivityListCard card={{ ...card, settings: { ...set, view: 'bars' } }} ctx={widgetCtx} mode="open" bare />
            ) : set.view === 'bars' || set.view === 'donut' || set.view === 'tiles' ? (
              <ActivityStatusChart view={set.view} counts={statusCounts(cardItems)} go={() => navigate('/activity')} />
            ) : (<HomeActivityBoard
              items={cardItems}
              onItemsChange={(update) => setItems((prev) => update(prev ?? []))}
              isPersonalAccount={isPersonalAccount}
              accountName={accountName}
              fmtDue={fmtDue}
              isOverdue={isOverdue}
            />)}
          </section>

          
      );
      case 'pipeline': return (
          <section className="bx-card bx-side is-link" {...cardLink('/opportunities', 'Open Opportunities')}>
            <div className="bx-card-h"><h3>{title}</h3><Link to="/opportunities" className="bx-pill bx-pill-ghost">Open <ArrowRight className="w-3.5 h-3.5" /></Link></div>
            <PipelineBody view={set.view ?? 'summary'} open={pipeline.open} count={shownCount(set.count, 3)} target={parseTarget(set.target)} hot={set.hot !== false}
              currency={pipeline.currency} staleDays={staleDays} staleCount={byKind.opportunity_stale ?? 0} fmt={money} stages={STAGES}
              isPersonal={isPersonalAccount} go={(to) => navigate(to)} />
          </section>
          
      );
      case 'overdue': return <ActivityListCard card={card} ctx={widgetCtx} mode="overdue" />;
      case 'upcoming': return <ActivityListCard card={card} ctx={widgetCtx} mode="upcoming" />;
      case 'recentNotes': return <RecentNotesCard card={card} ctx={widgetCtx} />;
      case 'opportunities': return <OpportunitiesCard card={card} ctx={widgetCtx} />;
      case 'products': return <ProductsCard card={card} ctx={widgetCtx} />;
      case 'notesChart': return <NotesChartCard card={card} ctx={widgetCtx} />;
      case 'trending': return <TrendingCard card={card} ctx={widgetCtx} />;
      case 'kpis': return <KpisCard card={card} ctx={widgetCtx} />;
      case 'goals': return goalsOn ? <GoalsCard card={card} /> : <section className="bx-card"><p className="bx-none">Goals is switched off.</p></section>;
      default: return null;
    }
  };

  return (
    <div className="min-h-screen bx-home">
      <TopNav />
      <header className="bx-home-head">
        <div>
          <p className="bx-home-date">Home · {new Date().toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' })}</p>
          <h1>{greeting()}</h1>
          <p className="bx-slogan">{SLOGAN}</p>
        </div>
        <div className="bx-home-actions">
          {!editing && (
            <button type="button" className="bx-pill bx-pill-ghost" onClick={() => setEditing(true)} data-testid="home-edit" title="Move, resize, add and remove cards; the gear on a card sets its view and filters"><LayoutGrid className="w-4 h-4" />Edit dashboard</button>
          )}
          <Link to="/search" className="bx-home-search"><Search className="w-4 h-4" />Search notes, people, accounts</Link>
          <button type="button" className="bx-pill bx-pill-pri" onClick={() => startNote('note')}><Plus className="w-4 h-4" />New note</button>
        </div>
      </header>
      {editing && (
        <DashboardEditBar dash={dash} onChange={setDash} onAdd={() => setAdding(true)} onDone={() => setEditing(false)} />
      )}

      {loading ? (
        <div className="bx-wait"><AiBubbles variant="field" label="Gathering your day…" /></div>
      ) : (
        <div className={`bx-board bx-home-board${editing ? ' is-editing' : ''}`}>
          <div className="b12"><FirstRunChecklist accounts={accounts?.length ?? 0} notes={(accounts ?? []).reduce((n, a) => n + (a.notes_count ?? 0), 0)} onNewNote={() => startNote('note')} /></div>
          <div className="b12">
            <DashboardGrid dashboard={dash} editing={editing} onChange={setDash} render={renderCard}
              accounts={shownAccounts.map((a) => ({ id: a.id, name: maskAccountText(a.name, masked) }))} accountName={accountName} />
          </div>
        </div>
      )}

      {adding && (
        <AddCardDialog present={new Set(dash.cards.map((c) => c.type))} counts={dash.cards.reduce((m, c) => m.set(c.type, (m.get(c.type) ?? 0) + 1), new Map<Card['type'], number>())} onClose={() => setAdding(false)}
          onAdd={(t) => { setDash(addCard(dash, t)); setAdding(false); setEditing(true); }} />
      )}
      {dragging && <div className="bx-dropveil"><FileUp className="w-6 h-6" />Drop the e-mail (.eml), invitation (.ics) or Teams transcript (.vtt)</div>}
      {dlg?.t === 'pick' && (
        <AccountPickDialog
          accounts={accounts}
          failed={accountsFailed}
          onRetry={() => setReload((key) => key + 1)}
          title={dlg.mode === 'voice' ? 'Voice note: which account?' : 'New note: which account?'}
          onClose={() => setDlg(null)}
          onPick={(id) => { const voice = dlg.mode === 'voice'; setDlg(null); navigate(`/?account=${id}&new=1${voice ? '&record=1' : ''}`); }}
        />
      )}
      {dlg?.t === 'teams' && (
        <TeamsTranscriptDialog
          accounts={accounts ?? []}
          initialFile={dlg.file}
          onClose={() => setDlg(null)}
          onCreate={(id, draft) => { stashNewNoteDraft(draft); setDlg(null); navigate(`/?account=${id}&new=1`); }}
        />
      )}
      {dlg?.t === 'chat' && <ChatCaptureDialog onClose={() => setDlg(null)} />}
      {dlg?.t === 'capture' && (
        <CaptureDialog kind={dlg.kind} accounts={accounts ?? []} initialFile={dlg.file} initialText={dlg.text} onClose={() => setDlg(null)} />
      )}
    </div>
  );
}

function initials(name: string) {
  return name.split(/\s+/).map((w) => w[0]).join('').slice(0, 2).toUpperCase();
}

/** A stable pastel hue per account: its own colour when it has one, else from the name. */
function hueOf(a: Account): number {
  const c = a.color?.match(/^#([0-9a-f]{6})$/i)?.[1];
  if (c) {
    const r = parseInt(c.slice(0, 2), 16) / 255, g = parseInt(c.slice(2, 4), 16) / 255, b = parseInt(c.slice(4, 6), 16) / 255;
    const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
    if (d > 0.05) {
      const h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
      return Math.round((h * 60 + 360) % 360);
    }
  }
  let h = 0;
  for (const ch of a.name) h = (h * 31 + ch.charCodeAt(0)) % 360;
  return h;
}
