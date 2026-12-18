// @vitest-environment node
import { describe, expect, it } from 'vitest';
import type { ActionItem } from '../../types';
import type { AppNotification, NotificationFeed } from '../../services/api/notifications.api';
import {
  badgeCount,
  buildLegacyNotifications,
  compareNotifications,
  groupNotifications,
  notificationPath,
  snoozeLabel,
  snoozeUntil,
  withoutKeys,
} from './notifications';

const n = (over: Partial<AppNotification>): AppNotification => ({
  key: 'activity:1:overdue:2026-10-01',
  kind: 'activity_overdue',
  severity: 'error',
  title: 'Task',
  subtitle: '',
  entity_type: 'activity',
  entity_id: 1,
  account_id: 1,
  account_name: 'Acme',
  timestamp: '2026-10-01T00:00:00',
  date: '2026-10-01',
  days: -3,
  can_complete: true,
  state: 'active',
  snoozed_until: null,
  dismissed_at: null,
  ...over,
});

describe('groupNotifications', () => {
  it('orders sections, drops empty ones and sorts by urgency inside a section', () => {
    const list = [
      n({ key: 'a', kind: 'activity_overdue', days: -1 }),
      n({ key: 'b', kind: 'activity_overdue', days: -9 }),
      n({ key: 'c', kind: 'activity_due_soon', severity: 'info', days: 5 }),
      n({ key: 'd', kind: 'activity_due_today', severity: 'warning', days: 0 }),
      n({ key: 'e', kind: 'index_failed', entity_type: 'note' }),
    ];
    const sections = groupNotifications(list);
    expect(sections.map((s) => s.id)).toEqual(['overdue', 'due', 'attention']);
    expect(sections[0].items.map((i) => i.key)).toEqual(['b', 'a']); // most overdue first
    expect(sections[1].items.map((i) => i.key)).toEqual(['d', 'c']); // today before soon
  });

  it('lists backup warnings under Needs attention', () => {
    const sections = groupNotifications([n({ key: 'b', kind: 'backup_stale', severity: 'warning', entity_type: 'backup' })]);
    expect(sections.map((s) => s.id)).toEqual(['attention']);
  });

  it('puts the longest stale and never-checked entries first', () => {
    const stale = [
      n({ key: 'x', kind: 'opportunity_stale', severity: 'warning', days: 20 }),
      n({ key: 'y', kind: 'opportunity_stale', severity: 'warning', days: null }),
      n({ key: 'z', kind: 'opportunity_stale', severity: 'warning', days: 45 }),
    ];
    expect(groupNotifications(stale)[0].items.map((i) => i.key)).toEqual(['y', 'z', 'x']);
  });

  it('is a total order (ties fall back to the key)', () => {
    const a = n({ key: 'a' });
    const b = n({ key: 'b' });
    expect(compareNotifications(a, b)).toBeLessThan(0);
    expect(compareNotifications(b, a)).toBeGreaterThan(0);
    expect(compareNotifications(a, a)).toBe(0);
  });
});

describe('notificationPath', () => {
  it('links each entity to its page', () => {
    expect(notificationPath({ entity_type: 'activity', entity_id: 7, account_id: 1 })).toBe('/activity?edit=7');
    expect(notificationPath({ entity_type: 'account', entity_id: 5, account_id: 5 })).toBe('/?account=5');
    expect(notificationPath({ entity_type: 'opportunity', entity_id: 9, account_id: 5 })).toBe('/opportunities/9');
    expect(notificationPath({ entity_type: 'note', entity_id: 3, account_id: 5 })).toBe('/?account=5&note=3');
    expect(notificationPath({ entity_type: 'index', entity_id: null, account_id: null })).toBe('/settings?section=ai&tab=index');
    expect(notificationPath({ entity_type: 'activities', entity_id: null, account_id: null })).toBe('/activity');
    expect(notificationPath({ entity_type: 'backup', entity_id: null, account_id: null })).toBe('/settings?section=backup');
  });
});

describe('snooze math', () => {
  it('adds whole days', () => {
    const now = new Date('2026-10-08T10:00:00Z');
    expect(snoozeUntil(now, 1).toISOString()).toBe('2026-10-09T10:00:00.000Z');
    expect(snoozeUntil(now, 7).toISOString()).toBe('2026-10-15T10:00:00.000Z');
  });

  it('describes when it ends', () => {
    const now = new Date('2026-10-08T10:00:00Z');
    expect(snoozeLabel('2026-10-09T10:00:00', now)).toBe('tomorrow');
    expect(snoozeLabel('2026-10-14T09:00:00', now)).toBe('in 6 days');
    expect(snoozeLabel('2026-10-08T09:00:00', now)).toBe('now');
  });
});

describe('optimistic updates', () => {
  const feed = (): NotificationFeed => ({
    enabled: true,
    generated_at: '2026-10-08T10:00:00',
    thresholds: { stale_account_days: 30, stale_opportunity_days: 14, due_soon_days: 7 },
    counts: { active: 3, attention: 2, snoozed: 0, dismissed: 1, by_kind: { activity_overdue: 1, activity_due_soon: 1, account_stale: 1 } },
    total: 3,
    truncated: false,
    notifications: [
      n({ key: 'a' }),
      n({ key: 'b', kind: 'activity_due_soon', severity: 'info' }),
      n({ key: 'c', kind: 'account_stale', severity: 'warning' }),
    ],
  });

  it('removes the rows and moves the counts', () => {
    const next = withoutKeys(feed(), ['a', 'b'], 'snoozed');
    expect(next.notifications.map((x) => x.key)).toEqual(['c']);
    expect(next.counts).toMatchObject({ active: 1, attention: 1, snoozed: 2, dismissed: 1 });
    expect(next.counts.by_kind.activity_overdue).toBe(0);
    expect(next.total).toBe(1);
    expect(badgeCount(next)).toBe(1);
  });

  it('leaves the feed alone for unknown keys and does not mutate the input', () => {
    const original = feed();
    expect(withoutKeys(original, ['zzz'], 'dismissed')).toBe(original);
    withoutKeys(original, ['a'], 'dismissed');
    expect(original.notifications).toHaveLength(3);
    expect(original.counts.active).toBe(3);
    expect(badgeCount(null)).toBe(0);
  });
});

describe('buildLegacyNotifications (flag off)', () => {
  const day = (offset: number) => {
    const d = new Date('2026-10-08T12:00:00');
    d.setDate(d.getDate() + offset);
    return d.toISOString().slice(0, 10);
  };
  const item = (id: number, offset: number | null, status: ActionItem['status'] = 'open'): ActionItem =>
    ({ id, account_id: 1, title: `T${id}`, status, due_date: offset === null ? undefined : day(offset), position: 0 }) as ActionItem;

  it('keeps the old ids, wording and 3 day window', () => {
    const out = buildLegacyNotifications(
      [item(1, -2), item(2, 0), item(3, 3), item(4, 4), item(5, null), item(6, -1, 'completed'), item(7, -1, 'cancelled')],
      new Date('2026-10-08T12:00:00'),
    );
    expect(out.map((o) => [o.id, o.type])).toEqual([['overdue-1', 'error'], ['due-today-2', 'warning'], ['due-soon-3', 'info']]);
    expect(out[0].message).toBe('"T1" was due 2 days ago');
    expect(out[2].message).toBe('"T3" is due in 3 days');
  });
});

describe('update notification', () => {
  it('opens Settings → Admin', () => {
    expect(notificationPath({ entity_type: 'update', entity_id: null, account_id: null })).toBe('/settings?section=admin');
  });
});

describe('long and custom snoozes', () => {
  it('daysUntil counts whole days to the end of a date, refuses the past', async () => {
    const { daysUntil } = await import('./notifications');
    const now = new Date('2026-12-14T10:00:00');
    expect(daysUntil('2026-12-15', now)).toBe(2);
    expect(daysUntil('2026-12-14', now)).toBe(1);
    expect(daysUntil('2026-12-13', now)).toBeNull();
    expect(daysUntil('nope', now)).toBeNull();
  });
  it('a snooze of years reads as "until you undo it"', async () => {
    const { snoozeLabel, UNTIL_UNDO_DAYS } = await import('./notifications');
    const now = new Date('2026-12-14T10:00:00Z');
    expect(snoozeLabel(new Date(now.getTime() + UNTIL_UNDO_DAYS * 864e5), now)).toBe('when you undo it');
  });
});
