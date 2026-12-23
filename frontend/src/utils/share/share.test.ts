import { describe, expect, it } from 'vitest';
import type { ShareRecord } from '../../types';
import { NO_OPTIONS, actionText, actionValue, countsText, exportSelection, linksOf, searchRecords, withDecision, withLink } from './share';

const record = (over: Partial<ShareRecord> = {}): ShareRecord => ({
  ref: 'p1', kind: 'people', name: 'Alex Morgan', detail: 'Architect', action: 'use', proposed_action: 'use', target: { id: 7, name: 'Alex Morgan' },
  new_name: null, fills: [], candidates: [], links: [{ ref: 'a1', name: 'Acme Retail' }, { id: 4, name: 'Harbor Insurance' }], ...over,
});

describe('share export', () => {
  const listed = { groups: [{ id: 1 }], accounts: [{ id: 1 }, { id: 2 }], people: [{ id: 5 }], customers: [] };

  it('asks for all, for ids, or leaves a kind out', () => {
    const picked = { groups: new Set([1]), accounts: new Set([2]), people: new Set<number>(), customers: new Set<number>() };
    expect(exportSelection(picked, listed)).toEqual({ groups: 'all', accounts: [2] });
  });

  it('forgets a ticked record that is no longer listed', () => {
    const picked = { groups: new Set<number>(), accounts: new Set([99]), people: new Set<number>(), customers: new Set<number>() };
    expect(exportSelection(picked, listed)).toEqual({});
  });

  it('writes the counts as a sentence', () => {
    expect(countsText({ groups: 2, accounts: 5, people: 1, customers: 0 })).toBe('2 groups, 5 accounts and 1 person');
    expect(countsText({ groups: 0, accounts: 1, people: 0, customers: 0 })).toBe('1 account');
    expect(countsText({ groups: 0, accounts: 0, people: 0, customers: 0 })).toBe('');
  });
});

describe('share import', () => {
  it('shows the proposal until the user decides', () => {
    expect(actionValue(record(), NO_OPTIONS)).toBe('use:7');
    expect(actionValue(record({ action: 'create', target: null }), NO_OPTIONS)).toBe('create');
    const decided = withDecision(NO_OPTIONS, 'p1', 'use:12');
    expect(decided.decisions).toEqual({ p1: { action: 'use', id: 12 } });
    expect(actionValue(record(), decided)).toBe('use:12');
    expect(withDecision(decided, 'p1', 'skip').decisions).toEqual({ p1: { action: 'skip' } });
    expect(NO_OPTIONS.decisions).toEqual({});
  });

  it('adds and removes links, starting from those of the file', () => {
    expect(linksOf(record(), NO_OPTIONS)).toEqual(['a1', 4]);
    const more = withLink(NO_OPTIONS, [record(), record({ ref: 'p2', links: [] })], 9, true);
    expect(more.links).toEqual({ p1: ['a1', 4, 9], p2: [9] });
    expect(withLink(more, [record()], 'a1', false).links.p1).toEqual([4, 9]);
    expect(withLink(more, [record()], 9, true).links.p1).toEqual(['a1', 4, 9]);
    expect(withLink(withLink(NO_OPTIONS, [record()], 'a1', false), [record()], 4, false).links.p1).toEqual([]);
  });

  it('searches name and detail, and sums up the actions', () => {
    expect(searchRecords([record(), record({ name: 'Priya Nair', detail: null })], 'arch alex')).toHaveLength(1);
    const none = { use: 0, create: 0, skip: 0 };
    const summary = { groups: { ...none, create: 1 }, accounts: { ...none, use: 2 }, people: { use: 1, create: 3, skip: 1 }, customers: none };
    expect(actionText(summary)).toBe('4 new, 3 already here, 1 skipped');
    expect(actionText(summary, ['groups'])).toBe('1 new, 0 already here');
  });
});
