// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { ARCHIVED_GROUP_KEY, archivedLabel, completedLabel, addMinutes, describeDue, dueModeOf, dueSummary, durationLabel, endOptions, quickDates, shiftEnd, startOptions, timeOptions, dueTimesError, dueTimesFor, formatDueTime, groupItems, GROUP_PAGE_SIZE, visibleItems, isDueThisWeek, isOverdue } from './activityUtils';
import type { ActionItem } from '../../types';

const day = (offset: number) => {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

const item = (id: number, extra: Partial<ActionItem> = {}) =>
  ({ id, account_id: 1, title: `T${id}`, status: 'open', position: id, created_at: '', updated_at: '', ...extra }) as ActionItem;

describe('archived activities', () => {
  it('are never overdue or due this week', () => {
    expect(isOverdue(item(1, { due_date: day(-3) }))).toBe(true);
    expect(isOverdue(item(2, { due_date: day(-3), is_archived: true }))).toBe(false);
    expect(isDueThisWeek(item(3, { due_date: day(2) }))).toBe(true);
    expect(isDueThisWeek(item(4, { due_date: day(2), is_archived: true }))).toBe(false);
  });

  it('show a muted due date instead of an overdue warning', () => {
    expect(describeDue(item(1, { due_date: day(-3) }))?.tone).toBe('overdue');
    expect(describeDue(item(2, { due_date: day(-3), is_archived: true }))?.tone).toBe('done');
  });

  it('get their own group at the end whatever the grouping', () => {
    const items = [item(1, { due_date: day(-3) }), item(2, { is_archived: true, due_date: day(-3) }), item(3, { status: 'completed' })];
    for (const by of ['none', 'due', 'status', 'owner', 'account'] as const) {
      const groups = groupItems(items, by);
      const last = groups[groups.length - 1];
      expect(last.key).toBe(ARCHIVED_GROUP_KEY);
      expect(last.items.map((i) => i.id)).toEqual([2]);
      expect(groups.slice(0, -1).flatMap((g) => g.items).map((i) => i.id)).not.toContain(2);
    }
  });

  it('add no archived group when nothing is archived', () => {
    expect(groupItems([item(1)], 'due').some((g) => g.key === ARCHIVED_GROUP_KEY)).toBe(false);
  });
});

describe('completed and auto-archived labels', () => {
  it('shows the completion date only for completed activities', () => {
    expect(completedLabel(item(1, { status: 'completed', completed_at: '2025-03-03T09:00:00' }))).toMatch(/^Completed on 3 Mar/);
    expect(completedLabel(item(2, { status: 'open', completed_at: null }))).toBeNull();
    expect(completedLabel(item(3, { status: 'completed', completed_at: null }))).toBeNull();
  });

  it('labels auto-archived activities with the date and manual ones plainly', () => {
    expect(archivedLabel(item(1, { is_archived: true, archived_by: 'auto', archived_at: '2025-03-03T09:00:00' }))).toMatch(/^Auto-archived 3 Mar/);
    expect(archivedLabel(item(2, { is_archived: true, archived_by: 'user', archived_at: '2025-03-03T09:00:00' }))).toBe('Archived');
    expect(archivedLabel(item(3, { is_archived: true }))).toBe('Archived');
  });
});

describe('due time of an activity', () => {
  it('formats a start time, a range, and nothing for a whole day', () => {
    expect(formatDueTime(item(1, { due_date: '2026-10-14' }))).toBeNull();
    expect(formatDueTime(item(2, { due_date: '2026-10-14', due_time: '14:00:00' }))).toBe('14:00');
    expect(formatDueTime(item(3, { due_date: '2026-10-14', due_time: '10:00:00', due_end_time: '12:30:00' }))).toBe('10:00–12:30');
    expect(formatDueTime(item(4, { due_time: '10:00:00' }))).toBeNull();
  });

  it('derives the mode from the stored values', () => {
    expect(dueModeOf(item(1))).toBe('date');
    expect(dueModeOf(item(2, { due_time: '09:00:00' }))).toBe('time');
    expect(dueModeOf(item(3, { due_time: '09:00:00', due_end_time: '10:00:00' }))).toBe('range');
    expect(dueModeOf(null)).toBe('date');
  });

  it('sends null for the fields the chosen mode does not use', () => {
    expect(dueTimesFor('date', '09:00', '10:00')).toEqual({ due_time: null, due_end_time: null });
    expect(dueTimesFor('time', '09:00', '10:00')).toEqual({ due_time: '09:00', due_end_time: null });
    expect(dueTimesFor('range', '09:00', '10:00')).toEqual({ due_time: '09:00', due_end_time: '10:00' });
  });

  it('validates the times for the chosen mode', () => {
    expect(dueTimesError('date', '', '')).toBeNull();
    expect(dueTimesError('time', '', '')).not.toBeNull();
    expect(dueTimesError('range', '10:00', '10:00')).not.toBeNull();
    expect(dueTimesError('range', '10:00', '11:00')).toBeNull();
  });
});

describe('Outlook-style time picker helpers', () => {
  it('lists the day in 15-minute steps', () => {
    const t = timeOptions();
    expect(t).toHaveLength(96);
    expect(t[0]).toBe('00:00');
    expect(t[95]).toBe('23:45');
  });

  it('adds minutes and stays inside the day', () => {
    expect(addMinutes('09:00', 30)).toBe('09:30');
    expect(addMinutes('23:45', 30)).toBe('23:59');
  });

  it('writes durations like Outlook', () => {
    expect(durationLabel('10:00', '10:30')).toBe('30 min');
    expect(durationLabel('10:00', '11:00')).toBe('1 h');
    expect(durationLabel('10:00', '11:30')).toBe('1 h 30 min');
  });

  it('keeps the length when the start moves and the end after the start', () => {
    expect(shiftEnd('10:00', '11:30', '14:00')).toBe('15:30');
    expect(shiftEnd('', '', '14:00')).toBe('14:30');
    expect(shiftEnd('10:00', '11:00', '23:30')).toBe('23:59');
  });

  it('offers only later end times with durations and keeps an odd stored value', () => {
    const options = endOptions('10:00', '10:20');
    expect(options[0]).toEqual({ value: '10:15', label: '10:15 (15 min)' });
    expect(options.find((o) => o.value === '10:20')?.label).toBe('10:20 (20 min)');
    expect(options.every((o) => o.value > '10:00')).toBe(true);
    expect(startOptions('09:07')).toContain('09:07');
  });

  it('gives quick dates and a summary line', () => {
    const wed = new Date(2026, 9, 14); // Wednesday 14 Oct 2026
    expect(quickDates(wed)).toEqual([
      { label: 'Today', value: '2026-10-14' },
      { label: 'Tomorrow', value: '2026-10-15' },
      { label: 'Next week', value: '2026-10-19' },
    ]);
    expect(dueSummary('2026-10-21', false, '10:00', '11:30')).toBe('Wed 21 Oct, 10:00 to 11:30 (1 h 30 min)');
    expect(dueSummary('2026-10-21', true, '', '')).toBe('Wed 21 Oct, all day');
    expect(dueSummary('', true, '', '')).toBe('');
  });
});

describe('grouping per account and paging', () => {
  const mk = (id: number, account_id: number, status: ActionItem['status'] = 'open') => item(id, { account_id, status });
  it('stacks open items per account, the account with most open items first, done items last in its stack', () => {
    const groups = groupItems([mk(1, 2), mk(2, 2, 'completed'), mk(3, 2), mk(4, 1), mk(5, 3, 'completed')], 'account', (id) => `Acct ${id}`);
    expect(groups.map((g) => g.label)).toEqual(['Acct 2', 'Acct 1', 'Acct 3']);
    expect(groups[0].items.map((i) => i.id)).toEqual([1, 3, 2]);
    expect(groups[0].hint).toBe('2 open · 1 done');
  });
  it('lists one page of items per group and all of them on request', () => {
    const items = Array.from({ length: 40 }, (_, n) => n);
    expect(visibleItems(items, undefined)).toHaveLength(GROUP_PAGE_SIZE);
    expect(visibleItems(items, 30)).toHaveLength(30);
    expect(visibleItems(items, 99)).toHaveLength(40);
  });
});
