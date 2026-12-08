// @vitest-environment node
import { describe, expect, it } from 'vitest';
import {
  countUndated, dueDateAfterDrop, fromIsoDay, itemsByDay, monthGrid, rangeLabel, shiftAnchor, startOfWeek, toIsoDay, weekDays,
} from './activityCalendar';
import type { ActionItem } from '../types';

const item = (id: number, extra: Partial<ActionItem> = {}) =>
  ({ id, account_id: 1, title: `T${id}`, status: 'open', position: id, ...extra }) as ActionItem;

describe('week and month grids', () => {
  it('weeks run Monday to Sunday', () => {
    expect(toIsoDay(startOfWeek(fromIsoDay('2026-03-08')))).toBe('2026-03-02'); // a Sunday
    expect(toIsoDay(startOfWeek(fromIsoDay('2026-03-02')))).toBe('2026-03-02');
    expect(weekDays(fromIsoDay('2026-03-05')).map(toIsoDay)).toEqual([
      '2026-03-02', '2026-03-03', '2026-03-04', '2026-03-05', '2026-03-06', '2026-03-07', '2026-03-08',
    ]);
  });

  it('a month grid covers the month in full weeks', () => {
    const weeks = monthGrid(fromIsoDay('2026-02-15')); // Feb 2026 starts on a Sunday
    expect(weeks.length).toBe(5);
    expect(toIsoDay(weeks[0][0])).toBe('2026-01-26');
    expect(toIsoDay(weeks[4][6])).toBe('2026-03-01');
    expect(weeks.every((w) => w.length === 7)).toBe(true);
    expect(monthGrid(fromIsoDay('2026-02-15')).flat().map(toIsoDay)).toContain('2026-02-28');
  });

  it('a month that spans six weeks gets six rows', () => {
    expect(monthGrid(fromIsoDay('2026-03-10')).length).toBe(6); // Mar 2026: Sunday 1st, Tuesday 31st
  });

  it('navigates by week or by month and clamps the day', () => {
    expect(toIsoDay(shiftAnchor(fromIsoDay('2026-03-05'), 'week', 1))).toBe('2026-03-12');
    expect(toIsoDay(shiftAnchor(fromIsoDay('2026-03-31'), 'month', 1))).toBe('2026-04-30');
    expect(toIsoDay(shiftAnchor(fromIsoDay('2026-01-15'), 'month', -1))).toBe('2025-12-15');
  });

  it('labels the range', () => {
    expect(rangeLabel(fromIsoDay('2026-03-05'), 'week')).toBe('02.03. - 08.03.2026');
  });
});

describe('activities by day', () => {
  it('groups by due date, whole-day first, then by time', () => {
    const map = itemsByDay([
      item(1, { due_date: '2026-03-02', due_time: '14:00:00' }),
      item(2, { due_date: '2026-03-02', due_time: '09:30:00' }),
      item(3, { due_date: '2026-03-02' }),
      item(4, { due_date: '2026-03-03' }),
      item(5),
    ]);
    expect(map.get('2026-03-02')!.map((i) => i.id)).toEqual([3, 2, 1]);
    expect(map.get('2026-03-03')!.map((i) => i.id)).toEqual([4]);
    expect(map.size).toBe(2);
  });

  it('counts activities without a due date', () => {
    expect(countUndated([item(1), item(2, { due_date: '2026-03-02' })])).toBe(1);
  });
});

describe('dropping on a day', () => {
  it('changes the due date, and nothing when dropped on the same day', () => {
    expect(dueDateAfterDrop(item(1, { due_date: '2026-03-02' }), '2026-03-04')).toBe('2026-03-04');
    expect(dueDateAfterDrop(item(1, { due_date: '2026-03-02' }), '2026-03-02')).toBeNull();
  });
});
