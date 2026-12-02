/**
 * Week in review API (GET /api/review/week). See backend/app/api/week_review.py.
 */
import { apiClient } from './client';

export interface WeekReviewTotals {
  notes: number;
  customer_meetings: number;
  internal_meetings: number;
  partner_meetings: number;
  onsite_meetings: number;
  activities_created: number;
  activities_completed: number;
  overdue_now: number;
  opportunities_checked: number;
  opportunities_updated: number;
  files: number;
}

export interface WeekReviewAccountRow {
  account_id: number;
  account_name: string;
  cluster: string | null;
  notes: number;
  meetings: Record<string, number>;
  activities_done: number;
  activities_open: number;
  share_pct: number;
}

export interface WeekReviewTopic { name: string; kind: 'tag' | 'product'; count: number }

export interface WeekReviewHighlight {
  note_id: number;
  title: string;
  date: string | null;
  account_id: number;
  account_name: string | null;
  meeting_type: string;
  is_sensitive: boolean;
}

export interface WeekReview {
  period: { start: string; end: string; weeks: number };
  previous_period: { start: string; end: string };
  totals: WeekReviewTotals;
  previous_totals: WeekReviewTotals;
  deltas: WeekReviewTotals;
  meetings_by_type: Record<string, number>;
  accounts: WeekReviewAccountRow[];
  topics: WeekReviewTopic[];
  highlights: WeekReviewHighlight[];
  summary?: string | null;
  summary_error?: string | null;
}

export const weekReviewApi = {
  get: async (params: { start?: string; weeks?: number; summary?: boolean; include_private?: boolean } = {}): Promise<WeekReview> => {
    const response = await apiClient.get<WeekReview>('/review/week', {
      params: { start: params.start, weeks: params.weeks, summary: params.summary ? 1 : undefined, include_private: params.include_private ? true : undefined },
      timeout: params.summary ? 180000 : undefined,
    });
    return response.data;
  },
};
