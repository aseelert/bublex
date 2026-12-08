/**
 * Notifications API (Today digest)
 * The feed behind the Today page and the bell: computed on the server, with dismissals and
 * snoozes stored there. See backend/app/api/notifications.py.
 */
import { apiClient } from './client';

export type NotificationKind =
  | 'activity_overdue'
  | 'activity_due_today'
  | 'activity_due_soon'
  | 'account_stale'
  | 'opportunity_stale'
  | 'index_failed'
  | 'index_pending'
  | 'backup_stale'
  | 'update_available'
  | 'auto_archived'
  | 'new_notes';

export type NotificationSeverity = 'error' | 'warning' | 'info';
export type NotificationStatus = 'active' | 'snoozed' | 'dismissed';

export interface AppNotification {
  /** Stable key, for example `activity:12:overdue:2026-10-01`; a state change produces a new key. */
  key: string;
  kind: NotificationKind;
  severity: NotificationSeverity;
  title: string;
  subtitle: string;
  /** What to open: activity | account | opportunity | note | index | activities | notes | update | backup */
  entity_type: 'activity' | 'account' | 'opportunity' | 'note' | 'index' | 'activities' | 'notes' | 'update' | 'backup';
  entity_id: number | null;
  account_id: number | null;
  account_name: string | null;
  /** The row belongs to a personal account: shown masked until the user unhides it. */
  is_personal?: boolean;
  timestamp: string;
  date: string | null;
  /** Activities: days until due (negative = overdue). Stale rows: days since the last note / check (null = never). Aggregates: the count. */
  days: number | null;
  can_complete: boolean;
  state: NotificationStatus;
  snoozed_until: string | null;
  dismissed_at: string | null;
}

export interface NotificationCounts {
  active: number;
  /** Active errors and warnings (what the bell badge shows). */
  attention: number;
  snoozed: number;
  dismissed: number;
  by_kind: Partial<Record<NotificationKind, number>>;
  /** Activity numbers from the shared definition (open, overdue, archived, ...), same as GET /action-items/counts. */
  activities?: import('../../utils/counts/countLabels').ActivityCounts;
}

export interface NotificationFeed {
  enabled: boolean;
  generated_at: string;
  thresholds: { stale_account_days: number; stale_opportunity_days: number; due_soon_days: number };
  counts: NotificationCounts;
  total: number;
  truncated: boolean;
  notifications: AppNotification[];
}

export interface NotificationQuery {
  status?: NotificationStatus | 'all';
  kind?: NotificationKind[];
  severity?: NotificationSeverity;
  account_id?: number;
  include_new_notes?: boolean;
  limit?: number;
}

export const getNotifications = async (query: NotificationQuery = {}): Promise<NotificationFeed> => {
  const { kind, ...rest } = query;
  const response = await apiClient.get('/notifications', { params: { ...rest, kind: kind?.length ? kind.join(',') : undefined } });
  return response.data;
};

export const dismissNotifications = async (keys: string[]): Promise<{ dismissed: number; keys: string[] }> => {
  const response = await apiClient.post('/notifications/dismiss', { keys });
  return response.data;
};

/** Dismiss every active notification (optionally one kind / account); returns the keys so the caller can offer Undo. */
export const dismissAllNotifications = async (
  options: { kinds?: NotificationKind[]; account_id?: number } = {},
): Promise<{ dismissed: number; keys: string[] }> => {
  const response = await apiClient.post('/notifications/dismiss', { all: true, ...options });
  return response.data;
};

export const snoozeNotifications = async (
  keys: string[],
  days: number,
): Promise<{ snoozed: number; keys: string[]; snoozed_until: string }> => {
  const response = await apiClient.post('/notifications/snooze', { keys, days });
  return response.data;
};

export const restoreNotifications = async (keys: string[]): Promise<{ restored: number; keys: string[] }> => {
  const response = await apiClient.post('/notifications/restore', { keys });
  return response.data;
};
