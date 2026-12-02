/**
 * The "hottest" open opportunities for the Home Pipeline card: furthest stage first, then the
 * largest amount. Closed, won/lost and archived opportunities and ones without a stage are left out.
 */
import type { OpportunityPipeline } from '../../services/api/opportunities.api';

export const STAGE_ORDER = ['engage', 'qualify', 'design', 'propose', 'negotiate', 'closing'] as const;

type Row = OpportunityPipeline & { archived?: boolean };

export function hottestOpportunities<T extends Row>(opps: T[], limit = 3): T[] {
  return opps
    .filter((o) => !o.archived && !o.outcome && o.stage && STAGE_ORDER.includes(o.stage as (typeof STAGE_ORDER)[number]))
    .map((o, i) => ({ o, i, s: STAGE_ORDER.indexOf(o.stage as (typeof STAGE_ORDER)[number]) }))
    .sort((a, b) => b.s - a.s || (b.o.amount ?? 0) - (a.o.amount ?? 0) || a.i - b.i)
    .slice(0, limit)
    .map((x) => x.o);
}
