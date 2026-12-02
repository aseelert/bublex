// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { arrangeAccounts, orderDate, parseAccountSort, sortAccounts } from './accountSort';
import type { Account } from '../../types';

const acc = (id: number, last?: string | null, created = '2026-01-01 00:00:00', name = `A${id}`) =>
  ({ id, name, last_note_activity: last, created_at: created }) as unknown as Account;

describe('sortAccounts', () => {
  const list = [acc(1, '2026-01-01 10:00:00', '2026-02-01 00:00:00'), acc(2, '2026-03-01T10:00:00Z', '2026-01-05 00:00:00'), acc(3, null, '2026-03-01 00:00:00'), acc(4, '2026-02-01 10:00:00.123', '2026-01-20 00:00:00')];

  it('newest activity first, no-activity sinks', () => {
    expect(sortAccounts(list, 'activity-desc').map((a) => a.id)).toEqual([2, 4, 1, 3]);
  });
  it('oldest activity first, no-activity still sinks', () => {
    expect(sortAccounts(list, 'activity-asc').map((a) => a.id)).toEqual([1, 4, 2, 3]);
  });
  it('sorts by created date both ways', () => {
    expect(sortAccounts(list, 'created-desc').map((a) => a.id)).toEqual([3, 1, 4, 2]);
    expect(sortAccounts(list, 'created-asc').map((a) => a.id)).toEqual([2, 4, 1, 3]);
  });
  it('sorts A-Z ignoring case and umlauts order', () => {
    const l = [acc(1, null, undefined, 'zeta'), acc(2, null, undefined, 'Alpha'), acc(3, null, undefined, 'Ärger')];
    expect(sortAccounts(l, 'az').map((a) => a.id)).toEqual([2, 3, 1]);
  });
  it('does not mutate the input', () => {
    const copy = [...list];
    sortAccounts(list, 'activity-desc');
    expect(list).toEqual(copy);
  });
});

describe('arrangeAccounts', () => {
  const groups = {
    Defense: [acc(1, '2026-01-01 10:00:00'), acc(2, '2026-02-01 10:00:00')],
    Mid: [acc(3, '2026-05-01 10:00:00')],
    Empty: [acc(4, null)],
    Personal: [acc(6, '2026-09-01 10:00:00')],
  };

  it('clusters + A-Z keeps cluster order', () => {
    expect(arrangeAccounts(groups, { group: 'clusters', order: 'az' }).map(([n]) => n)).toEqual(['Defense', 'Mid', 'Empty', 'Personal']);
  });
  it('clusters + newest ranks clusters by their newest account', () => {
    const r = arrangeAccounts(groups, { group: 'clusters', order: 'activity-desc' });
    expect(r.map(([n]) => n)).toEqual(['Personal', 'Mid', 'Defense', 'Empty']);
    expect(r[2][1].map((a) => a.id)).toEqual([2, 1]);
  });
  it('clusters + oldest ranks clusters by their oldest account', () => {
    expect(arrangeAccounts(groups, { group: 'clusters', order: 'activity-asc' }).map(([n]) => n)).toEqual(['Defense', 'Mid', 'Personal', 'Empty']);
  });
  it('flat list puts the real newest account on top and keeps separate groups last', () => {
    const r = arrangeAccounts(groups, { group: 'none', order: 'activity-desc' }, 'All accounts', ['Personal']);
    expect(r.map(([n]) => n)).toEqual(['All accounts', 'Personal']);
    expect(r[0][1].map((a) => a.id)).toEqual([3, 2, 1, 4]);
  });
  it('flat list without separate groups is one group', () => {
    expect(arrangeAccounts(groups, { group: 'none', order: 'created-asc' }).length).toBe(1);
  });
});

describe('orderDate / parseAccountSort', () => {
  it('shows updated for activity orders and created for created orders', () => {
    const a = acc(1, '2026-01-01 10:00:00', '2025-11-26 00:00:00');
    expect(orderDate(a, 'activity-desc')?.kind).toBe('updated');
    expect(orderDate(a, 'az')?.kind).toBe('updated');
    expect(orderDate(a, 'created-asc')).toEqual({ kind: 'created', value: '2025-11-26 00:00:00' });
    expect(orderDate(acc(2, null), 'activity-desc')).toBeNull();
  });
  it('reads old and new stored values, falls back on garbage', () => {
    expect(parseAccountSort('recent')).toEqual({ group: 'clusters', order: 'activity-desc' });
    expect(parseAccountSort('oldest')).toEqual({ group: 'clusters', order: 'activity-asc' });
    expect(parseAccountSort('default')).toEqual({ group: 'clusters', order: 'az' });
    expect(parseAccountSort('{"group":"none","order":"created-desc"}')).toEqual({ group: 'none', order: 'created-desc' });
    expect(parseAccountSort('{bad')).toEqual({ group: 'clusters', order: 'az' });
    expect(parseAccountSort(null)).toEqual({ group: 'clusters', order: 'az' });
  });
});
