/**
 * Advanced Analytics Tab - Advanced charts and insights
 */
import React from 'react';
import type { AdvancedStatistics, NotesStatistics } from '../../../types';
import { AdvancedChartsSection, NotesTrendSection } from '../sections';

interface AdvancedAnalyticsTabProps {
  advancedStats: AdvancedStatistics | null;
  notesStats: NotesStatistics | null;
}

export const AdvancedAnalyticsTab: React.FC<AdvancedAnalyticsTabProps> = ({
  advancedStats,
  notesStats,
}) => {
  return (
    <div className="space-y-6">
      <div>
        <h3 className="text-lg font-semibold text-apple-gray-900">Advanced Analytics</h3>
        <p className="text-sm text-apple-gray-600 mt-1">
          Deep insights, patterns, and trends across your data
        </p>
      </div>
      
      {advancedStats && (
        <AdvancedChartsSection advancedStats={advancedStats} />
      )}
      
      {notesStats && (
        <NotesTrendSection notesStats={notesStats} />
      )}
    </div>
  );
};