/**
 * Main Application Component
 * ==========================
 * 
 * Root React component with routing configuration.
 * 
 * Routes:
 *   /                 - AccountList: Browse all customer accounts
 *   /accounts/:id     - AccountPage: maintain one account (team, contacts, links, activities, images)
 *   /linkedin - LinkedInLandingPage: pick the account to draft and track LinkedIn outreach for
 *   /accounts/:id/linkedin - LinkedInOutreachPage: draft and track LinkedIn outreach for one account
 *   /notes/:noteId    - NoteLinkRedirect: the link written into notes ("Note 130"), opens the note in its account
 *   /opportunities    - OpportunitiesPage: the pipeline (board, list, stale filter; /opportunities?stale=1 starts on stale ones)
 *   /opportunities/:id - OpportunityPage: one opportunity (Salesforce link, stage, amount, last checked)
 *   /activity         - ActivityDashboard: Recent activity across accounts
 *   /today            - TodayPage: overdue, due soon, stale accounts and opportunities, index problems
 *   /cleanup          - CleanupPage: things to tidy, with a one-click fix per row
 *   /home             - BubbleHome: the day at a glance (the Home board)
 *   /search           - SearchView: Semantic and fulltext search
 *   /settings         - SettingsPage: AI settings, Ollama configuration
 *
 * Login: components/auth/AuthGate.tsx wraps all routes. When this Bublex requires a login it shows the
 * login screen (or the first setup) instead of the app; without one nothing changes.
 * 
 * Styling:
 *   - Tailwind CSS with custom Apple-inspired theme
 *   - See tailwind.config.js for custom colors (apple-gray, apple-blue)
 *   - Global styles in src/styles/globals.css
 * 
 * Related Files:
 *   - src/components/*.tsx: Page and UI components
 *   - src/services/api.ts: API client
 *   - src/types/index.ts: TypeScript interfaces
 */
import { BrowserRouter as Router, Routes, Route, Navigate, useLocation, type Location } from 'react-router-dom';
import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useFeatureFlags } from './hooks/useFeatureFlags';
import { ActiveTabContext, PageTabsContext } from './contexts/PageTabsContext';
import { isKeptFor, lastUrlFor, loadTabs, saveTabs, tabSpecFor, visitTab, type PageTab } from './utils/tabs/pageTabs';
import { markVisited, startedAsFreshProfile } from './utils/onboarding/firstRun';
import MainPage from './components/MainPage';
import AgentChat from './components/ai/AgentChat';
import AiSwitchSync from './components/common/AiSwitchSync';
import BubblerNudge from './components/ai/BubblerNudge';
import { initializeLayout } from './utils/layout/layoutManager';
import { LayoutProvider } from './contexts/LayoutContext';
import AppErrorBoundary from './components/common/AppErrorBoundary';
import SkipLink from './components/common/SkipLink';
import AppStatus from './components/common/AppStatus';
import StarterDataDialog from './components/common/StarterDataDialog';
import UpdateProgressDialog from './components/common/UpdateProgressDialog';
import AccountMaskGuard from './components/common/AccountMaskGuard';
import { ToastContainer } from './components/common/Toast';
import { NoteLimitDialog } from './components/common/NoteLimitDialog';
import GlobalHotkeys from './components/common/GlobalHotkeys';
import NotFoundPage, { LegacyNoteRedirect, NoteLinkRedirect } from './components/common/NotFoundPage';
import PanelErrorBoundary from './components/common/PanelErrorBoundary';
import AiBubbles from './components/common/AiBubbles';
import AuthGate from './components/auth/AuthGate';

// Pages other than the workspace load on first visit (route-level code splitting)
const BubbleHome = lazy(() => import('./components/layouts/bubble/BubbleHome'));
const ActivityDashboard = lazy(() => import('./components/activities/ActivityDashboard'));
const SearchView = lazy(() => import('./components/search/SearchView'));
const TodayPage = lazy(() => import('./components/today/TodayPage'));
const SettingsPage = lazy(() => import('./components/settings/SettingsPage'));
const AccountPage = lazy(() => import('./components/account-page/AccountPage'));
const OpportunityPage = lazy(() => import('./components/opportunities/OpportunityPage'));
const OpportunitiesPage = lazy(() => import('./components/opportunities/OpportunitiesPage'));
const CleanupPage = lazy(() => import('./components/cleanup/CleanupPage'));
const LinkedInOutreachPage = lazy(() => import('./components/linkedin/LinkedInOutreachPage'));
import LinkedInGate from './components/linkedin/LinkedInGate';
const LinkedInLandingPage =lazy(() => import('./components/linkedin/LinkedInLandingPage'));
const ManagerReportPage = lazy(() => import('./components/manager-report/ManagerReportPage'));
const PresalesLoopPage = lazy(() => import('./components/personal-sources/PresalesLoopPage'));
const WikiPage = lazy(() => import('./components/personal-sources/WikiPage'));
const NewsPage = lazy(() => import('./components/personal-sources/NewsPage'));
const StatisticsPage = lazy(() => import('./components/statistics/StatisticsPage'));
const GoalsPage = lazy(() => import('./components/goals/GoalsPage'));
// Legacy components - kept for reference
// import AccountList from './components/accounts/AccountList';

// Restore the saved layout + light/dark mode before the first paint (no flash of the wrong theme)
initializeLayout();
// Decide now, before any page saves its own defaults: a profile without history lands on Home (not on a note)
const FRESH_PROFILE = startedAsFreshProfile();
// Bublex always starts on Home: the Mac app and a fresh browser load open the bare address "/".
// A link to an account or note ("/?account=…&note=…") or any other page still opens where it points.
if (typeof window !== 'undefined' && window.location.pathname === '/' && !window.location.search) {
  window.history.replaceState(window.history.state, '', `/home${window.location.hash}`);
}

/** The workspace address "/" without an account or note: a fresh profile goes to Home first. */
function WorkspaceRoute() {
  const { search } = useLocation();
  useEffect(() => { markVisited(); }, []);
  if (FRESH_PROFILE && !search && !sessionStorage.getItem('bublex.freshHomeShown')) {
    sessionStorage.setItem('bublex.freshHomeShown', '1');
    return <Navigate replace to="/home" />;
  }
  return <MainPage />;
}

/** All routes, for one location (a background tab renders with its own last address). */
function PageRoutes({ location }: { location: Location }) {
  return (
    <Suspense fallback={<AiBubbles variant="field" label="Loading…" />}>
    <Routes location={location}>
      <Route path="/" element={<WorkspaceRoute />} />
      <Route path="/home" element={<BubbleHome />} />
      <Route path="/activity" element={<ActivityDashboard />} />
      <Route path="/today" element={<TodayPage />} />
      <Route path="/cleanup" element={<CleanupPage />} />
      {/* Products lives in Settings now (settings navigation stays visible) */}
      <Route path="/products" element={<Navigate replace to="/statistics?tab=products" />} />
      <Route path="/search" element={<PanelErrorBoundary panel="search"><SearchView /></PanelErrorBoundary>} />
      <Route path="/statistics" element={<StatisticsPage />} />
      <Route path="/goals" element={<GoalsPage />} />
      <Route path="/manager-report" element={<ManagerReportPage />} />
      <Route path="/presales-loop" element={<PresalesLoopPage />} />
      <Route path="/wiki" element={<WikiPage />} />
      <Route path="/wiki/:slug" element={<WikiPage />} />
      <Route path="/news" element={<NewsPage />} />
      <Route path="/settings" element={<SettingsPage />} />
      <Route path="/accounts/:id" element={<AccountPage />} />
      <Route path="/linkedin" element={<LinkedInGate page><LinkedInLandingPage /></LinkedInGate>} />
      <Route path="/accounts/:id/linkedin" element={<LinkedInGate page><LinkedInOutreachPage /></LinkedInGate>} />
      <Route path="/opportunities" element={<OpportunitiesPage />} />
      <Route path="/opportunities/:id" element={<OpportunityPage />} />
      <Route path="/notes/:noteId" element={<NoteLinkRedirect />} />
      <Route path="/account/:accountId/note/:noteId" element={<LegacyNoteRedirect />} />
      <Route path="*" element={<NotFoundPage />} />
    </Routes>
    </Suspense>
  );
}

/**
 * The pages. With "Remember open pages" (flag page_tabs) the pages you opened stay mounted and
 * hidden while another page is shown, so they keep their state, and the dock links back to each
 * page's last address; the workspace (Notes) is not kept (it restores itself from its address).
 * A crash in one page shows a recoverable screen; navigating to another route clears it.
 */
function RoutedPages() {
  const location = useLocation();
  const enabled = useFeatureFlags()('page_tabs');
  const [tabs, setTabs] = useState<PageTab[]>(() => loadTabs());
  const clock = useRef(Math.max(0, ...tabs.map((t) => t.used)));
  const locations = useRef(new Map<string, Location>());
  const scrolls = useRef(new Map<string, number>());
  const spec = tabSpecFor(location.pathname);
  const activeKey = spec?.key ?? null;
  if (spec) locations.current.set(spec.key, location);

  // Record the visit (and the address to come back to)
  useEffect(() => {
    if (!enabled || !spec) return;
    clock.current += 1;
    const used = clock.current;
    setTabs((t) => visitTab(t, spec, location.pathname + location.search, used));
  }, [enabled, location.pathname, location.search]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (enabled) saveTabs(tabs); }, [enabled, tabs]);

  // Each tab keeps its own scroll position
  const lastKey = useRef<string | null>(activeKey);
  useLayoutEffect(() => {
    const prev = lastKey.current;
    if (prev === activeKey) return;
    if (prev) scrolls.current.set(prev, window.scrollY);
    lastKey.current = activeKey;
    const y = activeKey ? scrolls.current.get(activeKey) : undefined;
    window.scrollTo(0, enabled && y !== undefined ? y : 0);
  }, [activeKey, enabled]);

  const urlFor = useCallback((path: string) => (enabled ? lastUrlFor(tabs, path) : path), [enabled, tabs]);
  const isKept = useCallback((path: string) => enabled && isKeptFor(tabs, path, activeKey), [enabled, tabs, activeKey]);
  const ctx = useMemo(() => ({ enabled, tabs, activeKey, urlFor, isKept }), [enabled, tabs, activeKey, urlFor, isKept]);

  // Pages to render: the current one, plus (with tabs on) the kept-alive pages of the other tabs.
  // One keyed list, so a page keeps its identity (and state) when it becomes current again.
  const pages: Array<{ key: string; location: Location; active: boolean }> = [];
  if (enabled) {
    for (const t of tabs) {
      const loc = locations.current.get(t.key);
      if (t.key === activeKey) pages.push({ key: t.key, location, active: true });
      else if (t.keepAlive && loc) pages.push({ key: t.key, location: loc, active: false });
    }
  }
  if (!pages.some((p) => p.active)) pages.push({ key: activeKey ?? `other:${location.pathname}`, location, active: true });

  return (
    <PageTabsContext.Provider value={ctx}>
      {pages.map((p) => (
        <div key={p.key} hidden={!p.active} className="bx-tabpage">
          <ActiveTabContext.Provider value={p.active}>
            <AppErrorBoundary resetKey={p.location.pathname} area="this page">
              <PageRoutes location={p.location} />
            </AppErrorBoundary>
          </ActiveTabContext.Provider>
        </div>
      ))}
    </PageTabsContext.Provider>
  );
}

function App() {
  useEffect(() => { markVisited(); }, []);
  return (
    <AppErrorBoundary area="Bublex">
      <LayoutProvider>
        {/* The login gate: with a login required nothing below renders (and no data is requested) until you are logged in */}
        <AuthGate>
          <Router future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
            <div className="min-h-screen bg-apple-gray-50">
              <SkipLink />
              <AccountMaskGuard />
              <AppStatus />
              <AiSwitchSync />
              <StarterDataDialog />
              <UpdateProgressDialog />
              <RoutedPages />
              <AgentChat />
              <NoteLimitDialog />
              <ToastContainer />
              <GlobalHotkeys />
              <BubblerNudge />
            </div>
          </Router>
        </AuthGate>
      </LayoutProvider>
    </AppErrorBoundary>
  );
}

export default App;
