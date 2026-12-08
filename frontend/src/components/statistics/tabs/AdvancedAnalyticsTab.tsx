/**
 * Advanced Analytics: weekday pattern, quarters, account heat, last 12 months, engagement, growth and tags.
 */
import React from 'react';
import type { AdvancedStatistics, NotesStatistics } from '../../../types';
import { AdvancedChartsSection, NotesTrendSection } from '../sections';

interface AdvancedAnalyticsTabProps {
  advancedStats: AdvancedStatistics | null;
  notesStats: NotesStatistics | null;
}

export const AdvancedAnalyticsTab: React.FC<AdvancedAnalyticsTabProps> = ({ advancedStats, notesStats }) => (
  <div className="si-stack">
    {advancedStats && <AdvancedChartsSection advancedStats={advancedStats} />}
    {notesStats && <NotesTrendSection notesStats={notesStats} />}
  </div>
);
