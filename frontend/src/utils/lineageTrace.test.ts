import { describe, expect, it } from 'vitest';
import type { FlowEdge } from './lineage';
import { toDayNumber } from './lineage';
import { blockersOf, buildDeadlineAxis, overdueDays, traceLineage, traceUpstream } from './lineageTrace';

const edge = (id: number, from: number, to: number, link_type = 'follows'): FlowEdge => ({
  id, source: from, target: to, link_type, from, to, soft: false, backward: false,
});

// 75 -> 91 -> 109 -> 113 (blocks), 91 -> 87, 109 -> 18
const edges = [edge(1, 75, 91), edge(2, 91, 109), edge(3, 109, 113, 'blocks'), edge(4, 91, 87), edge(5, 109, 18, 'references')];

describe('traceLineage', () => {
  it('walks upstream and downstream from the selected note', () => {
    const t = traceLineage(109, edges);
    expect([...t.upstream].sort()).toEqual([109, 75, 91].sort());
    expect([...t.downstream].sort()).toEqual([109, 113, 18].sort());
    expect(t.lit.has(87)).toBe(false);
    expect([...t.edgeIds].sort()).toEqual([1, 2, 3, 5]);
  });
  it('a note with no links lights only itself', () => {
    const t = traceLineage(999, edges);
    expect([...t.lit]).toEqual([999]);
    expect(t.edgeIds.size).toBe(0);
  });
  it('survives cycles', () => {
    const t = traceLineage(1, [edge(1, 1, 2), edge(2, 2, 1)]);
    expect(t.lit.size).toBe(2);
  });
});

describe('blockersOf', () => {
  it('returns the blocker of a blocked note', () => {
    expect(blockersOf(113, edges)).toEqual([109]);
    expect(blockersOf(109, edges)).toEqual([]);
  });
});

describe('buildDeadlineAxis', () => {
  it('covers due dates and today with padding and maps days to x', () => {
    const axis = buildDeadlineAxis([100, 120], 130, 0, 1000);
    expect(axis.startDay).toBe(99);
    expect(axis.endDay).toBeGreaterThanOrEqual(132);
    expect(axis.xOf(99)).toBe(0);
    expect(axis.xOf(130)).toBe(axis.todayX);
    expect(axis.xOf(120)).toBeLessThan(axis.todayX);
  });
  it('gives a single day a usable width', () => {
    const axis = buildDeadlineAxis([], 500, 0, 700);
    expect(axis.endDay - axis.startDay).toBeGreaterThanOrEqual(7);
  });
});

describe('overdueDays', () => {
  it('counts days past due for open activities only', () => {
    const today = toDayNumber('2026-11-10') as number;
    expect(overdueDays('2026-10-16', 'open', today)).toBe(25);
    expect(overdueDays('2026-10-16', 'completed', today)).toBe(0);
    expect(overdueDays(null, 'open', today)).toBe(0);
    expect(overdueDays('2099-01-01', 'open', today)).toBe(0);
  });
});

describe('traceUpstream', () => {
  it('goes from the linked notes back to the source and never downstream', () => {
    const t = traceUpstream([109], edges);
    expect([...t.lit].sort()).toEqual([109, 75, 91].sort());
    expect([...t.edgeIds].sort()).toEqual([1, 2]);
  });
  it('merges the sources of several linked notes', () => {
    const t = traceUpstream([87, 18], edges);
    expect([...t.lit].sort()).toEqual([87, 18, 91, 75, 109].sort());
  });
});

describe('deadline grid', () => {
  it('puts grid lines on Mondays and marks month starts', () => {
    const start = toDayNumber('2026-10-01') as number;
    const axis = buildDeadlineAxis([start + 5, start + 40], start + 20, 0, 1200);
    for (const tick of axis.ticks) expect((tick.day + 3) % 7).toBe(0);
    expect(axis.months.some((m) => m.day === (toDayNumber('2026-11-01') as number))).toBe(true);
    expect(axis.ticks.length).toBeGreaterThan(3);
  });
});
