import { describe, expect, it } from 'vitest';
import {
  ALL_TIME,
  filterNotesByRange,
  isRangeActive,
  rangeFromPickerPreset,
  resolveChatRange,
} from './chatDateRange';

// Wednesday, 14 October 2026, local time
const NOW = new Date(2026, 9, 14, 15, 30);

const note = (id: number, created: string) => ({ id, created_at: created });

describe('resolveChatRange', () => {
  it('does not limit anything for all time', () => {
    expect(resolveChatRange(ALL_TIME, NOW)).toBeNull();
    expect(isRangeActive(ALL_TIME)).toBe(false);
  });

  it('last week is a rolling window of 7 days including today', () => {
    const r = resolveChatRange({ preset: 'last_week', start: null, end: null }, NOW)!;
    expect(r.from).toEqual(new Date(2026, 9, 8, 0, 0));
    expect(r.to.getDate()).toBe(14);
    expect(r.to.getHours()).toBe(23);
  });

  it('last month and last 3 months use 30 and 90 days', () => {
    const month = resolveChatRange({ preset: 'last_month', start: null, end: null }, NOW)!;
    const quarter = resolveChatRange({ preset: 'last_3_months', start: null, end: null }, NOW)!;
    expect(month.from).toEqual(new Date(2026, 8, 15));
    expect(quarter.from).toEqual(new Date(2026, 6, 17));
  });

  it('a custom range is inclusive on both days', () => {
    const r = resolveChatRange({ preset: 'custom', start: '2026-09-01', end: '2026-09-30' }, NOW)!;
    expect(r.from).toEqual(new Date(2026, 8, 1, 0, 0));
    expect(r.to.getDate()).toBe(30);
    expect(r.to.getHours()).toBe(23);
  });

  it('an incomplete custom range does not limit anything', () => {
    expect(resolveChatRange({ preset: 'custom', start: '2026-09-01', end: null }, NOW)).toBeNull();
  });
});

describe('filterNotesByRange', () => {
  const notes = [
    note(1, '2026-10-14T09:00:00'),
    note(2, '2026-10-08T00:00:00'),
    note(3, '2026-10-07T23:59:00'),
    note(4, '2026-08-01T10:00:00'),
  ];

  it('uses the meeting date of a note that has one, not the day it was imported', () => {
    const imported = [{ ...note(5, '2026-10-14T09:00:00'), due_date: '2026-05-12' }, { ...note(6, '2026-08-01T10:00:00'), due_date: '2026-10-13' }];
    expect(filterNotesByRange(imported, { preset: 'last_week', start: null, end: null }, NOW).map((n) => n.id)).toEqual([6]);
  });

  it('returns every note for all time', () => {
    expect(filterNotesByRange(notes, ALL_TIME, NOW)).toHaveLength(4);
  });

  it('keeps the first day of the window and drops the day before', () => {
    const ids = filterNotesByRange(notes, { preset: 'last_week', start: null, end: null }, NOW).map((n) => n.id);
    expect(ids).toEqual([1, 2]);
  });

  it('last 3 months reaches back to August', () => {
    const ids = filterNotesByRange(notes, { preset: 'last_3_months', start: null, end: null }, NOW).map((n) => n.id);
    expect(ids).toEqual([1, 2, 3, 4]);
  });

  it('can be empty', () => {
    const r = { preset: 'custom' as const, start: '2025-01-01', end: '2025-01-31' };
    expect(filterNotesByRange(notes, r, NOW)).toEqual([]);
  });
});

describe('rangeFromPickerPreset', () => {
  it('last week is the previous Monday to Sunday', () => {
    expect(rangeFromPickerPreset('last_week', { start: null, end: null }, NOW)).toEqual({
      preset: 'custom',
      start: '2026-10-05',
      end: '2026-10-11',
    });
  });

  it('this week runs Monday to Sunday', () => {
    const r = rangeFromPickerPreset('this_week', { start: null, end: null }, NOW);
    expect([r.start, r.end]).toEqual(['2026-10-12', '2026-10-18']);
  });

  it('on a Sunday the week still starts on the Monday before', () => {
    const sunday = new Date(2026, 9, 18, 10);
    const r = rangeFromPickerPreset('this_week', { start: null, end: null }, sunday);
    expect([r.start, r.end]).toEqual(['2026-10-12', '2026-10-18']);
  });

  it('this month and this year cover the whole period', () => {
    const month = rangeFromPickerPreset('this_month', { start: null, end: null }, NOW);
    const year = rangeFromPickerPreset('this_year', { start: null, end: null }, NOW);
    expect([month.start, month.end]).toEqual(['2026-10-01', '2026-10-31']);
    expect([year.start, year.end]).toEqual(['2026-01-01', '2026-12-31']);
  });

  it('all time and an incomplete custom range clear the limit', () => {
    expect(rangeFromPickerPreset('all', { start: null, end: null }, NOW)).toEqual(ALL_TIME);
    expect(rangeFromPickerPreset('custom', { start: null, end: null }, NOW)).toEqual(ALL_TIME);
  });

  it('keeps a custom range as is', () => {
    expect(rangeFromPickerPreset('custom', { start: '2026-09-01', end: '2026-09-15' }, NOW)).toEqual({
      preset: 'custom',
      start: '2026-09-01',
      end: '2026-09-15',
    });
  });
});
