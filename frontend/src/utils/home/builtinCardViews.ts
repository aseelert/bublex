/**
 * Pure helpers behind the views of the built-in Home cards (Today, Capture, Ask, Accounts, Recently active,
 * Activities, Pipeline): how many rows to show, sums per stage, shares for the gauges. Tested; no React here.
 */
import type { ActionItem } from '../../types';
import type { Opportunity } from '../../services/api/opportunities.api';
import { daysSince } from '../opportunity/pipeline';
import { STAGE_ORDER } from '../opportunity/hottest';

/** "Opportunities shown": a number as text, or "all". Anything else falls back to `fallback`. */
export function shownCount(v: unknown, fallback: number): number {
  if (v === 'all' || v === 'auto') return Number.POSITIVE_INFINITY;
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : fallback;
}

/** A target amount typed by hand ("250000", "250 000", "1,5m" is not understood): a positive number or 0. */
export function parseTarget(v: unknown): number {
  if (typeof v === 'number') return Number.isFinite(v) && v > 0 ? v : 0;
  if (typeof v !== 'string') return 0;
  const n = Number(v.replace(/[\s'’_]/g, '').replace(',', '.'));
  return Number.isFinite(n) && n > 0 ? n : 0;
}

/** Open opportunities: not archived, no outcome, with a stage that is not "closed". */
export const openOpportunities = (opps: Opportunity[]): Opportunity[] =>
  opps.filter((o) => !o.archived && !o.outcome && !!o.stage && o.stage !== 'closed');

export interface StagePart { id: string; value: number; count: number }

/** Amount and count per stage, in pipeline order; stages without opportunities are left out unless `keepEmpty`. */
export function stageParts(open: Opportunity[], keepEmpty = false): StagePart[] {
  return STAGE_ORDER
    .map((id) => {
      const rows = open.filter((o) => o.stage === id);
      return { id: id as string, value: rows.reduce((s, o) => s + (o.amount ?? 0), 0), count: rows.length };
    })
    .filter((p) => keepEmpty || p.count > 0);
}

/** The N biggest open opportunities by amount (ties keep their order); Infinity returns all. */
export function topByAmount<T extends { amount?: number | null }>(open: T[], n: number): T[] {
  return open
    .map((o, i) => ({ o, i }))
    .sort((a, b) => (b.o.amount ?? 0) - (a.o.amount ?? 0) || a.i - b.i)
    .slice(0, Number.isFinite(n) ? n : undefined)
    .map((x) => x.o);
}

/** How many open opportunities were checked within `staleDays` days. */
export function checkedShare(open: Array<{ last_checked?: string | null }>, staleDays: number, now: Date = new Date()): { checked: number; total: number } {
  const checked = open.filter((o) => { const age = daysSince(o.last_checked, now); return age !== null && age <= staleDays; }).length;
  return { checked, total: open.length };
}

const isLive = (a: ActionItem) => !a.is_archived;
const isOpenItem = (a: ActionItem) => isLive(a) && a.status !== 'completed' && a.status !== 'cancelled';
const lateItem = (a: ActionItem, now: Date) => !!a.due_date && isOpenItem(a) && new Date(`${a.due_date}T23:59:59`) < now;

/** Open activities and how many of them are late. `onTime` is the share that is not (1 when nothing is open). */
export function onTimeShare(items: ActionItem[], now: Date = new Date()): { open: number; late: number; onTime: number } {
  const open = items.filter(isOpenItem);
  const late = open.filter((a) => lateItem(a, now)).length;
  return { open: open.length, late, onTime: open.length ? (open.length - late) / open.length : 1 };
}

/** Open, in progress and done counts (archived left out), plus how many open ones are late. */
export function statusCounts(items: ActionItem[], now: Date = new Date()): { open: number; in_progress: number; completed: number; late: number } {
  const live = items.filter(isLive);
  return {
    open: live.filter((a) => a.status === 'open').length,
    in_progress: live.filter((a) => a.status === 'in_progress').length,
    completed: live.filter((a) => a.status === 'completed').length,
    late: live.filter((a) => (a.status === 'open' || a.status === 'in_progress') && lateItem(a, now)).length,
  };
}

/** The first `n` names of a list by size, for "top N" charts (stable for equal sizes). */
export function topN<T>(rows: T[], size: (r: T) => number, n: number): T[] {
  return rows.map((r, i) => ({ r, i })).sort((a, b) => size(b.r) - size(a.r) || a.i - b.i).slice(0, n).map((x) => x.r);
}
