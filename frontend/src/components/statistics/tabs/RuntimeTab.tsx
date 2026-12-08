/** Runtime: how long activities take from open to done, how old the open ones are, and a gantt. */
import React from 'react';
import AiBubbles from '../../common/AiBubbles';
import type { StatisticsInsights } from '../../../services/api/statistics.api';
import { RuntimePanel } from '../insights/RuntimePanel';

export const RuntimeTab: React.FC<{ insights: StatisticsInsights | null; loading: boolean; error: string | null }> = ({ insights, loading, error }) => {
  if (loading && !insights) return <div className="flex items-center justify-center h-64"><AiBubbles variant="field" label="Measuring runtimes" /></div>;
  if (error && !insights) return <p className="si-empty" role="alert">{error}</p>;
  if (!insights?.runtime) return null;
  return <RuntimePanel rt={insights.runtime} />;
};
