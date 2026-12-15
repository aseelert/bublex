import { describe, expect, it } from 'vitest';
import { checkedShare, dayStrip, daysBetween, dueBuckets, niceMax, parseTarget, shortMoney, weekBuckets } from './cardViews';

const TODAY = '2026-12-16'; // a Wednesday

describe('cardViews', () => {
  it('counts days between dates', () => {
    expect(daysBetween('2026-12-01', '2026-12-16')).toBe(15);
    expect(daysBetween('2026-12-16', '2026-12-10')).toBe(-6);
  });

  it('buckets overdue by how late', () => {
    const b = dueBuckets(['2026-12-15', '2026-12-09', '2026-12-01', '2026-10-01'], 'overdue', TODAY);
    expect(b.map((x) => x.count)).toEqual([2, 1, 1]);
  });

  it('buckets upcoming by distance', () => {
    const b = dueBuckets(['2026-12-16', '2026-12-17', '2026-12-20', '2026-12-30'], 'upcoming', TODAY);
    expect(b.map((x) => x.count)).toEqual([1, 1, 1, 1]);
  });

  it('builds a day strip with an overflow column only when needed', () => {
    const s = dayStrip(['2026-12-16', '2026-12-17'], 'upcoming', TODAY, 7);
    expect(s).toHaveLength(7);
    expect(s[0]).toMatchObject({ label: '16', count: 1 });
    const o = dayStrip(['2026-01-01', '2026-12-15'], 'overdue', TODAY, 7);
    expect(o).toHaveLength(8);
    expect(o[0]).toMatchObject({ edge: true, count: 1 });
    expect(o[o.length - 1]).toMatchObject({ label: '15', count: 1 });
  });

  it('counts notes per week, Monday start, oldest first', () => {
    const w = weekBuckets(['2026-12-14T10:00:00', '2026-12-16', '2026-12-08', '2025-01-01'], 3, TODAY);
    expect(w.map((x) => x.start)).toEqual(['2026-11-30', '2026-12-07', '2026-12-14']);
    expect(w.map((x) => x.count)).toEqual([0, 1, 2]);
  });

  it('shares checked opportunities', () => {
    expect(checkedShare(['2026-12-10', '2026-09-01', null], 30, TODAY)).toEqual({ checked: 1, total: 3 });
  });

  it('rounds gauge ends and parses targets', () => {
    expect(niceMax(3)).toBe(10);
    expect(niceMax(11)).toBe(20);
    expect(niceMax(120)).toBe(200);
    expect(parseTarget('12,5')).toBe(12.5);
    expect(parseTarget('')).toBeNull();
    expect(parseTarget('-3')).toBeNull();
  });

  it('writes short amounts in one style', () => {
    expect(shortMoney(10_540_000, 'eur')).toBe('10.5M EUR');
    expect(shortMoney(1_200_000, 'EUR')).toBe('1.2M EUR');
    expect(shortMoney(980_000, 'EUR')).toBe('980k EUR');
    expect(shortMoney(7_500, 'EUR')).toBe('7.5k EUR');
    expect(shortMoney(640, 'EUR')).toBe('640 EUR');
    expect(shortMoney(2_000_000, null)).toBe('2M');
  });
});
