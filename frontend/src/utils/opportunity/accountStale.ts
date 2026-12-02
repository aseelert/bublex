import type { Account } from '../../types';
import { DEFAULT_STALE_DAYS, isStale } from './pipeline';

/**
 * Number of open opportunities of an account that were not checked within `staleDays`
 * (non-archived entries with a stage other than 'closed'; the rule is `isStale`).
 */
export function staleOpportunityCount(
  account: Pick<Account, 'salesforce_opportunities'> | null | undefined,
  staleDays: number = DEFAULT_STALE_DAYS,
  now: Date = new Date(),
): number {
  return (account?.salesforce_opportunities ?? []).filter((o) => !o.archived && isStale(o, staleDays, now)).length;
}
