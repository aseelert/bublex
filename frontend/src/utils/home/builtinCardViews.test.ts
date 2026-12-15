import { describe, expect, it } from 'vitest';
import type { ActionItem } from '../../types';
import type { Opportunity } from '../../services/api/opportunities.api';
import { checkedShare, onTimeShare, openOpportunities, parseTarget, shownCount, stageParts, statusCounts, topByAmount, topN } from './builtinCardViews';

const opp = (o: Partial<Opportunity>): Opportunity => ({ id: 1, title: 't', link: '', account_id: 1, account_name: 'A', note_ids: [], notes_count: 0, is_salesforce: false, archived: false, ...o });
const act = (a: Partial<ActionItem>) => ({ id: 1, account_id: 1, title: 'x', status: 'open', ...a }) as ActionItem;
const NOW = new Date('2026-12-15T10:00:00');

describe('shownCount', () => {
  it('reads numbers, all and bad values', () => {
    expect(shownCount('5', 3)).toBe(5);
    expect(shownCount('all', 3)).toBe(Infinity);
    expect(shownCount('x', 3)).toBe(3);
    expect(shownCount(undefined, 3)).toBe(3);
    expect(shownCount('0', 3)).toBe(3);
  });
});

describe('parseTarget', () => {
  it('reads plain amounts', () => {
    expect(parseTarget('250000')).toBe(250000);
    expect(parseTarget('250 000')).toBe(250000);
    expect(parseTarget('1,5')).toBe(1.5);
    expect(parseTarget('')).toBe(0);
    expect(parseTarget('abc')).toBe(0);
    expect(parseTarget(-4)).toBe(0);
  });
});

describe('pipeline helpers', () => {
  const list = [
    opp({ id: 1, stage: 'qualify', amount: 100, last_checked: '2026-12-10' }),
    opp({ id: 2, stage: 'qualify', amount: 300, last_checked: '2026-10-01' }),
    opp({ id: 3, stage: 'closing', amount: 50 }),
    opp({ id: 4, stage: 'closed', outcome: 'won', amount: 999 }),
    opp({ id: 5, stage: 'engage', amount: 999, archived: true }),
  ];
  it('keeps only open ones', () => expect(openOpportunities(list).map((o) => o.id)).toEqual([1, 2, 3]));
  it('sums per stage in pipeline order', () => {
    expect(stageParts(openOpportunities(list))).toEqual([{ id: 'qualify', value: 400, count: 2 }, { id: 'closing', value: 50, count: 1 }]);
    expect(stageParts([], true)).toHaveLength(6);
  });
  it('takes the biggest N', () => {
    expect(topByAmount(openOpportunities(list), 2).map((o) => o.id)).toEqual([2, 1]);
    expect(topByAmount(openOpportunities(list), Infinity)).toHaveLength(3);
  });
  it('counts the checked ones', () => expect(checkedShare(openOpportunities(list), 14, NOW)).toEqual({ checked: 1, total: 3 }));
});

describe('activity helpers', () => {
  const items = [
    act({ id: 1, due_date: '2026-12-01' }), act({ id: 2, due_date: '2026-12-30' }), act({ id: 3, status: 'in_progress', due_date: '2026-12-10' }),
    act({ id: 4, status: 'completed', due_date: '2026-11-01' }), act({ id: 5, is_archived: true }),
  ];
  it('shares on time', () => {
    const s = onTimeShare(items, NOW);
    expect(s).toMatchObject({ open: 3, late: 2 });
    expect(s.onTime).toBeCloseTo(1 / 3);
    expect(onTimeShare([], NOW).onTime).toBe(1);
  });
  it('counts per status', () => expect(statusCounts(items, NOW)).toEqual({ open: 2, in_progress: 1, completed: 1, late: 2 }));
});

describe('topN', () => {
  it('sorts by size and cuts', () => expect(topN([1, 5, 3, 5], (n) => n, 3)).toEqual([5, 5, 3]));
});
