import { describe, expect, it } from 'vitest';
import type { LedgerEntry } from '../../services/api';
import { countBy, EMPTY_FILTERS, filterEntries, groupEntries, initials, overviewTiles, rangeStart, shortDate, typeLabel, typeTone, weekLabel, weekStart } from './presalesTimeline';

const e = (id: string, date: string, account: string, type: string, title: string, outcome = 'held'): LedgerEntry =>
  ({ id, date, account, type, outcome, role: 'lead', title });

// 2026-11-26 is a Thursday
const TODAY = '2026-11-26';
const entries = [
  e('1', '2026-11-24', 'Acme Retail', 'discovery', 'Discovery call'),
  e('2', '2026-11-20', 'Bluefield Energy', 'poc', 'Technical validation', 'next_step'),
  e('3', '2026-11-12', 'Acme Retail', 'demo', 'Platform demo'),
  e('4', '2026-09-30', 'Evergreen Bank', 'workshop', 'Proposal review'),
];

describe('week and range', () => {
  it('finds Monday of a week', () => {
    expect(weekStart('2026-11-26')).toBe('2026-11-23');
    expect(weekStart('2026-11-23')).toBe('2026-11-23');
    expect(weekStart('2026-11-29')).toBe('2026-11-23');
    expect(weekStart('')).toBe('');
  });
  it('names weeks', () => {
    expect(weekLabel('2026-11-23', TODAY)).toBe('This week');
    expect(weekLabel('2026-11-16', TODAY)).toBe('Last week');
    expect(weekLabel('2026-11-09', TODAY)).toBe('9 Nov – 15 Nov');
  });
  it('computes the range start', () => {
    expect(rangeStart('all', TODAY)).toBeNull();
    expect(rangeStart('week', TODAY)).toBe('2026-11-23');
    expect(rangeStart('30', TODAY)).toBe('2026-10-28');
  });
  it('formats short dates', () => {
    expect(shortDate('2026-11-24')).toBe('24 Nov');
    expect(shortDate('soon')).toBe('soon');
  });
});

describe('filterEntries', () => {
  it('returns everything for empty filters', () => {
    expect(filterEntries(entries, EMPTY_FILTERS, TODAY)).toHaveLength(4);
  });
  it('filters by range', () => {
    expect(filterEntries(entries, { ...EMPTY_FILTERS, range: 'week' }, TODAY).map((x) => x.id)).toEqual(['1']);
    expect(filterEntries(entries, { ...EMPTY_FILTERS, range: '30' }, TODAY).map((x) => x.id)).toEqual(['1', '2', '3']);
  });
  it('filters by account, types and text together', () => {
    expect(filterEntries(entries, { ...EMPTY_FILTERS, account: 'Acme Retail' }, TODAY)).toHaveLength(2);
    expect(filterEntries(entries, { ...EMPTY_FILTERS, types: ['poc', 'demo'] }, TODAY).map((x) => x.id)).toEqual(['2', '3']);
    expect(filterEntries(entries, { ...EMPTY_FILTERS, q: ' VALIDATION ' }, TODAY).map((x) => x.id)).toEqual(['2']);
    expect(filterEntries(entries, { ...EMPTY_FILTERS, account: 'Acme Retail', types: ['poc'] }, TODAY)).toEqual([]);
  });
});

describe('groupEntries', () => {
  it('groups by week, newest first', () => {
    const g = groupEntries(entries, 'week', TODAY);
    expect(g.map((x) => x.label)).toEqual(['This week', 'Last week', '9 Nov – 15 Nov', '28 Sep – 4 Oct']);
    expect(g[1].entries[0].id).toBe('2');
  });
  it('groups by account, busiest first', () => {
    const g = groupEntries(entries, 'account', TODAY);
    expect(g[0].label).toBe('Acme Retail');
    expect(g[0].entries.map((x) => x.id)).toEqual(['1', '3']);
    expect(g.map((x) => x.label)).toEqual(['Acme Retail', 'Bluefield Energy', 'Evergreen Bank']);
  });
  it('handles no entries and a missing account', () => {
    expect(groupEntries([], 'week', TODAY)).toEqual([]);
    expect(groupEntries([e('9', '2026-11-24', '', 'demo', 'x')], 'account', TODAY)[0].label).toBe('No account');
  });
});

describe('tiles and chips', () => {
  it('counts the tiles', () => {
    expect(overviewTiles(entries, { A: 3, B: 1 }, { open: 2, next_step: 1, held: 9 }, 4, TODAY)).toEqual({ thisWeek: 1, accounts: 2, openNext: 3, notLogged: 4 });
  });
  it('counts values, most frequent first', () => {
    expect(countBy(entries, (x) => x.account)[0]).toEqual({ value: 'Acme Retail', count: 2 });
  });
  it('gives stable tones, initials and labels', () => {
    expect(typeTone('poc')).toBe('peach');
    expect(typeTone('something new')).toBe(typeTone('something new'));
    expect(initials('Acme Retail')).toBe('AR');
    expect(initials('Bluefield')).toBe('B');
    expect(initials('  ')).toBe('?');
    expect(typeLabel('poc')).toBe('PoC');
    expect(typeLabel('next_step')).toBe('Next step');
  });
});
