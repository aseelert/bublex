/**
 * Statistics API
 * Statistics and metrics endpoints
 */
import { apiClient } from './client';
import type {
  StatisticsOverview,
  NotesStatistics,
  ActivitiesStatistics,
  PerformanceMetrics,
  AccountStatisticsResponse,
  AdvancedStatistics,
  Note,
  ActionItem,
} from '../../types';

export const getStatisticsOverview = async (
  accountIds?: number[],
  dateRange?: string,
  startDate?: string | null,
  endDate?: string | null,
  includePrivate?: boolean
): Promise<StatisticsOverview> => {
  const params: any = {};
  if (accountIds && accountIds.length > 0) params.account_ids = accountIds.join(',');
  // Custom dates take priority over preset date range
  if (startDate && endDate) {
    params.start_date = startDate;
    params.end_date = endDate;
  } else if (dateRange && dateRange !== 'all') {
    params.date_range = dateRange;
  }
  if (includePrivate) params.include_private = true;
  const response = await apiClient.get('/statistics/overview', { params });
  return response.data;
};

export const getNotesStatistics = async (
  accountIds?: number[],
  dateRange?: string,
  startDate?: string | null,
  endDate?: string | null,
  includePrivate?: boolean
): Promise<NotesStatistics> => {
  const params: any = {};
  if (accountIds && accountIds.length > 0) params.account_ids = accountIds.join(',');
  if (startDate && endDate) {
    params.start_date = startDate;
    params.end_date = endDate;
  } else if (dateRange && dateRange !== 'all') {
    params.date_range = dateRange;
  }
  if (includePrivate) params.include_private = true;
  const response = await apiClient.get('/statistics/notes', { params });
  return response.data;
};

export const getActivitiesStatistics = async (
  accountIds?: number[],
  dateRange?: string,
  startDate?: string | null,
  endDate?: string | null,
  includePrivate?: boolean
): Promise<ActivitiesStatistics> => {
  const params: any = {};
  if (accountIds && accountIds.length > 0) params.account_ids = accountIds.join(',');
  if (startDate && endDate) {
    params.start_date = startDate;
    params.end_date = endDate;
  } else if (dateRange && dateRange !== 'all') {
    params.date_range = dateRange;
  }
  if (includePrivate) params.include_private = true;
  const response = await apiClient.get('/statistics/activities', { params });
  return response.data;
};

export const getPerformanceMetrics = async (
  accountIds?: number[],
  dateRange?: string,
  startDate?: string | null,
  endDate?: string | null,
  includePrivate?: boolean
): Promise<PerformanceMetrics> => {
  const params: any = {};
  if (accountIds && accountIds.length > 0) params.account_ids = accountIds.join(',');
  if (startDate && endDate) {
    params.start_date = startDate;
    params.end_date = endDate;
  } else if (dateRange && dateRange !== 'all') {
    params.date_range = dateRange;
  }
  if (includePrivate) params.include_private = true;
  const response = await apiClient.get('/statistics/performance', { params });
  return response.data;
};

export const getAccountStatistics = async (
  accountIds?: number[],
  dateRange?: string,
  startDate?: string | null,
  endDate?: string | null,
  includePrivate?: boolean
): Promise<AccountStatisticsResponse> => {
  const params: any = {};
  if (accountIds && accountIds.length > 0) params.account_ids = accountIds.join(',');
  if (startDate && endDate) {
    params.start_date = startDate;
    params.end_date = endDate;
  } else if (dateRange && dateRange !== 'all') {
    params.date_range = dateRange;
  }
  if (includePrivate) params.include_private = true;
  const response = await apiClient.get('/statistics/accounts', { params });
  return response.data;
};

export const getAdvancedStatistics = async (
  accountIds?: number[],
  dateRange?: string,
  startDate?: string | null,
  endDate?: string | null,
  includePrivate?: boolean
): Promise<AdvancedStatistics> => {
  const params: any = {};
  if (accountIds && accountIds.length > 0) params.account_ids = accountIds.join(',');
  if (startDate && endDate) {
    params.start_date = startDate;
    params.end_date = endDate;
  } else if (dateRange && dateRange !== 'all') {
    params.date_range = dateRange;
  }
  if (includePrivate) params.include_private = true;
  const response = await apiClient.get('/statistics/advanced', { params });
  return response.data;
};

export const getRecentActivity = async (
  accountIds?: number[],
  dateRange?: string,
  startDate?: string | null,
  endDate?: string | null,
  includePrivate?: boolean
): Promise<{
  this_week_notes: Note[];
  this_week_activities: ActionItem[];
  rest_notes: Note[];
  rest_activities: ActionItem[];
}> => {
  const params: any = {};
  if (accountIds && accountIds.length > 0) params.account_ids = accountIds.join(',');
  if (startDate && endDate) {
    params.start_date = startDate;
    params.end_date = endDate;
  } else if (dateRange && dateRange !== 'all') {
    params.date_range = dateRange;
  }
  if (includePrivate) params.include_private = true;
  const response = await apiClient.get('/statistics/recent-activity', { params });
  return response.data;
};


export interface WeeklyBreakdownDay {
  date: string;
  day_label: string;
  notes_count: number;
  activities_count: number;
}

export interface WeeklyBreakdownWeek {
  week_start: string;
  week_end: string;
  week_label: string;
  notes_count: number;
  activities_count: number;
  notes_by_account: Array<{ account_id: number; count: number }>;
  activities_by_account: Array<{ account_id: number; count: number }>;
  daily_breakdown: WeeklyBreakdownDay[];
}

export interface WeeklyBreakdownResponse {
  weeks: WeeklyBreakdownWeek[];
  period: {
    start: string;
    end: string;
  };
}

export const getWeeklyBreakdown = async (
  accountIds?: number[],
  dateRange?: string,
  startDate?: string | null,
  endDate?: string | null,
  includePrivate?: boolean
): Promise<WeeklyBreakdownResponse> => {
  const params: any = {};
  if (accountIds && accountIds.length > 0) params.account_ids = accountIds.join(',');
  if (startDate && endDate) {
    params.start_date = startDate;
    params.end_date = endDate;
  } else if (dateRange && dateRange !== 'all') {
    params.date_range = dateRange;
  }
  if (includePrivate) params.include_private = true;
  const response = await apiClient.get('/statistics/weekly-breakdown', { params });
  return response.data;
};
