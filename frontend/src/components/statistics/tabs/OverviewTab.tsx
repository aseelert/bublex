/**
 * Overview Tab - management-ready executive summary plus recent activity
 */
import React from 'react';
import type {
  StatisticsOverview,
  NotesStatistics,
  PerformanceMetrics,
  AdvancedStatistics,
  AccountStatisticsResponse,
  Note,
  ActionItem,
} from '../../../types';
import { ExecutiveSummarySection, RecentActivitySection } from '../sections';

interface OverviewTabProps {
  overview: StatisticsOverview | null;
  notesStats: NotesStatistics | null;
  advancedStats: AdvancedStatistics | null;
  accountStats: AccountStatisticsResponse | null;
  performanceMetrics: PerformanceMetrics | null;
  thisWeekNotes: Note[];
  thisWeekActivities: ActionItem[];
  restNotes: Note[];
  restActivities: ActionItem[];
}

export const OverviewTab: React.FC<OverviewTabProps> = ({
  overview,
  notesStats,
  advancedStats,
  accountStats,
  performanceMetrics,
  thisWeekNotes,
  thisWeekActivities,
  restNotes,
  restActivities,
}) => {
  return (
    <div className="space-y-8">
      {overview && (
        <ExecutiveSummarySection
          overview={overview}
          notesStats={notesStats}
          performanceMetrics={performanceMetrics}
          advancedStats={advancedStats}
          accountStats={accountStats}
        />
      )}

      <RecentActivitySection
        thisWeekNotes={thisWeekNotes}
        thisWeekActivities={thisWeekActivities}
        restNotes={restNotes}
        restActivities={restActivities}
      />
    </div>
  );
};
