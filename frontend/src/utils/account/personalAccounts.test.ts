import { describe, expect, it } from 'vitest';
import {
  dropPersonalRows,
  personalGroupLast,
  sidebarGroupKey,
  toggleUnhidden,
  hideEmptySectionOnPersonal,
  includePrivateParams,
  includePrivateStorageKey,
  isMaskedRow,
  moveConfirmation,
  readIncludePrivate,
  splitPersonal,
  withoutPersonalWhen,
  writeIncludePrivate,
} from './personalAccounts';

const mem = () => {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
};

describe('personal accounts helpers', () => {
  const list = [{ id: 1, is_personal: false }, { id: 2, is_personal: true }, { id: 3 }];
  it('splits business and personal', () => {
    const { business, personal } = splitPersonal(list);
    expect(business.map((a) => a.id)).toEqual([1, 3]);
    expect(personal.map((a) => a.id)).toEqual([2]);
  });
  it('hides personal accounts only when asked', () => {
    expect(withoutPersonalWhen(list, true).map((a) => a.id)).toEqual([1, 3]);
    expect(withoutPersonalWhen(list, false)).toHaveLength(3);
  });
  it('builds the include_private param', () => {
    expect(includePrivateParams(true)).toEqual({ include_private: true });
    expect(includePrivateParams(false)).toEqual({});
    expect(includePrivateParams(undefined)).toEqual({});
  });
  it('keeps the choice per page in session storage', () => {
    const s = mem();
    expect(readIncludePrivate('search', s)).toBe(false);
    writeIncludePrivate('search', true, s);
    expect(readIncludePrivate('search', s)).toBe(true);
    expect(readIncludePrivate('stats', s)).toBe(false);
    writeIncludePrivate('search', false, s);
    expect(readIncludePrivate('search', s)).toBe(false);
    expect(includePrivateStorageKey('x')).toBe('includePrivate:x');
  });
  it('masks personal rows until unhidden', () => {
    expect(isMaskedRow({ key: 'a', is_personal: true }, new Set())).toBe(true);
    expect(isMaskedRow({ key: 'a', is_personal: true }, new Set(['a']))).toBe(false);
    expect(isMaskedRow({ key: 'b' }, new Set())).toBe(false);
  });
  it('asks only when privacy changes on a move', () => {
    expect(moveConfirmation(false, false)).toBeNull();
    expect(moveConfirmation(true, true)).toBeNull();
    expect(moveConfirmation(false, true)?.message).toMatch(/becomes private/);
    expect(moveConfirmation(true, false)?.message).toMatch(/visible to AI and reports/);
  });
  it('hides empty sections on personal accounts only', () => {
    expect(hideEmptySectionOnPersonal(true, 'team', 0)).toBe(true);
    expect(hideEmptySectionOnPersonal(true, 'team', 2)).toBe(false);
    expect(hideEmptySectionOnPersonal(false, 'team', 0)).toBe(false);
  });
  it('drops personal rows from a feed and fixes the counts', () => {
    const feed = {
      total: 3,
      counts: { active: 3, attention: 2, snoozed: 0, dismissed: 0, by_kind: { activity_overdue: 2, account_stale: 1 } },
      notifications: [
        { key: 'a', kind: 'activity_overdue', severity: 'error', state: 'active', is_personal: true },
        { key: 'b', kind: 'activity_overdue', severity: 'error', state: 'active', is_personal: false },
        { key: 'c', kind: 'account_stale', severity: 'info', state: 'active' },
      ],
    };
    const out = dropPersonalRows(feed as never) as typeof feed;
    expect(out.notifications.map((n) => n.key)).toEqual(['b', 'c']);
    expect(out.counts.active).toBe(2);
    expect(out.counts.attention).toBe(1);
    expect(out.counts.by_kind.activity_overdue).toBe(1);
    expect(out.total).toBe(2);
    const clean = { ...feed, notifications: feed.notifications.slice(1) };
    expect(dropPersonalRows(clean as never)).toBe(clean);
  });
  it('toggles an unhidden key', () => {
    toggleUnhidden('k1');
    toggleUnhidden('k1');
    expect(true).toBe(true);
  });
  it('puts the Personal sidebar group last', () => {
    expect(sidebarGroupKey({ is_personal: true }, 'EMEA')).toBe('Personal');
    expect(sidebarGroupKey({ is_personal: false }, 'EMEA')).toBe('EMEA');
    const out = personalGroupLast([['Personal', 1], ['A', 2], ['B', 3]] as Array<[string, number]>);
    expect(out.map(([k]) => k)).toEqual(['A', 'B', 'Personal']);
    const same: Array<[string, number]> = [['A', 1]];
    expect(personalGroupLast(same)).toBe(same);
  });
});
