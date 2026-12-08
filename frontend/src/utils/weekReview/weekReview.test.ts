import { describe, expect, it } from 'vitest';
import type { WeekReview, WeekReviewTotals } from '../../services/api/week-review.api';
import { accountSegments, deltaText, deltaTone, germanDate, meetingSegments, shiftWeeks, topWithOther, weekDeltaClass, weekReviewText } from './weekReview';

describe('week review helpers', () => {
  it('formats dates and shifts by weeks across month and DST borders', () => {
    expect(germanDate('2026-12-01')).toBe('01.12.2026');
    expect(shiftWeeks('2026-11-30', 1)).toBe('2026-12-07');
    expect(shiftWeeks('2026-03-23', 1)).toBe('2026-03-30');
    expect(shiftWeeks('2026-01-05', -2)).toBe('2025-12-22');
  });

  it('takes the top N and folds the rest into Other', () => {
    const rows = ['a', 'b', 'c', 'd'].map((k, i) => ({ key: k, label: k.toUpperCase(), value: 4 - i }));
    const segs = topWithOther(rows, 2);
    expect(segs.map((s) => s.label)).toEqual(['A', 'B', 'Other']);
    expect(segs[2].value).toBe(3);
    expect(segs.reduce((s, x) => s + x.pct, 0)).toBeCloseTo(100, 0);
    expect(topWithOther(rows, 6).some((s) => s.key === '__other')).toBe(false);
    expect(topWithOther([{ key: 'x', label: 'X', value: 0 }], 3)).toEqual([]);
  });

  it('weights accounts by notes plus completed activities and labels meeting types', () => {
    const rows = [
      { account_id: 1, account_name: 'Alpha', cluster: null, notes: 2, meetings: {}, activities_done: 2, activities_open: 0, share_pct: 80 },
      { account_id: 2, account_name: 'Beta', cluster: null, notes: 1, meetings: {}, activities_done: 0, activities_open: 0, share_pct: 20 },
    ];
    expect(accountSegments(rows).map((s) => [s.label, s.pct])).toEqual([['Alpha', 80], ['Beta', 20]]);
    expect(meetingSegments({ customer: 3, onsite: 1 }).map((s) => s.label)).toEqual(['Customer', 'On-site']);
  });

  it('writes deltas and the copy text', () => {
    expect([deltaText(3), deltaText(-2), deltaText(0)]).toEqual(['+3', '-2', '±0']);
    expect([deltaTone(1), deltaTone(-1), deltaTone(0)]).toEqual(['up', 'down', 'flat']);
    const totals: WeekReviewTotals = { notes: 4, customer_meetings: 2, internal_meetings: 0, partner_meetings: 1, onsite_meetings: 1, activities_created: 3, activities_completed: 2, overdue_now: 1, opportunities_checked: 1, opportunities_updated: 0, files: 0 };
    const review: WeekReview = {
      period: { start: '2026-11-30', end: '2026-12-06', weeks: 1 }, previous_period: { start: '2026-11-23', end: '2026-11-29' },
      totals, previous_totals: totals, deltas: { ...totals, notes: 3 }, meetings_by_type: { customer: 2 },
      accounts: [{ account_id: 1, account_name: 'Alpha', cluster: null, notes: 4, meetings: {}, activities_done: 0, activities_open: 0, share_pct: 100 }],
      topics: [{ name: 'roadmap', kind: 'tag', count: 1 }],
      highlights: [{ note_id: 1, title: 'Kickoff', date: '2026-12-01', account_id: 1, account_name: 'Alpha', meeting_type: 'customer', is_sensitive: false }],
      summary: 'Meine Woche.',
    };
    const text = weekReviewText(review);
    expect(text).toContain('30.11.2026 - 06.12.2026');
    expect(text).toContain('Meine Woche.');
    expect(text).toContain('Notes: 4 (+3 vs previous period)');
    expect(text).toContain('- Alpha: 100%');
    expect(text).toContain('- 01.12.2026 Kickoff (Alpha)');
  });
});

describe('weekDeltaClass', () => {
  it('keeps counts neutral, colours only numbers with a good direction', () => {
    expect(weekDeltaClass('down')).toBe('flat');
    expect(weekDeltaClass('up')).toBe('flat');
    expect(weekDeltaClass('down', true)).toBe('good');
    expect(weekDeltaClass('up', true)).toBe('bad');
    expect(weekDeltaClass('flat', true)).toBe('flat');
  });
});
