import { useIsActiveTab, usePageTabs } from '../../contexts/PageTabsContext';
import { Link, useLocation } from 'react-router-dom';
import { useEffect, useState } from 'react';
import { getActionItemCounts, getPersons, updateUserPreferences } from '../../services/api';
import { Check, X } from 'lucide-react';
import FilterMenu from '../common/FilterMenu';
import NotificationCenter from '../common/NotificationCenter';
import AiActivityIndicator from '../common/AiActivityIndicator';
import LayoutSwitcher from '../common/LayoutSwitcher';
import { useFeatureFlags } from '../../hooks/useFeatureFlags';
import { usePersonalSourcesEnabled, usePresalesLoopEnabled } from '../personal-sources/usePersonalSourcesEnabled';
import { useLayoutContext } from '../../contexts/LayoutContext';
import BubbleDock from '../layouts/bubble/BubbleDock';
import BubbleMark from '../layouts/bubble/BubbleMark';
import CreditMarker from './CreditMarker';
import StorageInfoButton from './StorageInfo';
import AiStatusPill from './AiStatusPill';
import { useNotifications } from '../../hooks/useNotifications';
import { useStaleOpportunities } from '../../hooks/useStaleOpportunities';
import { useVersionInfo } from '../../hooks/useVersionInfo';
import { showUpdateDot, versionLabel, versionTooltip } from '../../utils/updates/updateApply';
import { activitiesBadgeTitle, todayBadgeTitle, type ActivityCounts } from '../../utils/counts/countLabels';
import { badgeCount as digestBadgeCount } from '../../utils/notifications/notifications';
import { DEFAULT_STALE_DAYS } from '../../utils/opportunity/pipeline';
import { AvatarStack } from '../activities/PersonAvatar';
import { readStoredPersonIds, selectionText } from '../../utils/personPicker';
import { getString, setString } from '../../utils/storage';

interface TopNavProps {
  accountName?: string;
  currentFilters?: {
    personName?: string;
    personNames?: string[];
    personAccountCount?: number;
    search?: string;
    onlyWithNotes?: boolean;
    accountCount?: number;
    filteredAccountCount?: number;
  };
  filters?: {
    personIds: number[];
    search: string;
    onlyWithNotes: boolean;
    maskNames: boolean;
  };
  onFiltersChange?: (filters: any) => void;
}

interface LocalFilters {
  personIds: number[];
  search: string;
  onlyWithNotes: boolean;
  maskNames: boolean;
}

interface StoredFilters {
  personIds?: number[];
  search?: string;
  onlyWithNotes?: boolean;
  personName?: string | null;
  personNames?: string[];
  personAccountCount?: number;
  accountCount?: number;
  filteredAccountCount?: number;
}

function TopNavInner({ currentFilters, filters, onFiltersChange }: TopNavProps) {
  const { urlFor } = usePageTabs();
  const location = useLocation();
  const path = location.pathname;
  const todayEnabled = useFeatureFlags()('today_digest');
  const presalesLoopEnabled = usePresalesLoopEnabled();
  const personalSourcesEnabled = usePersonalSourcesEnabled();
  const { layout } = useLayoutContext();
  const linkedInEnabled = useFeatureFlags()('linkedin_outreach');
  const goalsEnabled = useFeatureFlags()('goals');
  const { feed: todayFeed } = useNotifications(todayEnabled);
  const todayCount = digestBadgeCount(todayFeed);
  const staleOppDays = todayFeed?.thresholds.stale_opportunity_days ?? DEFAULT_STALE_DAYS;
  const staleOpportunities = useStaleOpportunities(path, staleOppDays, layout === 'bubble');
  const { version: appVersion, update: updateInfo } = useVersionInfo();
  const [badgeCount, setBadgeCount] = useState<number>(0);
  const [badgeColor, setBadgeColor] = useState<string>('bg-error');
  const [showBadge, setShowBadge] = useState<boolean>(false);
  const [activityCounts, setActivityCounts] = useState<ActivityCounts | null>(null);
  const [globalFilters, setGlobalFilters] = useState<StoredFilters>({});
  
  // Local filters state for pages that don't pass filters prop
  const [localFilters, setLocalFilters] = useState<LocalFilters>(() => {
    const saved = getString('accountFilters');
    if (saved) {
      try {
        const parsed = JSON.parse(saved);
        return {
          // Several people; older saves hold a single personId (or the even older techsalesId)
          personIds: readStoredPersonIds({ ...parsed, personId: parsed.personId ?? parsed.techsalesId }),
          search: parsed.search || '',
          onlyWithNotes: parsed.onlyWithNotes || false,
          maskNames: parsed.maskNames || false,
        };
      } catch (error) {
        console.error('Failed to parse saved filters:', error);
      }
    }
    return {
      personIds: [],
      search: '',
      onlyWithNotes: false,
      maskNames: false,
    };
  });

  // Load global filters from localStorage
  useEffect(() => {
    const loadGlobalFilters = () => {
      try {
        const savedFilters = getString('globalFilters');
        if (savedFilters) {
          const parsed = JSON.parse(savedFilters);
          // Backward-compat: map old techsales* keys -> person* keys
          setGlobalFilters({
            ...parsed,
            personIds: readStoredPersonIds({ ...parsed, personId: parsed.personId ?? parsed.techsalesId }),
            personName: parsed.personName ?? parsed.techsalesName ?? null,
          });
        }
      } catch (error) {
        console.error('Failed to load global filters:', error);
      }
    };

    loadGlobalFilters();
    
    // Listen for storage changes (when filters update on main page)
    const handleStorageChange = (e: StorageEvent) => {
      if (e.key === 'globalFilters' && e.newValue) {
        try {
          const parsed = JSON.parse(e.newValue);
          setGlobalFilters({
            ...parsed,
            personIds: readStoredPersonIds({ ...parsed, personId: parsed.personId ?? parsed.techsalesId }),
            personName: parsed.personName ?? parsed.techsalesName ?? null,
          });
        } catch (error) {
          console.error('Failed to parse storage change:', error);
        }
      }
    };

    window.addEventListener('storage', handleStorageChange);

    return () => {
      window.removeEventListener('storage', handleStorageChange);
    };
  }, []);

  // Reflect the incoming filters prop immediately (event-driven, same-render).
  // Replaces the previous 1s localStorage polling so a filter selection in
  // MainPage propagates without an extra click / timer delay.
  useEffect(() => {
    if (currentFilters) {
      setGlobalFilters(prev => ({ ...prev, ...currentFilters }));
    }
  }, [currentFilters]);

  // Pages that do not pass filters (Settings, Activities, ...): the people badge follows the
  // filter menu's own selection, not the snapshot the account list saved last.
  const [people, setPeople] = useState<Array<{ id: number; name: string }>>([]);
  useEffect(() => {
    if (currentFilters) return;
    getPersons().then((data) => setPeople(data.map((p) => ({ id: p.id, name: p.name })))).catch(() => undefined);
  }, [currentFilters]);
  useEffect(() => {
    if (currentFilters) return;
    const byId = new Map(people.map((p) => [p.id, p.name]));
    const names = localFilters.personIds.map((id) => byId.get(id)).filter((n): n is string => !!n);
    const known = people.map((p) => ({ id: p.id, name: p.name, role: '' }));
    setGlobalFilters((prev) => ({
      ...prev,
      personIds: localFilters.personIds,
      personName: selectionText(localFilters.personIds, known, 1) || null,
      personNames: names,
      personAccountCount: undefined, // only the account list knows how many accounts match
    }));
  }, [currentFilters, localFilters.personIds, people]);

  // Save local filters to localStorage
  useEffect(() => {
    setString('accountFilters', JSON.stringify(localFilters));
  }, [localFilters]);

  // Handle local filter changes
  const handleLocalFiltersChange = async (newFilters: LocalFilters) => {
    setLocalFilters(newFilters);
    // Also update user preferences for persistent settings
    try {
      await updateUserPreferences({
        mask_account_names: newFilters.maskNames,
        only_accounts_with_notes: newFilters.onlyWithNotes,
      });
    } catch (error) {
      console.error('Failed to update user preferences:', error);
    }
  };

  useEffect(() => {
    loadUncompletedCount();
    // Refresh count every 30 seconds
    const interval = setInterval(loadUncompletedCount, 30000);
    return () => clearInterval(interval);
  }, []);

  const loadUncompletedCount = async () => {
    try {
      // One server-side definition (open = open + in progress, not archived) shared with the Activities page and the statistics
      const counts = await getActionItemCounts();
      setActivityCounts(counts);
      if (counts.open > 0) {
        setBadgeCount(counts.open);
        setBadgeColor(counts.open - counts.in_progress > 0 ? 'bg-error' : 'bg-info');
        setShowBadge(true);
      } else if (counts.active > 0 && counts.completed === counts.active) {
        setBadgeCount(counts.completed);
        setBadgeColor('bg-success');
        setShowBadge(true);
      } else if (counts.cancelled > 0) {
        setBadgeCount(counts.cancelled);
        setBadgeColor('bg-apple-gray-400');
        setShowBadge(true);
      } else {
        setShowBadge(false);
      }
    } catch (error) {
      console.error('Failed to load action items count:', error);
    }
  };

  const isActive = (route: string) => {
    if (route === '/') return path === '/';
    return path.startsWith(route);
  };

  const linkClass = (route: string) =>
    `topnav-link${isActive(route) ? ' is-active' : ''}`;

  // Use currentFilters if provided, otherwise use globalFilters
  const displayFilters = currentFilters || globalFilters;
  // Chips appear ONLY while a real filter is active — no filters, no chips.
  const hasFilters = !!displayFilters && !!(
    displayFilters.personName ||
    displayFilters.search ||
    displayFilters.onlyWithNotes
  );

  // Chips can be removed individually when this page owns the filter state (MainPage).
  const activeFilters = filters || localFilters;
  const applyFilters = onFiltersChange || handleLocalFiltersChange;
  const canRemove = !!filters && !!onFiltersChange;
  const removeFilter = (patch: Partial<LocalFilters>) => {
    applyFilters({ ...activeFilters, ...patch });
    if (patch.onlyWithNotes === false) {
      updateUserPreferences({ only_accounts_with_notes: false }).catch((e) =>
        console.error('Failed to update user preferences:', e),
      );
    }
  };
  const removeBtn = (label: string, patch: Partial<LocalFilters>) =>
    canRemove ? (
      <button className="chip-x" aria-label={`Remove filter: ${label}`} title="Remove filter" onClick={() => removeFilter(patch)}>
        <X className="w-3 h-3" />
      </button>
    ) : null;

  // Bubble layout (replaces Bento): the same destinations and tools as a dock on the left edge.
  if (layout === 'bubble') {
    return (
      <>
      {path !== '/' && <div className="credit-row"><AiStatusPill /><StorageInfoButton /><CreditMarker variant="float" /></div>}
      <BubbleDock
        todayEnabled={todayEnabled}
        todayCount={todayCount}
        activitiesCount={badgeCount}
        activitiesTip={activityCounts ? `Activities · ${activitiesBadgeTitle(activityCounts)}` : undefined}
        todayTip={todayCount > 0 ? `Today: what needs you now · ${todayBadgeTitle(todayCount)}` : undefined}
        staleOpportunities={staleOpportunities}
        staleOpportunityDays={staleOppDays}
        activitiesTone={badgeColor === 'bg-error' ? 'alert' : badgeColor === 'bg-info' ? 'info' : badgeColor === 'bg-success' ? 'ok' : 'muted'}
        showActivitiesBadge={showBadge}
        presalesLoopEnabled={!!presalesLoopEnabled}
        linkedInEnabled={linkedInEnabled}
        goalsEnabled={goalsEnabled}
        wikiEnabled={!!personalSourcesEnabled}
        versionLabel={appVersion ? versionLabel(appVersion) : undefined}
        versionTitle={appVersion ? versionTooltip(appVersion, updateInfo?.checked_at, updateInfo?.status) : undefined}
        updateDot={showUpdateDot(updateInfo?.status)}
        tools={
          <>
            <AiActivityIndicator />
            <FilterMenu filters={filters || localFilters} onFiltersChange={onFiltersChange || handleLocalFiltersChange} />
            <NotificationCenter />
            <LayoutSwitcher />
          </>
        }
      />
      </>
    );
  }

  return (
    <nav className="topnav bg-surface border-b border-apple-gray-200 sticky top-0 z-50">
      <div className="max-w-full mx-auto px-6">
        <div className="flex items-center justify-between h-[70px]">
          {/* Left: Logo and Brand (the wordmark only from 1536 px, so the bar fits at 1280 without a side scroll) */}
          <div className="flex items-center gap-4 2xl:gap-8">
            <Link to="/" aria-label="Bublex" className="flex items-center space-x-3 group py-3 hover:opacity-90 transition-all flex-shrink-0 whitespace-nowrap">
              <div className="relative flex items-center justify-center">
                <span className="topnav-mark transition-transform group-hover:scale-105">
                  <BubbleMark size={42} />
                </span>
              </div>
              <div className="topnav-wordmark hidden 2xl:flex flex-col justify-center">
                <span
                  className="text-xl font-bold bg-clip-text"
                  style={{
                    // candy: blue→purple gradient (default :root); other templates
                    // override --color-brand-wordmark to `none` + a solid colour.
                    backgroundImage: 'var(--color-brand-wordmark)',
                    color: 'var(--color-brand-wordmark-solid)',
                    WebkitBackgroundClip: 'text',
                    WebkitTextFillColor: 'var(--color-brand-wordmark-solid)',
                  }}
                >
                  Bublex
                </span>
                <span className="text-[10px] text-gray-500 font-medium tracking-wider uppercase leading-tight">
                  Where notes become answers
                </span>
              </div>
            </Link>

            {/* Navigation Links */}
            <div className="hidden md:flex items-center gap-2">
              <div className="topnav-links" role="menubar">
              <Link to="/" className={linkClass('/')}>
                Accounts
              </Link>
              {todayEnabled && (
                <Link to={urlFor('/today')} className={`${linkClass('/today')} relative`}>
                  Today
                  {todayCount > 0 && (
                    <span className="absolute -top-1 -right-1 flex items-center justify-center min-w-[18px] h-[18px] px-1 text-[10px] font-bold text-white bg-error rounded-full shadow-sm" aria-label={todayBadgeTitle(todayCount)} title={todayBadgeTitle(todayCount)}>
                      {todayCount > 99 ? '99+' : todayCount}
                    </span>
                  )}
                </Link>
              )}
              <Link to={urlFor('/activity')} className={`${linkClass('/activity')} relative`}>
                Activities
                {showBadge && (
                  <span className={`absolute -top-1 -right-1 flex items-center justify-center min-w-[18px] h-[18px] px-1 text-[10px] font-bold text-white ${badgeColor} rounded-full shadow-sm`} title={activityCounts ? activitiesBadgeTitle(activityCounts) : undefined}>
                    {badgeCount > 99 ? '99+' : badgeCount}
                  </span>
                )}
              </Link>
              <Link to={urlFor('/search')} className={linkClass('/search')}>
                Search
              </Link>
              <Link to={urlFor('/manager-report')} className={linkClass('/manager-report')}>
                Manager Reports
              </Link>
              <Link to={urlFor('/statistics')} className={linkClass('/statistics')}>
                Statistics
              </Link>
              {goalsEnabled && (
                <Link to={urlFor('/goals')} className={linkClass('/goals')}>
                  Goals
                </Link>
              )}
              {presalesLoopEnabled && (
                <Link to={urlFor('/presales-loop')} className={linkClass('/presales-loop')}>
                  PreSales Loop
                </Link>
              )}
              {linkedInEnabled && (
                <Link to={urlFor('/linkedin')} className={linkClass('/linkedin')}>
                  LinkedIn
                </Link>
              )}
              <Link to={urlFor('/settings')} className={linkClass('/settings')}>
                Settings
              </Link>
              </div>
              {/* Filter Menu - always show, use passed filters or local filters */}
              <FilterMenu
                filters={filters || localFilters}
                onFiltersChange={onFiltersChange || handleLocalFiltersChange}
              />
            </div>
          </div>

          {/* Right: Filter Badges and Attribution */}
          <div className="flex items-center gap-3 flex-shrink-0">
            {/* Active Filters */}
            {hasFilters && (
              <div className="topnav-chips">
                {displayFilters.filteredAccountCount !== undefined && displayFilters.accountCount !== undefined && (
                  <div className="topnav-chip chip-accounts" title="Accounts shown / total">
                    <span className="chip-dot" />
                    <b>{displayFilters.filteredAccountCount}</b>
                    <span className="chip-of">/ {displayFilters.accountCount}</span>
                    <span>Accounts</span>
                  </div>
                )}
                {displayFilters.personName && (
                  <div className="topnav-chip chip-person" title="Filtered by people">
                    {displayFilters.personNames && displayFilters.personNames.length > 0 ? (
                      <AvatarStack names={displayFilters.personNames} size="xs" />
                    ) : (
                      <span className="chip-avatar">{displayFilters.personName.trim().charAt(0).toUpperCase()}</span>
                    )}
                    <span>{displayFilters.personName}</span>
                    {displayFilters.personAccountCount !== undefined && (
                      <span className="chip-count">{displayFilters.personAccountCount}</span>
                    )}
                    {removeBtn('person', { personIds: [] })}
                  </div>
                )}
                {displayFilters.search && (
                  <div className="topnav-chip chip-search" title="Search filter">
                    <span className="chip-q">&ldquo;{displayFilters.search}&rdquo;</span>
                    {removeBtn('search', { search: '' })}
                  </div>
                )}
                {displayFilters.onlyWithNotes && (
                  <div className="topnav-chip chip-notes" title="Only accounts with notes">
                    <Check className="w-3 h-3" />
                    <span>With Notes</span>
                    {removeBtn('with notes', { onlyWithNotes: false })}
                  </div>
                )}
              </div>
            )}

            {/* Workspace layout switcher (instant) + notifications, grouped as one tool cluster */}
            <div className="topnav-tools">
              <AiActivityIndicator />
              <LayoutSwitcher />
              <NotificationCenter />
            </div>

            {/* Attribution: avatar, credit and the version as a soft pill */}
            <AiStatusPill />
            <StorageInfoButton />
            <CreditMarker variant="bar" />
          </div>
        </div>
      </div>
    </nav>
  );
}

/** A page in a background tab (open pages as tabs) draws no navigation: the current page owns the dock. */
function TopNav(props: TopNavProps) {
  return useIsActiveTab() ? <TopNavInner {...props} /> : null;
}

export default TopNav;
