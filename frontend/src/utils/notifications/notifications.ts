/**
 * Pure logic of the Today page and the notification bell (BL-009 / BL-033): grouping, sorting,
 * links, snooze math, optimistic updates of the feed, and the old browser-side notification
 * builder that stays active while the `today_digest` feature is switched off.
 */
import type { ActionItem } from '../../types';
import type { AppNotification, NotificationFeed, NotificationKind } from '../../services/api/notifications.api';
import { aiSettingsLink } from '../settings/aiSettingsTabs';

export type TodaySectionId = 'overdue' | 'due' | 'stale_accounts' | 'stale_opportunities' | 'attention' | 'info';

export interface TodaySection {
  id: TodaySectionId;
  title: string;
  hint: string;
  kinds: NotificationKind[];
  items: AppNotification[];
}

const SECTION_DEFS: Array<Omit<TodaySection, 'items'>> = [
  { id: 'overdue', title: 'Overdue', hint: 'Open activities past their due date', kinds: ['activity_overdue'] },
  { id: 'due', title: 'Due this week', hint: 'Due today or soon', kinds: ['activity_due_today', 'activity_due_soon'] },
  { id: 'stale_accounts', title: 'Stale accounts', hint: 'No activity for a while', kinds: ['account_stale'] },
  { id: 'stale_opportunities', title: 'Stale opportunities', hint: 'Open deals that were not checked', kinds: ['opportunity_stale'] },
  { id: 'attention', title: 'Needs attention', hint: 'Search index and backup problems', kinds: ['index_failed', 'index_pending', 'backup_stale'] },
  { id: 'info', title: 'For your information', hint: 'Nothing to do', kinds: ['update_available', 'auto_archived', 'new_notes'] },
];

const SEVERITY_ORDER = { error: 0, warning: 1, info: 2 } as const;
const KIND_ORDER: NotificationKind[] = SECTION_DEFS.flatMap((d) => d.kinds);
const NEVER = -1_000_000;

/** Sort weight inside one kind: most urgent first (most overdue, longest stale, never checked first). */
function urgency(n: AppNotification): number {
  if (n.kind === 'activity_overdue' || n.kind === 'activity_due_today' || n.kind === 'activity_due_soon') return n.days ?? 0;
  if (n.kind === 'account_stale' || n.kind === 'opportunity_stale') return n.days === null ? NEVER : -n.days;
  return 0;
}

/** Severity, then kind, then urgency, then key (a total order, so lists never jump around). */
export function compareNotifications(a: AppNotification, b: AppNotification): number {
  return (
    SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity] ||
    KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind) ||
    urgency(a) - urgency(b) ||
    a.key.localeCompare(b.key)
  );
}

/** Today page sections, each sorted; empty sections are left out. */
export function groupNotifications(list: AppNotification[]): TodaySection[] {
  return SECTION_DEFS.map((def) => ({
    ...def,
    items: list.filter((n) => def.kinds.includes(n.kind)).sort(compareNotifications),
  })).filter((section) => section.items.length > 0);
}

/** Where a notification leads (a path for react-router / an anchor). */
export function notificationPath(n: Pick<AppNotification, 'entity_type' | 'entity_id' | 'account_id'>): string {
  switch (n.entity_type) {
    case 'activity':
      return n.entity_id ? `/activity?edit=${n.entity_id}` : '/activity';
    case 'account':
      return n.entity_id ? `/?account=${n.entity_id}` : '/';
    case 'opportunity':
      return n.entity_id ? `/opportunities/${n.entity_id}` : '/';
    case 'note':
      if (n.account_id && n.entity_id) return `/?account=${n.account_id}&note=${n.entity_id}`;
      return n.account_id ? `/?account=${n.account_id}` : '/';
    case 'index':
      return aiSettingsLink('index');
    case 'activities':
      return '/activity';
    case 'update':
      return '/settings?section=admin';
    case 'backup':
      return '/settings?section=backup';
    default:
      return '/';
  }
}

/** "Until I undo": the longest snooze the server accepts (ten years); it ends when you restore it. */
export const UNTIL_UNDO_DAYS = 3650;

export const SNOOZE_CHOICES = [
  { days: 1, label: '1 day' },
  { days: 7, label: '1 week' },
  { days: 30, label: '1 month' },
  { days: UNTIL_UNDO_DAYS, label: 'Until I undo' },
] as const;

/** Whole days from now until the end of `isoDay` (YYYY-MM-DD), at least 1; null for a past or invalid day. */
export function daysUntil(isoDay: string, now: Date = new Date()): number | null {
  const end = new Date(`${isoDay}T23:59:59`);
  if (Number.isNaN(end.getTime())) return null;
  const days = Math.ceil((end.getTime() - now.getTime()) / (24 * 60 * 60 * 1000));
  return days >= 1 ? Math.min(days, UNTIL_UNDO_DAYS) : null;
}

/** When a snooze of `days` days that starts at `now` ends (the server uses the same rule). */
export function snoozeUntil(now: Date, days: number): Date {
  return new Date(now.getTime() + days * 24 * 60 * 60 * 1000);
}

/** "tomorrow" / "in 6 days" / "today" for a snooze end, relative to `now`. */
export function snoozeLabel(until: Date | string, now: Date = new Date()): string {
  const end = typeof until === 'string' ? new Date(until.endsWith('Z') ? until : `${until}Z`) : until;
  const ms = end.getTime() - now.getTime();
  if (ms <= 0) return 'now';
  const days = Math.ceil(ms / (24 * 60 * 60 * 1000));
  if (days > 3 * 365) return 'when you undo it';
  return days <= 1 ? 'tomorrow' : `in ${days} days`;
}

/** Number on the bell: active errors and warnings (info rows are listed but do not count). */
export function badgeCount(feed: NotificationFeed | null): number {
  return feed?.counts.attention ?? 0;
}

function cloneCounts(feed: NotificationFeed) {
  return { ...feed.counts, by_kind: { ...feed.counts.by_kind } };
}

/**
 * The feed as it looks right after dismissing or snoozing `keys`, before the server answered
 * (optimistic update): the rows leave the list and the counts follow.
 */
export function withoutKeys(feed: NotificationFeed, keys: string[], into: 'dismissed' | 'snoozed'): NotificationFeed {
  const gone = new Set(keys);
  const removed = feed.notifications.filter((n) => gone.has(n.key) && n.state === 'active');
  if (removed.length === 0) return feed;
  const counts = cloneCounts(feed);
  for (const n of removed) {
    counts.active -= 1;
    counts[into] += 1;
    if (n.severity !== 'info') counts.attention -= 1;
    counts.by_kind[n.kind] = Math.max(0, (counts.by_kind[n.kind] ?? 0) - 1);
  }
  return {
    ...feed,
    counts,
    total: Math.max(0, feed.total - removed.length),
    notifications: feed.notifications.filter((n) => !(gone.has(n.key) && n.state === 'active')),
  };
}

// ---------------------------------------------------------------------------
// Old behaviour (feature flag today_digest off): notifications built in the browser
// ---------------------------------------------------------------------------

export interface LegacyNotification {
  id: string;
  type: 'info' | 'warning' | 'error';
  title: string;
  message: string;
  actionItemId: number;
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** Overdue (error), due today (warning) and due within 3 days (info) from the activity list. */
export function buildLegacyNotifications(items: ActionItem[], today: Date = new Date()): LegacyNotification[] {
  const start = new Date(today);
  start.setHours(0, 0, 0, 0);
  const out: LegacyNotification[] = [];
  for (const item of items) {
    if (!item.due_date || item.status === 'completed' || item.status === 'cancelled') continue;
    const due = new Date(item.due_date);
    due.setHours(0, 0, 0, 0);
    const diff = Math.floor((due.getTime() - start.getTime()) / DAY_MS);
    const plural = (n: number) => `${n} day${n !== 1 ? 's' : ''}`;
    if (diff < 0) {
      out.push({ id: `overdue-${item.id}`, type: 'error', title: 'Overdue Action Item', message: `"${item.title}" was due ${plural(Math.abs(diff))} ago`, actionItemId: item.id });
    } else if (diff === 0) {
      out.push({ id: `due-today-${item.id}`, type: 'warning', title: 'Due Today', message: `"${item.title}" is due today`, actionItemId: item.id });
    } else if (diff <= 3) {
      out.push({ id: `due-soon-${item.id}`, type: 'info', title: 'Due Soon', message: `"${item.title}" is due in ${plural(diff)}`, actionItemId: item.id });
    }
  }
  return out;
}
