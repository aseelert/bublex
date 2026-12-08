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

// ---------- Insights: trends, runtime, rhythm (GET /statistics/insights) ----------
export type InsightTrendState = 'new' | 'rising' | 'steady' | 'cooling' | 'quiet';

export interface InsightTrendRow {
  name: string;
  recent: number;
  previous: number;
  delta: number;
  pct: number | null;
  state: InsightTrendState;
  spark: number[];
  account_id?: number;
  is_competitor?: boolean;
}

export interface InsightGanttRow {
  id: number;
  title: string;
  account_id: number;
  account_name: string;
  status: 'open' | 'in_progress' | 'completed' | 'cancelled';
  created: string | null;
  due: string | null;
  completed: string | null;
  overdue: boolean;
}

export interface StatisticsInsights {
  generated_at: string;
  window_days: number;
  weeks: number;
  weekly?: Array<{ week_start: string; label: string; notes: number; activities_created: number; activities_completed: number; median_days: number | null }>;
  calendar?: { from: string; to: string; max: number; days: Array<{ date: string; notes: number; activities: number; total: number }> };
  rhythm?: { max: number; total: number; cells: Array<{ dow: number; hour: number; count: number }> };
  trending?: { tags: InsightTrendRow[]; products: InsightTrendRow[]; accounts: InsightTrendRow[] };
  sensitive?: {
    total: number; in_period: number; all_notes: number; share_pct: number; recent: number; previous: number; state: InsightTrendState;
    by_account: Array<{ account_id: number; name: string; count: number }>;
    by_month: Array<{ month: string; label: string; count: number }>;
  };
  runtime?: {
    completed: number; median_days: number | null; mean_days: number | null; p90_days: number | null;
    on_time_pct: number | null; with_due_date: number;
    buckets: Array<{ label: string; count: number }>;
    open: number; overdue: number; open_median_age_days: number | null;
    open_age_buckets: Array<{ label: string; count: number }>;
    slowest_accounts: Array<{ account_id: number; name: string; count: number; median_days: number }>;
    gantt: InsightGanttRow[];
    today: string;
  };
}

export const getStatisticsInsights = async (
  accountIds?: number[],
  dateRange?: string,
  startDate?: string | null,
  endDate?: string | null,
  includePrivate?: boolean,
  opts: { windowDays?: number; weeks?: number; sections?: string[] } = {},
): Promise<StatisticsInsights> => {
  const params: Record<string, unknown> = {};
  if (accountIds && accountIds.length > 0) params.account_ids = accountIds.join(',');
  if (startDate && endDate) {
    params.start_date = startDate;
    params.end_date = endDate;
  } else if (dateRange && dateRange !== 'all') {
    params.date_range = dateRange;
  }
  if (includePrivate) params.include_private = true;
  if (opts.windowDays) params.window_days = opts.windowDays;
  if (opts.weeks) params.weeks = opts.weeks;
  if (opts.sections?.length) params.sections = opts.sections.join(',');
  const response = await apiClient.get('/statistics/insights', { params });
  return response.data;
};
