// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { buildChips, fromActivityViewFilters, toActivityViewFilters, UNASSIGNED, type ActivityFilterState } from './activityViews';

const empty: ActivityFilterState = { accountIds: [], personIds: [], statuses: [], due: null, search: '', showArchived: false };
const pn = (id: number) => `P${id}`;
const an = (id: number) => `A${id}`;

describe('filter chips', () => {
  it('has none without filters', () => {
    expect(buildChips(empty, pn, an)).toEqual([]);
  });

  it('has one chip per value', () => {
    const chips = buildChips({ ...empty, personIds: [UNASSIGNED, 3], accountIds: [7], statuses: ['open'], due: 'overdue', search: ' x ', showArchived: true }, pn, an);
    expect(chips.map((c) => c.label)).toEqual([
      'Owner: Unassigned', 'Owner: P3', 'Account: A7', 'Status: Open', 'Due: Overdue', 'Search: x', 'Archived shown',
    ]);
    expect(new Set(chips.map((c) => c.key)).size).toBe(chips.length);
  });
});

describe('saved activity views', () => {
  it('round-trips and leaves empty filters out', () => {
    expect(toActivityViewFilters(empty)).toEqual({});
    const state: ActivityFilterState = { accountIds: [1], personIds: [2], statuses: ['open', 'completed'], due: 'week', search: 'plan', showArchived: true, orderBy: 'due_date', groupBy: 'account' };
    expect(fromActivityViewFilters(toActivityViewFilters(state))).toEqual(state);
  });

  it('ignores unknown or malformed keys and drops unknown owners and accounts', () => {
    const got = fromActivityViewFilters(
      { person_ids: [2, 99, UNASSIGNED], account_ids: [1, 5], statuses: ['open', 'bogus'], due: 'later', order_by: 'x', group_by: 7, search: 5 },
      { personIds: new Set([2]), accountIds: new Set([1]) },
    );
    expect(got.personIds).toEqual([2, UNASSIGNED]);
    expect(got.accountIds).toEqual([1]);
    expect(got.statuses).toEqual(['open']);
    expect(got.due).toBeNull();
    expect(got.orderBy).toBeUndefined();
    expect(got.groupBy).toBeUndefined();
    expect(got.search).toBe('');
  });

  it('reads old single person_id views', () => {
    expect(fromActivityViewFilters({ person_id: 4 }).personIds).toEqual([4]);
  });
});
