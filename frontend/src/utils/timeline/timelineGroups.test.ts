import { describe, expect, it } from 'vitest';
import type { TimelineItem } from '../../services/api/timeline.api';
import { groupByMonth, itemLabel } from './timelineGroups';

const item = (key: string, date: string | null, extra: Partial<TimelineItem> = {}): TimelineItem =>
  ({ key, type: 'note', event: 'created', ref_id: 1, title: key, date, detail: null, ...extra });

describe('groupByMonth', () => {
  it('groups consecutive items by month and keeps the order', () => {
    const groups = groupByMonth([
      item('a', '2026-12-05T10:00:00+00:00'), item('b', '2026-12-01T10:00:00+00:00'),
      item('c', '2026-11-30T10:00:00+00:00'), item('d', '2025-12-01T10:00:00+00:00'),
    ]);
    expect(groups.map(g => [g.key, g.items.map(i => i.key)])).toEqual([
      ['2026-12', ['a', 'b']], ['2026-11', ['c']], ['2025-12', ['d']],
    ]);
    expect(groups[0].label).toBe('December 2026');
  });
  it('uses the Berlin calendar month and treats a missing timezone as UTC', () => {
    expect(groupByMonth([item('x', '2026-11-30T23:30:00+00:00')])[0].key).toBe('2026-12');
    expect(groupByMonth([item('y', '2026-11-30 12:00:00')])[0].key).toBe('2026-11');
  });
  it('drops items without a usable date and handles an empty list', () => {
    expect(groupByMonth([item('n', null), item('z', 'kaputt')])).toEqual([]);
    expect(groupByMonth([])).toEqual([]);
  });
});

describe('itemLabel', () => {
  it('names type and event', () => {
    expect(itemLabel(item('a', null))).toBe('Note created');
    expect(itemLabel(item('a', null, { type: 'activity', event: 'completed' }))).toBe('Activity completed');
    expect(itemLabel(item('a', null, { type: 'file', event: 'added' }))).toBe('File added');
  });
});
