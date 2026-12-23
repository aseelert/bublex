import { describe, expect, it } from 'vitest';
import {
  buildArchiveQuery, chunkIds, dateLine, defaultTab, EMPTY_FILTERS, groupByMonth, hasFilters, monthKey, monthLabel,
  periodRange, rowCountLabel, yearsOf,
} from './archiveView';

describe('archive view helpers', () => {
  it('picks the first tab with rows, notes when all are empty', () => {
    expect(defaultTab({ notes: 0, activities: 4, accounts: 2 })).toBe('activities');
    expect(defaultTab({ notes: 0, activities: 0, accounts: 0, people: 0, contacts: 0, clusters: 1 })).toBe('clusters');
    expect(defaultTab(null)).toBe('notes');
  });

  it('groups consecutive rows by local month and labels them', () => {
    const rows = [
      { id: 1, date: new Date(2026, 10, 30, 12).toISOString() },
      { id: 2, date: new Date(2026, 10, 1, 9).toISOString() },
      { id: 3, date: new Date(2026, 9, 31, 23).toISOString() },
      { id: 4, date: null },
    ];
    const groups = groupByMonth(rows, (r) => r.date);
    expect(groups.map(([k, items]) => [k, items.map((r) => r.id)])).toEqual([['2026-11', [1, 2]], ['2026-10', [3]], ['unknown', [4]]]);
    expect(monthLabel('2026-11')).toBe('November 2026');
    expect(monthLabel('unknown')).toBe('Date unknown');
    expect(monthKey('not a date')).toBe('unknown');
  });

  it('says honestly which date a row shows', () => {
    const iso = new Date(2026, 10, 3, 10).toISOString();
    expect(dateLine({ date: iso, date_kind: 'archived' })).toBe('Archived 03.11.2026');
    expect(dateLine({ date: iso, date_kind: 'changed' })).toBe('Last changed 03.11.2026');
    expect(dateLine({ date: iso, date_kind: 'deleted' })).toBe('Deleted 03.11.2026');
    expect(dateLine({ date: null, date_kind: 'changed' })).toBe('Last change unknown');
  });

  it('turns a month or a year into an inclusive day range', () => {
    expect(periodRange('2026-02')).toEqual({ from: '2026-02-01', to: '2026-02-28' });
    expect(periodRange('2024-02')).toEqual({ from: '2024-02-01', to: '2024-02-29' });
    expect(periodRange('2026')).toEqual({ from: '2026-01-01', to: '2026-12-31' });
    expect(periodRange('')).toEqual({});
  });

  it('groups the month facet by year, newest first', () => {
    const years = yearsOf([{ month: '2025-03', count: 1 }, { month: '2026-11', count: 3 }, { month: '2026-12', count: 2 }, { month: 'unknown', count: 5 }]);
    expect(years.map((y) => [y.year, y.count, y.months.map((m) => m.month)])).toEqual([
      ['2026', 5, ['2026-12', '2026-11']],
      ['2025', 1, ['2025-03']],
    ]);
  });

  it('builds the request and leaves out filters that do not apply', () => {
    const f = { ...EMPTY_FILTERS, q: '  budget ', accountId: 7, period: '2026-11', source: 'auto' as const, sensitive: 'hide' as const };
    expect(buildArchiveQuery('notes', f, 0, 50, 60)).toEqual({
      kind: 'notes', q: 'budget', account_id: 7, from: '2026-11-01', to: '2026-11-30', source: undefined, sensitive: 'hide',
      include_private: undefined, sort: undefined, offset: undefined, limit: 50, tz_offset: 60,
    });
    const acts = buildArchiveQuery('activities', { ...f, sort: 'name', includePrivate: true }, 100, 50, 0);
    expect(acts.source).toBe('auto');
    expect(acts.sensitive).toBeUndefined();
    expect(acts.sort).toBe('name');
    expect(acts.include_private).toBe(true);
    expect(acts.offset).toBe(100);
    expect(acts.tz_offset).toBeUndefined();
    expect(hasFilters(EMPTY_FILTERS)).toBe(false);
    expect(hasFilters({ ...EMPTY_FILTERS, includePrivate: true, sort: 'oldest' })).toBe(false);
    expect(hasFilters({ ...EMPTY_FILTERS, period: '2026' })).toBe(true);
  });

  it('splits ids into calls of at most 200', () => {
    const ids = Array.from({ length: 450 }, (_, i) => i + 1);
    expect(chunkIds(ids).map((c) => c.length)).toEqual([200, 200, 50]);
    expect(chunkIds([])).toEqual([]);
    expect(rowCountLabel('notes', 1)).toBe('1 note');
    expect(rowCountLabel('deleted', 2)).toBe('2 notes');
    expect(rowCountLabel('activities', 3)).toBe('3 activities');
  });
});
