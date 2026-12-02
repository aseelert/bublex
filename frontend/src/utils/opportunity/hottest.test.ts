import { describe, expect, it } from 'vitest';
import { hottestOpportunities } from './hottest';

const o = (id: number, stage: string | null, amount: number | null, extra: Record<string, unknown> = {}) =>
  ({ id, stage, amount, ...extra }) as { id: number; stage: never; amount: number | null };

describe('hottestOpportunities', () => {
  it('orders by stage, then amount, and keeps three', () => {
    const rows = [o(1, 'qualify', 900), o(2, 'negotiate', 100), o(3, 'negotiate', 500), o(4, 'closing', 10), o(5, 'engage', 5000)];
    expect(hottestOpportunities(rows).map((r) => r.id)).toEqual([4, 3, 2]);
  });

  it('leaves out won, lost, archived and stage-less ones', () => {
    const rows = [o(1, 'closing', 1, { outcome: 'won' }), o(2, 'closing', 1, { archived: true }), o(3, null, 99), o(4, 'design', null)];
    expect(hottestOpportunities(rows).map((r) => r.id)).toEqual([4]);
  });
});
