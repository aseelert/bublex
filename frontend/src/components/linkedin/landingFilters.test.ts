import { describe, expect, it } from 'vitest';
import { filterAccounts, teamPeople } from './linkedinLogic';

const stats = (contacts: number, lastOutreach: string | null = null) => ({ contacts, sent: 0, replied: 0, lastOutreach });
const items = [
  { name: 'A', personIds: [1, 2], stats: stats(3) },
  { name: 'B', personIds: [2], stats: stats(0) },
  { name: 'C', personIds: [], stats: stats(0, '2026-11-20') },
];

describe('LinkedIn landing filters', () => {
  it('filters by team member', () => {
    expect(filterAccounts(items, 1, 'all').map((i) => i.name)).toEqual(['A']);
    expect(filterAccounts(items, null, 'all')).toHaveLength(3);
  });

  it('keeps accounts with or without LinkedIn activity', () => {
    expect(filterAccounts(items, null, 'active').map((i) => i.name)).toEqual(['A', 'C']);
    expect(filterAccounts(items, null, 'empty').map((i) => i.name)).toEqual(['B']);
    expect(filterAccounts(items, 2, 'empty').map((i) => i.name)).toEqual(['B']);
  });

  it('lists every team member once, by name', () => {
    expect(teamPeople([{ assigned_persons: [{ id: 2, name: 'Zoe' }, { id: 1, name: 'Ann' }] }, { assigned_persons: [{ id: 2, name: 'Zoe' }] }, {}]))
      .toEqual([{ id: 1, name: 'Ann' }, { id: 2, name: 'Zoe' }]);
  });
});
