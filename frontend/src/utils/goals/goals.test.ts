import { describe, expect, it } from 'vitest';
import { achievementCount, copilotPrompt, freshAutoMatches, germanDay, sortGoals, yearOptions } from './goals';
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
  const c = (id: number, group_id: number | null, status: Goal['status'] = 'active') => ({ id, group_id, status, position: 0, is_archived: false } as unknown as Goal);
  it('keeps the group order, shows empty groups, puts goals without a group last', () => {
    const groups = [{ id: 7, name: 'Skills', position: 1 }, { id: 3, name: 'Business Outcomes', position: 0 }, { id: 9, name: 'Behaviors', position: 2 }];
    const out = groupGoals([c(1, null), c(2, 9), c(4, 3), c(6, 7)], groups);
    expect(out.map((x) => [x.name, x.goals.length])).toEqual([['Business Outcomes', 1], ['Skills', 1], ['Behaviors', 1], ['Other goals', 1]]);
    expect(groupGoals([], groups).map((x) => x.goals.length)).toEqual([0, 0, 0]);
  });
  it('counts statuses without archived goals', () => {
    expect(statusCounts([c(1, null), c(2, null, 'achieved'), { ...c(3, null), is_archived: true } as Goal])).toEqual({ active: 1, achieved: 1 });
  });
});

import { achievementLength, lengthTone } from './goals';
describe('length limit', () => {
  it('counts title, line break and text like the copy button', () => {
    expect(achievementLength({ title: 'abc', description: 'de' })).toBe(6);
    expect(achievementLength({ title: 'abc', description: null })).toBe(3);
    expect([lengthTone(899), lengthTone(900), lengthTone(1000), lengthTone(1001)]).toEqual(['ok', 'near', 'near', 'over']);
  });
});

describe('copilotPrompt', () => {
  it('writes a German prompt for German goals and names the goal for the way back', () => {
    const p = copilotPrompt({ id: 4, title: 'Aufbau des Netzwerks', goal_text: 'Du bindest Kunden und Partner ein.', group: 'Skills', year: 2026 });
    expect(p).toContain('Bublex-Ziel 4 (Skills): Aufbau des Netzwerks');
    expect(p).toContain('01.01.2026');
    expect(p).toContain('höchstens 900 Zeichen');
    expect(p).toContain('Bezug: ein Satz');
    expect(p).toContain('Was das Ziel verlangt: Du bindest Kunden und Partner ein.');
  });
  it('falls back to English', () => {
    const p = copilotPrompt({ id: 7, title: 'Win two reference customers', goal_text: null, year: 2027 });
    expect(p.startsWith('Search my e-mails')).toBe(true);
    expect(p).toContain('Bublex goal 7: Win two reference customers');
    expect(p).not.toContain('What the goal asks for');
  });
});
