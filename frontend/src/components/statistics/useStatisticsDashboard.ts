import { useIncludePrivate } from '../../hooks/useIncludePrivate';
import { useEffect, useState, useCallback } from 'react';
import {
  getStatisticsOverview,
  getNotesStatistics,
  getActivitiesStatistics,
  getPerformanceMetrics,
  getAccountStatistics,
  getAdvancedStatistics,
  getRecentActivity,
  getAccounts,
} from '../../services/api';
import type {
  StatisticsOverview,
  NotesStatistics,
  ActivitiesStatistics,
  PerformanceMetrics,
  AccountStatisticsResponse,
  AdvancedStatistics,
  Account,
  Note,
  ActionItem,
} from '../../types';
import type { DateRangePreset, CustomDateRange } from '../common/DateRangePicker';

export function useStatisticsDashboard() {
  const [overview, setOverview] = useState<StatisticsOverview | null>(null);
  const [notesStats, setNotesStats] = useState<NotesStatistics | null>(null);
  const [activitiesStats, setActivitiesStats] = useState<ActivitiesStatistics | null>(null);
  const [performanceMetrics, setPerformanceMetrics] = useState<PerformanceMetrics | null>(null);
  const [accountStats, setAccountStats] = useState<AccountStatisticsResponse | null>(null);
  const [advancedStats, setAdvancedStats] = useState<AdvancedStatistics | null>(null);
  const [thisWeekNotes, setThisWeekNotes] = useState<Note[]>([]);
  const [thisWeekActivities, setThisWeekActivities] = useState<ActionItem[]>([]);
  const [restNotes, setRestNotes] = useState<Note[]>([]);
  const [restActivities, setRestActivities] = useState<ActionItem[]>([]);
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [filterAccountIds, setFilterAccountIds] = useState<number[]>([]);
  const [dateRangePreset, setDateRangePreset] = useState<DateRangePreset>('all');
  const [customDateRange, setCustomDateRange] = useState<CustomDateRange>({ start: null, end: null });
  const [showFilters, setShowFilters] = useState(false);
  const [includePrivate, setIncludePrivate] = useIncludePrivate('statistics');

  const loadAccounts = useCallback(async () => {
    try {
      const accountsData = await getAccounts();
      setAccounts(accountsData);
    } catch (err) {
      console.error('Failed to load accounts:', err);
    }
  }, []);

  const loadStatistics = useCallback(async () => {
    try {
      setLoading(true);
      setError(null);
      const accountFilter = filterAccountIds.length > 0 ? filterAccountIds : undefined;
      
      // Determine which date parameters to use
      const dateRangeParam = dateRangePreset === 'custom' ? undefined : dateRangePreset;
      const startDate = dateRangePreset === 'custom' ? customDateRange.start : null;
      const endDate = dateRangePreset === 'custom' ? customDateRange.end : null;
      
      const [overviewData, notesData, activitiesData, performanceData, accountStatsData, advancedData, recentActivityData] =
        await Promise.all([
          getStatisticsOverview(accountFilter, dateRangeParam, startDate, endDate, includePrivate),
          getNotesStatistics(accountFilter, dateRangeParam, startDate, endDate, includePrivate),
          getActivitiesStatistics(accountFilter, dateRangeParam, startDate, endDate, includePrivate),
          getPerformanceMetrics(accountFilter, dateRangeParam, startDate, endDate, includePrivate),
          getAccountStatistics(accountFilter, dateRangeParam, startDate, endDate, includePrivate),
          getAdvancedStatistics(accountFilter, dateRangeParam, startDate, endDate, includePrivate),
          getRecentActivity(accountFilter, dateRangeParam, startDate, endDate, includePrivate),
        ]);
      setOverview(overviewData);
      setNotesStats(notesData);
      setActivitiesStats(activitiesData);
      setPerformanceMetrics(performanceData);
      setAccountStats(accountStatsData);
      setAdvancedStats(advancedData);
      setThisWeekNotes(recentActivityData.this_week_notes);
      setThisWeekActivities(recentActivityData.this_week_activities);
      setRestNotes(recentActivityData.rest_notes);
      setRestActivities(recentActivityData.rest_activities);
    } catch (err) {
      console.error('Failed to load statistics:', err);
      setError('Failed to load statistics. Please try again.');
    } finally {
      setLoading(false);
    }
  }, [filterAccountIds, dateRangePreset, customDateRange, includePrivate]);

  useEffect(() => {
    loadAccounts();
  }, [loadAccounts]);

  useEffect(() => {
    loadStatistics();
  }, [loadStatistics]);

  const toggleAccountFilter = useCallback((accountId: number) => {
    setFilterAccountIds((prev) =>
      prev.includes(accountId) ? prev.filter((id) => id !== accountId) : [...prev, accountId]
    );
  }, []);

  const clearFilters = useCallback(() => {
    setFilterAccountIds([]);
    setDateRangePreset('all');
    setCustomDateRange({ start: null, end: null });
  }, []);

  const applyDateRange = useCallback((preset: DateRangePreset, customRange: CustomDateRange) => {
    setDateRangePreset(preset);
    setCustomDateRange(customRange);
  }, []);

  return {
    overview,
    notesStats,
    activitiesStats,
    performanceMetrics,
    accountStats,
    advancedStats,
    thisWeekNotes,
    thisWeekActivities,
    restNotes,
    restActivities,
    accounts,
    loading,
    error,
    filterAccountIds,
    dateRangePreset,
    customDateRange,
    showFilters,
    setShowFilters,
    loadStatistics,
    loadAccounts,
    includePrivate,
    setIncludePrivate,
    toggleAccountFilter,
    clearFilters,
    applyDateRange,
  };
}
