import { describe, expect, it } from 'vitest';
import {
  ALPHABET,
  compareNames,
  firstLetter,
  groupByKeys,
  groupByLetter,
  groupByMonth,
  isGroupOpen,
  matchesQuery,
  monthKey,
  monthLabel,
  pageInfo,
  withAllGroups,
  withGroupOpen,
} from './longLists';

describe('firstLetter', () => {
  it('takes the first letter without accents and case', () => {
    expect(firstLetter('acme')).toBe('A');
    expect(firstLetter('Ärzte Cloud')).toBe('A');
    expect(firstLetter('  zephyr')).toBe('Z');
  });
  it('puts digits, signs and empty names under #', () => {
    expect(firstLetter('3D Vision')).toBe('#');
    expect(firstLetter('.NET')).toBe('#');
    expect(firstLetter('')).toBe('#');
    expect(ALPHABET[ALPHABET.length - 1]).toBe('#');
  });
});

describe('compareNames', () => {
  it('ignores case and sorts numbers naturally', () => {
    expect(['item 10', 'Item 2', 'apex'].sort(compareNames)).toEqual(['apex', 'Item 2', 'item 10']);
  });
});

describe('groupByLetter', () => {
  it('groups A to Z with # last and sorts inside a letter', () => {
    const groups = groupByLetter(['Orbit', '7 Seas', 'apex', 'Apache', 'Nova'], (s) => s);
    expect(groups).toEqual([
      ['A', ['Apache', 'apex']],
      ['N', ['Nova']],
      ['O', ['Orbit']],
      ['#', ['7 Seas']],
    ]);
  });
});

describe('groupByKeys', () => {
  const rows = [
    { n: 'Dana', acc: ['Bluefield Energy'] },
    { n: 'Alex', acc: ['acme Retail', 'Bluefield Energy'] },
    { n: 'Priya', acc: [] as string[] },
  ];
  it('lists an item under every key, groups A–Z, the empty group last', () => {
    const groups = groupByKeys(rows, (r) => r.acc, 'No account');
    expect(groups.map(([g, items]) => [g, items.map((r) => r.n)])).toEqual([
      ['acme Retail', ['Alex']],
      ['Bluefield Energy', ['Dana', 'Alex']],
      ['No account', ['Priya']],
    ]);
  });
  it('does not list an item twice under the same key', () => {
    const groups = groupByKeys([{ k: ['A', 'A'] }], (r) => r.k, 'none');
    expect(groups).toEqual([['A', [{ k: ['A', 'A'] }]]]);
  });
  it('leaves out the empty group when every item has a key', () => {
    expect(groupByKeys([{ k: ['x'] }], (r) => r.k, 'none').map(([g]) => g)).toEqual(['x']);
  });
});

describe('months', () => {
  it('builds the key and the label', () => {
    expect(monthKey(new Date(2026, 11, 18, 2, 0))).toBe('2026-12');
    expect(monthKey('not a date')).toBe('unknown');
    expect(monthLabel('2026-12')).toBe('December 2026');
    expect(monthLabel('unknown')).toBe('Unknown date');
  });
  it('groups newest month first and keeps the order inside', () => {
    const items = [
      { d: new Date(2026, 11, 18) },
      { d: new Date(2026, 11, 1) },
      { d: new Date(2026, 10, 30) },
      { d: new Date(2025, 11, 31) },
    ];
    const groups = groupByMonth(items, (i) => i.d);
    expect(groups.map(([k, list]) => [k, list.length])).toEqual([
      ['2026-12', 2],
      ['2026-11', 1],
      ['2025-12', 1],
    ]);
    expect(groups[0][1][0]).toBe(items[0]);
  });
});

describe('fold state', () => {
  it('opens the first groups by default and follows hand-made choices', () => {
    expect(isGroupOpen('A', 0, {}, { openFirst: 2 })).toBe(true);
    expect(isGroupOpen('C', 2, {}, { openFirst: 2 })).toBe(false);
    expect(isGroupOpen('A', 0, { A: false }, { openFirst: 2 })).toBe(false);
    expect(isGroupOpen('C', 2, { C: true }, { openFirst: 2 })).toBe(true);
  });
  it('opens every group while a search runs', () => {
    expect(isGroupOpen('A', 0, { A: false }, { openFirst: 0, forceOpen: true })).toBe(true);
  });
  it('changes one group or all of them', () => {
    expect(withGroupOpen({ A: true }, 'B', false)).toEqual({ A: true, B: false });
    expect(withAllGroups({ A: true, Z: true }, ['A', 'B'], false)).toEqual({ A: false, B: false, Z: true });
  });
});

describe('pageInfo', () => {
  it('counts what shows and what the next step adds', () => {
    expect(pageInfo(30, 12, 12)).toEqual({ visible: 12, rest: 18, next: 12 });
    expect(pageInfo(30, 24, 12)).toEqual({ visible: 24, rest: 6, next: 6 });
    expect(pageInfo(5, 12, 12)).toEqual({ visible: 5, rest: 0, next: 0 });
  });
});

describe('matchesQuery', () => {
  it('matches when every word is somewhere in the fields', () => {
    expect(matchesQuery('', ['x'])).toBe(true);
    expect(matchesQuery('dana blue', ['Dana Whitfield', 'Bluefield Energy'])).toBe(true);
    expect(matchesQuery('dana acme', ['Dana Whitfield', 'Bluefield Energy'])).toBe(false);
    expect(matchesQuery('CIO', [null, 'Chief Information Officer (CIO)'])).toBe(true);
  });
});
