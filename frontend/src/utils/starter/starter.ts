import type { StarterListing, StarterTemplate } from '../../types';

export const STARTER_DISMISSED_KEY = 'bublex.starter.dismissed';

/** Offer the starter databases only on an empty installation, once (or when asked with ?starter=1). */
export function shouldOfferStarter(listing: StarterListing | null, dismissed: boolean, requested = false): boolean {
  if (!listing || !listing.is_empty || !listing.restore_enabled || listing.templates.length === 0) return false;
  return requested || !dismissed;
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** "3 accounts · 5 people · 4 customer contacts" for the card; leaves out zero and missing counts. */
export function describeCounts(template: Pick<StarterTemplate, 'counts'>): string {
  const c = template.counts;
  const parts: string[] = [];
  if (c.accounts) parts.push(plural(c.accounts, 'account', 'accounts'));
  if (c.persons) parts.push(plural(c.persons, 'person', 'people'));
  if (c.customers) parts.push(plural(c.customers, 'customer contact', 'customer contacts'));
  if (c.notes) parts.push(plural(c.notes, 'note', 'notes'));
  if (c.action_items) parts.push(plural(c.action_items, 'activity', 'activities'));
  return parts.join(' · ');
}

/** A protected template asks for a password before it loads. */
export const needsPassword = (template: Pick<StarterTemplate, 'encrypted'>): boolean => !!template.encrypted;

/** The password may not be empty or only spaces (the server checks it for real). */
export const passwordReady = (value: string): boolean => value.trim().length > 0;
