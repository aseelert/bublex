import { useIsActiveTab } from '../../contexts/PageTabsContext';
import { useLocation } from 'react-router-dom';
import { useEffect, useState } from 'react';
import { getActionItemCounts, updateUserPreferences } from '../../services/api';
import FilterMenu from '../common/FilterMenu';
import NotificationCenter from '../common/NotificationCenter';
import AiActivityIndicator from '../common/AiActivityIndicator';
import ModeQuickToggle from '../common/ModeQuickToggle';
import { useFeatureFlags } from '../../hooks/useFeatureFlags';
import { useNewsEnabled, usePersonalSourcesEnabled, usePresalesLoopEnabled } from '../personal-sources/usePersonalSourcesEnabled';
import BubbleDock from '../layouts/bubble/BubbleDock';
import CreditMarker from './CreditMarker';
import StorageInfoButton from './StorageInfo';
import AiStatusPill from './AiStatusPill';
import { ACTIVITIES_CHANGED_EVENT } from '../../services/api/client';
import { refreshNotifications, useNotifications } from '../../hooks/useNotifications';
import { useAgentDataChanged } from '../../utils/agent/dataChanged';
import { useStaleOpportunities } from '../../hooks/useStaleOpportunities';
import { useVersionInfo } from '../../hooks/useVersionInfo';
import { showUpdateDot, versionLabel, versionTooltip } from '../../utils/updates/updateApply';
import { activitiesBadgeTitle, todayBadgeTitle, type ActivityCounts } from '../../utils/counts/countLabels';
import { badgeCount as digestBadgeCount } from '../../utils/notifications/notifications';
import { DEFAULT_STALE_DAYS } from '../../utils/opportunity/pipeline';
import { readStoredPersonIds } from '../../utils/personPicker';
import { getString, setString } from '../../utils/storage';

interface TopNavProps {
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

function TopNavInner({ filters, onFiltersChange }: TopNavProps) {
  const location = useLocation();
  const path = location.pathname;
  const todayEnabled = useFeatureFlags()('today_digest');
  const presalesLoopEnabled = usePresalesLoopEnabled();
  const newsEnabled = useNewsEnabled();
  const personalSourcesEnabled = usePersonalSourcesEnabled();
  const linkedInEnabled = useFeatureFlags()('linkedin_outreach');
  const goalsEnabled = useFeatureFlags()('goals');
  const { feed: todayFeed } = useNotifications(todayEnabled);
  const todayCount = digestBadgeCount(todayFeed);
  const staleOppDays = todayFeed?.thresholds.stale_opportunity_days ?? DEFAULT_STALE_DAYS;
  const staleOpportunities = useStaleOpportunities(path, staleOppDays);
  const { version: appVersion, update: updateInfo } = useVersionInfo();
  const [badgeCount, setBadgeCount] = useState<number>(0);
  const [badgeColor, setBadgeColor] = useState<string>('bg-error');
  const [showBadge, setShowBadge] = useState<boolean>(false);
  const [activityCounts, setActivityCounts] = useState<ActivityCounts | null>(null);
  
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

  const refreshCounts = () => {
    void loadUncompletedCount();
    if (todayEnabled) void refreshNotifications();
  };
  useAgentDataChanged(refreshCounts);
  useEffect(() => {
    let timer: number | undefined;
    const changed = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(refreshCounts, 150); // several saves in a row: one request
    };
    window.addEventListener(ACTIVITIES_CHANGED_EVENT, changed);
    return () => { window.clearTimeout(timer); window.removeEventListener(ACTIVITIES_CHANGED_EVENT, changed); };
  }, [todayEnabled]); // eslint-disable-line react-hooks/exhaustive-deps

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

  // Bubble layout: the destinations and tools as a dock on the left edge.
  return (
    <>
    {path !== '/' && <div className="credit-row"><AiStatusPill /><StorageInfoButton /><CreditMarker /></div>}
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
      newsEnabled={!!newsEnabled}
      versionLabel={appVersion ? versionLabel(appVersion) : undefined}
      versionTitle={appVersion ? versionTooltip(appVersion, updateInfo?.checked_at, updateInfo?.status) : undefined}
      updateDot={showUpdateDot(updateInfo?.status)}
      tools={
        <>
          <AiActivityIndicator />
          <FilterMenu filters={filters || localFilters} onFiltersChange={onFiltersChange || handleLocalFiltersChange} />
          {/* With Today on, the Today page and its dock badge replace the bell. */}
          {!todayEnabled && <NotificationCenter />}
          <ModeQuickToggle />
        </>
      }
    />
    </>
  );
}

/** A page in a background tab (open pages as tabs) draws no navigation: the current page owns the dock. */
function TopNav(props: TopNavProps) {
  return useIsActiveTab() ? <TopNavInner {...props} /> : null;
}

export default TopNav;
