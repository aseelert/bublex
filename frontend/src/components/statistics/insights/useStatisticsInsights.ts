import { useCallback, useEffect, useRef, useState } from 'react';
import { getStatisticsInsights, type StatisticsInsights } from '../../../services/api/statistics.api';

export interface InsightsFilters {
  filterAccountIds: number[];
  dateRangePreset: string;
  customDateRange: { start: string | null; end: string | null };
  includePrivate: boolean;
  windowDays: number;
  weeks: number;
}

/** Loads GET /statistics/insights for the Statistics page; a newer request always wins over an older one. */
export function useStatisticsInsights(f: InsightsFilters) {
  const [data, setData] = useState<StatisticsInsights | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const ticket = useRef(0);
  const key = JSON.stringify([f.filterAccountIds, f.dateRangePreset, f.customDateRange, f.includePrivate, f.windowDays, f.weeks]);

  const load = useCallback(async () => {
    const mine = ++ticket.current;
    setLoading(true);
    try {
      const custom = f.dateRangePreset === 'custom';
      const result = await getStatisticsInsights(
        f.filterAccountIds.length ? f.filterAccountIds : undefined,
        custom ? undefined : f.dateRangePreset,
        custom ? f.customDateRange.start : null,
        custom ? f.customDateRange.end : null,
        f.includePrivate,
        { windowDays: f.windowDays, weeks: f.weeks },
      );
      if (mine !== ticket.current) return;
      setData(result);
      setError(null);
    } catch (err) {
      if (mine !== ticket.current) return;
      console.error('Failed to load statistics insights:', err);
      setError('Could not load the insights.');
    } finally {
      if (mine === ticket.current) setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  useEffect(() => { void load(); }, [load]);
  return { data, loading, error, reload: load };
}
