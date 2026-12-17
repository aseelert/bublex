/**
 * Sponsorship: the words the Settings section and the limit dialog show. Pure functions, tested in sponsor.test.ts.
 */
import type { SponsorStatus } from '../services/api/sponsor.api';

/** `17.12.2026` from Unix seconds (dates in Bublex are German style). */
export function formatDay(seconds: number): string {
  const d = new Date(seconds * 1000);
  const two = (n: number) => String(n).padStart(2, '0');
  return `${two(d.getDate())}.${two(d.getMonth() + 1)}.${d.getFullYear()}`;
}

export type PillTone = 'on' | 'warn' | 'off';

/** The pill next to the section title. */
export function sponsorPill(status: SponsorStatus): { tone: PillTone; text: string } {
  switch (status.state) {
    case 'active':
      return status.ends_soon
        ? { tone: 'warn', text: `Ends in ${Math.max(status.days_left ?? 0, 0)} days` }
        : { tone: 'on', text: status.plan_label ?? 'Sponsor' };
    case 'grace':
      return { tone: 'warn', text: 'Token page not reachable' };
    case 'expired':
      return { tone: 'warn', text: 'Token ended' };
    case 'invalid':
      return { tone: 'warn', text: 'Token not valid' };
    default:
      return status.limit_reached ? { tone: 'warn', text: 'Free plan, limit reached' } : { tone: 'off', text: 'Free plan' };
  }
}

/** One sentence under the plan name: until when, and what happens then. */
export function sponsorValidity(status: SponsorStatus): string {
  if (status.state === 'none') return 'Every feature is included. A database holds a limited number of notes.';
  if (status.state === 'invalid') return status.problem ?? 'The stored token is not valid.';
  const end = status.expires_at !== null ? formatDay(status.expires_at) : null;
  if (status.state === 'expired') {
    return `The token ended${end ? ` on ${end}` : ''}. The free note limit applies again; nothing was removed.`;
  }
  if (status.state === 'grace') {
    return `The token ended${end ? ` on ${end}` : ''} and the token page could not be reached. Unlimited notes stay for up to ${status.grace_days} days after the end.`;
  }
  if (end === null) return 'Unlimited notes, with no end date.';
  return status.renews ? `Unlimited notes. Valid until ${end}, renewed while the sponsorship runs.` : `Unlimited notes until ${end}.`;
}

/** Share of the free limit in use, 0 to 100. */
export function usagePercent(status: SponsorStatus): number {
  if (status.free_limit <= 0) return 100;
  return Math.min(100, Math.round((status.note_count / status.free_limit) * 100));
}

/** Why the limit of this database is not the plain free limit (empty when it is). */
export function limitReason(status: SponsorStatus): string {
  if (status.grandfathered_notes > status.base_free_limit + status.starter_notes) {
    return `This database had ${status.grandfathered_notes} notes when the limit was introduced, so it keeps that number.`;
  }
  if (status.starter_notes > 0) {
    return `${status.base_free_limit} of your own notes plus the ${status.starter_notes} notes of the example data.`;
  }
  return '';
}
