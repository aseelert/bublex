import { describe, expect, it } from 'vitest';
import { achievementCount, freshAutoMatches, germanDay, sortGoals, yearOptions } from './goals';
import type { Goal, GoalAchievement } from '../../services/api/goals.api';

const g = (id: number, status: Goal['status'], position = 0) => ({ id, status, position } as Goal);
const a = (id: number, source: GoalAchievement['source'], state: GoalAchievement['state']) => ({ id, source, state } as GoalAchievement);

describe('goals utils', () => {
  it('sorts in progress, overachieved, achieved, not achieved, dropped, by position', () => {
    expect(sortGoals([g(1, 'dropped'), g(2, 'active', 2), g(3, 'achieved'), g(4, 'active', 1), g(5, 'overachieved'), g(6, 'not_achieved')]).map((x) => x.id)).toEqual([4, 2, 5, 3, 6, 1]);
  });
  it('writes counts and German dates', () => {
    expect(achievementCount(0)).toBe('No achievements yet');
    expect(achievementCount(1)).toBe('1 achievement');
    expect(germanDay('2026-03-02')).toBe('02.03.2026');
    expect(germanDay(null)).toBe('');
  });
  it('offers this and next year besides the years with goals', () => {
    expect(yearOptions([2024], new Date('2026-06-01'))).toEqual([2027, 2026, 2024]);
  });
  it('reports only new automatic matches', () => {
    expect(freshAutoMatches([a(1, 'auto', 'confirmed'), a(2, 'auto', 'suggested'), a(3, 'manual', 'confirmed'), a(4, 'auto', 'confirmed')], new Set([4])).map((x) => x.id)).toEqual([1]);
  });
});

import { linkParts } from './goals';
describe('linkParts', () => {
  it('finds links and keeps the rest as text', () => {
    expect(linkParts('See https://example.com/a?b=1. And more')).toEqual([
      { text: 'See ' }, { text: 'https://example.com/a?b=1', href: 'https://example.com/a?b=1' }, { text: '. And more' },
    ]);
    expect(linkParts('no link')).toEqual([{ text: 'no link' }]);
  });
});

import { achievementCopyText, goalCopyText } from './goals';
describe('copy texts', () => {
  it('copies title and details, a goal oldest first with dates', () => {
    expect(achievementCopyText({ title: 'Talk', description: 'Hamburg' })).toBe('Talk\nHamburg');
    expect(achievementCopyText({ title: 'Talk', description: null })).toBe('Talk');
    expect(goalCopyText([{ title: 'B', achieved_on: '2026-12-10' }, { title: 'A', description: 'x', achieved_on: null }])).toBe('A\nx\n\n10.12.2026 B');
  });
});

import { groupGoals, statusCounts } from './goals';
describe('groupGoals', () => {
  const c = (id: number, category: string | null, status: Goal['status'] = 'active') => ({ id, category, status, position: 0, is_archived: false } as unknown as Goal);
  it('orders the company groups first, others A-Z, ungrouped last', () => {
    const out = groupGoals([c(1, null), c(2, 'Behaviors'), c(3, 'Zeta'), c(4, 'Business Outcomes'), c(5, 'Alpha'), c(6, 'Skills')]);
    expect(out.map((x) => x.name)).toEqual(['Business Outcomes', 'Skills', 'Behaviors', 'Alpha', 'Zeta', 'Other goals']);
  });
  it('counts statuses without archived goals', () => {
    expect(statusCounts([c(1, null), c(2, null, 'achieved'), { ...c(3, null), is_archived: true } as Goal])).toEqual({ active: 1, achieved: 1 });
  });
});
