import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useRovingTabindex } from '../../../hooks/useRovingTabindex';
import { Link, useLocation } from 'react-router-dom';
import {
  BookOpen, House, PanelLeftClose, PanelLeftOpen, Linkedin, ListChecks, NotebookPen, Repeat2, RotateCw, Search, Settings, Sun, FileText, Target, BarChart3, Trophy
} from 'lucide-react';
import BubbleMark from './BubbleMark';
import { appStorage } from '../../../utils/storage';
import { DOCS_URL, GITHUB_URL } from '../../../utils/projectLinks';
import { usePageTabs } from '../../../contexts/PageTabsContext';
import { DOCK_LABELS_KEY, readDockPref, resolveDockLabels, type DockLabelsPref } from '../../../utils/onboarding/dockLabels';
import { isOpportunitiesPath, opportunitiesDockTooltip } from '../../../utils/opportunity/staleBadge';

/** Every control of the dock (own buttons and the tools that open popups). */
const DOCK_STOPS = '.bx-dock-logo, .bx-dock-btn, .bx-dock-me, .notif-bell, .filter-btn, .topnav-tool, .bx-aiact';

const isNativeApp = () => document.documentElement.getAttribute('data-native-app') === 'mac';

export interface DockItem {
  to: string;
  label: string;
  icon: ReactNode;
  badge?: number;
  /** Badge colour class for the activities badge (open / in progress / done). */
  badgeTone?: 'alert' | 'warn' | 'info' | 'ok' | 'muted';
  /** Tooltip text when it differs from the label. */
  tip?: string;
  show?: boolean;
}

interface Props {
  todayEnabled: boolean;
  todayCount: number;
  activitiesCount: number;
  activitiesTone: DockItem['badgeTone'];
  /** Tooltips that name what the badge numbers count ("50 open activities, 15 overdue"). */
  activitiesTip?: string;
  todayTip?: string;
  /** Open opportunities not checked within the stale threshold (0 hides the badge). */
  staleOpportunities?: number;
  staleOpportunityDays?: number;
  showActivitiesBadge: boolean;
  presalesLoopEnabled: boolean;
  linkedInEnabled: boolean;
  goalsEnabled?: boolean;
  wikiEnabled: boolean;
  /** The tools that open popups: AI activity chip, filters, layout + light/dark, notifications. */
  tools: ReactNode;
  versionLabel?: string;
  versionTitle?: string;
  updateDot?: boolean;
}

/**
 * Bubble layout navigation: a slim dock of round buttons on the left edge that
 * replaces the top bar. Every destination and tool of the top bar is here; the
 * labels show as tooltips. Popups opened from the dock open to its right
 * (see utils/layout/anchorPanel).
 */
export default function BubbleDock(p: Props) {
  const { pathname } = useLocation();
  // One tab stop for the whole dock; the arrow keys move between its buttons
  const navRef = useRef<HTMLElement>(null);
  useRovingTabindex(navRef, DOCK_STOPS);
  const isActive = (route: string) => (route === '/' ? pathname === '/' : pathname.startsWith(route));
  // Remember open pages: an icon brings its page back as you left it (its last address)
  const { urlFor, isKept } = usePageTabs();

  // Labels next to the icons: the user's choice (remembered), else automatic on wide windows (>= 1600 px)
  const [pref, setPref] = useState<DockLabelsPref>(() => readDockPref());
  const [width, setWidth] = useState(() => window.innerWidth);
  useEffect(() => {
    const on = () => setWidth(window.innerWidth);
    window.addEventListener('resize', on);
    return () => window.removeEventListener('resize', on);
  }, []);
  const labelled = resolveDockLabels(pref, width);
  useEffect(() => {
    const root = document.documentElement;
    root.setAttribute('data-dock-labels', labelled ? 'on' : 'off');
    return () => root.removeAttribute('data-dock-labels');
  }, [labelled]);
  const toggleLabels = () => {
    const next: DockLabelsPref = labelled ? 'off' : 'on';
    setPref(next);
    try { appStorage.setItem(DOCK_LABELS_KEY, next); } catch { /* private window */ }
  };
  const keptTip = 'the dot means this page stays open and returns as you left it';

  const items: DockItem[] = [
    { to: '/home', label: 'Home', icon: <House /> },
    { to: '/', label: 'Notes', icon: <NotebookPen /> },
    { to: '/today', label: 'Today', icon: <Sun />, badge: p.todayCount, badgeTone: 'alert', show: p.todayEnabled, tip: p.todayTip },
    { to: '/activity', label: 'Activities', icon: <ListChecks />, badge: p.showActivitiesBadge ? p.activitiesCount : 0, badgeTone: p.activitiesTone, tip: p.showActivitiesBadge ? p.activitiesTip : undefined },
    {
      to: '/opportunities', label: 'Opportunities', icon: <Target />,
      badge: p.staleOpportunities ?? 0, badgeTone: 'warn',
      tip: opportunitiesDockTooltip(p.staleOpportunities ?? 0, p.staleOpportunityDays ?? 14),
    },
    { to: '/search', label: 'Search', icon: <Search /> },
    { to: '/manager-report', label: 'Manager report', icon: <FileText /> },
    { to: '/statistics', label: 'Statistics', icon: <BarChart3 /> },
    { to: '/goals', label: 'Goals', icon: <Trophy />, show: p.goalsEnabled !== false, tip: 'Goals: this year\'s goals and what counts for them' },
    { to: '/wiki', label: 'Wiki', icon: <BookOpen />, show: p.wikiEnabled },
    { to: '/presales-loop', label: 'PreSales Loop', icon: <Repeat2 />, show: p.presalesLoopEnabled },
    { to: '/linkedin', label: 'LinkedIn outreach', icon: <Linkedin />, show: p.linkedInEnabled },
  ];

  return (
    <nav ref={navRef} className={`bx-dock${labelled ? ' is-labelled' : ''}`} data-bubble-dock aria-label="Main navigation">
      <Link to="/home" className="bx-dock-logo" title="Bublex · Where notes become answers" aria-label="Bublex home">
        <BubbleMark size={40} />
        {labelled && <span className="bx-dock-word">Bublex</span>}
      </Link>
      <div className="bx-dock-items">
        {items.filter((i) => i.show !== false).map((i) => {
          // The workspace (/) also owns the account page opened from it
          const on = isActive(i.to) || (i.to === '/opportunities' && isOpportunitiesPath(pathname)) || (i.to === '/' && pathname.startsWith('/accounts/') && !pathname.endsWith('/linkedin'));
          return (
            <Link key={i.to} to={urlFor(i.to)} className={`bx-dock-btn${on ? ' is-on' : ''}${!on && isKept(i.to) ? ' is-kept' : ''}`} aria-current={on ? 'page' : undefined} aria-label={i.label}>
              {i.icon}
              {labelled && <span className="bx-dock-label">{i.label}</span>}
              {!!i.badge && i.badge > 0 && (
                <span className={`bx-dock-badge tone-${i.badgeTone ?? 'alert'}`}>{i.badge > 99 ? '99+' : i.badge}</span>
              )}
              {(() => {
                const kept = !on && isKept(i.to);
                const text = `${i.tip ?? i.label}${kept ? ` (${keptTip})` : ''}`;
                return (!labelled || text !== i.label) && <span className="bx-tip">{text}</span>;
              })()}
            </Link>
          );
        })}
      </div>
      <div className="bx-dock-tools">
        {p.tools}
        <button type="button" className="bx-dock-btn" aria-label={labelled ? 'Hide labels' : 'Show labels'} aria-pressed={labelled} onClick={toggleLabels}>
          {labelled ? <PanelLeftClose /> : <PanelLeftOpen />}
          {labelled && <span className="bx-dock-label">Hide labels</span>}
          {!labelled && <span className="bx-tip">Show labels</span>}
        </button>
        {/* The Mac app window has no browser toolbar, so it gets its own reload (also ⌘R). */}
        {isNativeApp() && (
          <button type="button" className="bx-dock-btn" aria-label="Refresh" onClick={() => window.location.reload()}>
            <RotateCw />
            {labelled && <span className="bx-dock-label">Refresh</span>}
            <span className="bx-tip">Refresh (⌘R)</span>
          </button>
        )}
        <Link to={urlFor('/settings')} className={`bx-dock-btn${isActive('/settings') ? ' is-on' : !isActive('/settings') && isKept('/settings') ? ' is-kept' : ''}`} aria-label="Settings">
          <Settings />
          {labelled && <span className="bx-dock-label">Settings</span>}
          {(!labelled || (!isActive('/settings') && isKept('/settings'))) && <span className="bx-tip">{!isActive('/settings') && isKept('/settings') ? `Settings (${keptTip})` : 'Settings'}</span>}
        </Link>
        <div className="bx-dock-me-wrap">
          <Link
            to="/settings?section=about"
            className="bx-dock-me"
            aria-label={p.versionLabel ? `Version ${p.versionLabel}${p.updateDot ? ', update available' : ''}` : 'Admin'}
          >
            AS
            {p.updateDot && <span className="bx-dock-update" title="A new version is available" />}
          </Link>
          <span className="bx-me-card">
            <b>Made by Alexander Seelert</b>
            <i>Where notes become answers</i>
            {p.versionLabel && <em title={p.versionTitle}>Build {p.versionLabel}</em>}
            <a href={GITHUB_URL} target="_blank" rel="noopener noreferrer">GitHub</a>
            <a href={DOCS_URL} target="_blank" rel="noopener noreferrer">Documentation (GitHub Pages)</a>
            <Link to="/settings?section=about">About and version</Link>
          </span>
        </div>
      </div>
    </nav>
  );
}
