/**
 * Lineage trace and deadline strip maths
 * ======================================
 *
 * Pure functions behind the lineage graph modal (components/notes/LineageModal.tsx). No React,
 * no DOM, so everything is unit tested.
 *
 *   - traceLineage: for a selected note, the notes upstream (what it comes from) and downstream
 *     (what follows from it or is blocked by it), walked along the drawn, directed lines.
 *   - blockersOf: the notes that block a note (link type "blocks" points from the blocker).
 *   - buildDeadlineAxis: the calendar axis of the activity strip, from the earliest due date to
 *     the latest one or today, whichever is later. All dates are whole calendar days.
 */

import { toDayNumber, type FlowEdge } from './lineage';

export interface Trace {
  upstream: Set<number>;
  downstream: Set<number>;
  /** The selected note, upstream and downstream together. */
  lit: Set<number>;
  /** Ids of the edges that lie on the traced path. */
  edgeIds: Set<number>;
}

/** Breadth-first walk along edge direction (from -> to). */
function walk(start: number, edges: FlowEdge[], forward: boolean): Set<number> {
  const seen = new Set<number>([start]);
  const queue = [start];
  while (queue.length > 0) {
    const current = queue.pop() as number;
    for (const edge of edges) {
      const here = forward ? edge.from : edge.to;
      const next = forward ? edge.to : edge.from;
      if (here === current && !seen.has(next)) {
        seen.add(next);
        queue.push(next);
      }
    }
  }
  return seen;
}

export function traceLineage(selected: number, edges: FlowEdge[]): Trace {
  const upstream = walk(selected, edges, false);
  const downstream = walk(selected, edges, true);
  const lit = new Set<number>([...upstream, ...downstream]);
  const edgeIds = new Set<number>();
  for (const edge of edges) {
    if ((upstream.has(edge.from) && upstream.has(edge.to)) || (downstream.has(edge.from) && downstream.has(edge.to))) {
      edgeIds.add(edge.id);
    }
  }
  return { upstream, downstream, lit, edgeIds };
}

/** Notes that block `noteId`: the source of a "blocks" line that ends at it. */
export function blockersOf(noteId: number, edges: FlowEdge[]): number[] {
  return edges.filter((e) => e.link_type === 'blocks' && e.to === noteId).map((e) => e.from);
}

/**
 * Full lineage of an activity back to its source: its linked notes plus everything upstream of
 * them (the notes they come from, all the way to the origin). Nothing downstream is included.
 */
export function traceUpstream(seeds: number[], edges: FlowEdge[]): { lit: Set<number>; edgeIds: Set<number> } {
  const lit = new Set<number>();
  for (const seed of seeds) for (const id of walk(seed, edges, false)) lit.add(id);
  const edgeIds = new Set<number>();
  for (const edge of edges) if (lit.has(edge.from) && lit.has(edge.to)) edgeIds.add(edge.id);
  return { lit, edgeIds };
}

export interface DeadlineAxis {
  startDay: number;
  endDay: number;
  /** Day number to x (px) inside [x0, x1]. */
  xOf: (day: number) => number;
  /** Grid lines: Mondays (every 1, 2 or 4 weeks, depending on the width) with their x. */
  ticks: { day: number; x: number }[];
  /** First day of each month inside the axis, for the month header. */
  months: { day: number; x: number }[];
  todayX: number;
}

/**
 * Axis from the earliest due date (or today) to the latest due date (or today), with a day of
 * padding on both sides. A single day still gets a usable width.
 */
export function buildDeadlineAxis(dueDays: number[], todayDay: number, x0: number, x1: number): DeadlineAxis {
  const days = [...dueDays, todayDay];
  const startDay = Math.min(...days) - 1;
  const endDay = Math.max(...days) + 2;
  const span = Math.max(endDay - startDay, 7);
  const xOf = (day: number) => x0 + ((Math.min(Math.max(day, startDay), startDay + span) - startDay) / span) * (x1 - x0);
  const last = startDay + span;
  const pxPerDay = (x1 - x0) / span;
  const step = pxPerDay * 7 >= 56 ? 7 : pxPerDay * 14 >= 56 ? 14 : 28;
  const ticks: { day: number; x: number }[] = [];
  // Day 0 (1970-01-01) was a Thursday, so a Monday is a day with (day + 3) % 7 === 0.
  let first = startDay;
  while ((first + 3) % 7 !== 0) first += 1;
  for (let day = first; day <= last; day += step) ticks.push({ day, x: xOf(day) });
  const months: { day: number; x: number }[] = [];
  for (let day = startDay; day <= last; day += 1) {
    if (new Date(day * 86_400_000).getUTCDate() === 1) months.push({ day, x: xOf(day) });
  }
  return { startDay, endDay: last, xOf, ticks, months, todayX: xOf(todayDay) };
}

/** Whole days an open activity is past its due date (0 when not overdue or no date). */
export function overdueDays(dueDate: string | null, status: string, todayDay: number): number {
  if (status === 'completed' || status === 'cancelled') return 0;
  const due = toDayNumber(dueDate);
  return due !== null && due < todayDay ? todayDay - due : 0;
}
