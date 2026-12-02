// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { bucketLabel, dateBucket, groupByDate, parseCollapsed } from './noteDateGroups';

// Wednesday 2 December 2026, 12:00 Berlin
const now = new Date('2026-12-02T11:00:00Z').getTime();
const b = (s: string) => dateBucket(s, now);

describe('dateBucket', () => {
  it('today, yesterday and future', () => {
    expect(b('2026-12-02T08:00:00Z')).toBe('today');
    expect(b('2026-12-03T08:00:00Z')).toBe('today');
    expect(b('2026-12-01T23:30:00Z')).toBe('today'); // 00:30 Berlin on the 2nd
    expect(b('2026-12-01T10:00:00Z')).toBe('yesterday');
  });
  it('weeks start on Monday', () => {
    expect(b('2026-11-30 09:00:00')).toBe('this-week'); // Monday
    expect(b('2026-11-29 09:00:00')).toBe('last-week'); // Sunday before
    expect(b('2026-11-23 09:00:00')).toBe('last-week'); // Monday of last week
    expect(b('2026-11-22 09:00:00')).toBe('last-month');
  });
  it('months and years', () => {
    expect(b('2026-12-01T10:00:00Z')).toBe('yesterday');
    expect(b('2026-10-31 10:00:00')).toBe('this-year');
    expect(b('2026-03-01 10:00:00')).toBe('this-year');
    expect(b('2025-12-30 10:00:00')).toBe('y2025');
    expect(b('2023-01-01 10:00:00')).toBe('y2023');
  });
  it('this-month when it is earlier than last week', () => {
    const mid = new Date('2026-12-30T11:00:00Z').getTime(); // Wednesday
    expect(dateBucket('2026-12-02 10:00:00', mid)).toBe('this-month');
  });
  it('January: last month is December of the previous year', () => {
    const jan = new Date('2027-01-28T11:00:00Z').getTime();
    expect(dateBucket('2026-12-15 10:00:00', jan)).toBe('last-month');
    expect(dateBucket('2026-11-15 10:00:00', jan)).toBe('y2026');
  });
  it('null for missing or bad dates', () => {
    expect(b('')).toBeNull();
    expect(dateBucket(undefined, now)).toBeNull();
    expect(b('garbage')).toBeNull();
  });
});

describe('groupByDate', () => {
  const items = [
    { id: 1, d: '2026-12-02T08:00:00Z' },
    { id: 2, d: '2026-12-02T07:00:00Z' },
    { id: 3, d: '2026-12-01T10:00:00Z' },
    { id: 4, d: null },
    { id: 5, d: '2025-05-01 10:00:00' },
  ];
  it('makes consecutive sections, undated items join the previous one', () => {
    const s = groupByDate(items, (i) => i.d, now);
    expect(s.map((x) => [x.label, x.items.map((i) => i.id)])).toEqual([
      ['Today', [1, 2]], ['Yesterday', [3, 4]], ['2025', [5]],
    ]);
  });
  it('labels', () => {
    expect(bucketLabel('this-year')).toBe('Earlier this year');
    expect(bucketLabel('y2024')).toBe('2024');
  });
});

describe('parseCollapsed', () => {
  it('reads a stored list and survives garbage', () => {
    expect([...parseCollapsed('["today","y2025"]')]).toEqual(['today', 'y2025']);
    expect(parseCollapsed('{bad').size).toBe(0);
    expect(parseCollapsed(null).size).toBe(0);
  });
});
