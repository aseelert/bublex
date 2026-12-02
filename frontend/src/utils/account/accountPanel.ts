import type { Account, SalesforceOpportunity } from '../../types';
import { detectLinkType } from '../ui/linkIcons';

/** The five sections of the Bubble account panel (right-hand column of the note view). */
export type AccountSection = 'people' | 'opportunities' | 'activities' | 'pictures' | 'links';

export const ACCOUNT_SECTIONS: ReadonlyArray<{ key: AccountSection; label: string; accountPageBlock: string }> = [
  { key: 'people', label: 'People', accountPageBlock: 'team' },
  { key: 'opportunities', label: 'Opportunities', accountPageBlock: 'links' },
  { key: 'activities', label: 'Activities', accountPageBlock: 'activities' },
  { key: 'pictures', label: 'Pictures', accountPageBlock: 'images' },
  { key: 'links', label: 'Links', accountPageBlock: 'links' },
];

export const isAccountSection = (value: unknown): value is AccountSection =>
  typeof value === 'string' && ACCOUNT_SECTIONS.some((s) => s.key === value);

/** A Salesforce link is an opportunity (so is any entry that tracks a pipeline stage); every other URL (Box, SharePoint, Mural, ...) is an "other link". */
export const isOpportunityLink = (link: Pick<SalesforceOpportunity, 'link'> & { stage?: unknown }): boolean =>
  detectLinkType(link.link) === 'salesforce' || !!link.stage;

/** Splits the account's link entries into opportunities and other links, each in stored order. */
export function splitAccountLinks<T extends Pick<SalesforceOpportunity, 'link'> & { stage?: unknown }>(entries: T[] | null | undefined): { opportunities: T[]; links: T[] } {
  const opportunities: T[] = [];
  const links: T[] = [];
  for (const entry of entries ?? []) (isOpportunityLink(entry) ? opportunities : links).push(entry);
  return { opportunities, links };
}

/**
 * Counts shown next to the five sections. `activities` is the number of open activities and `pictures` the number
 * of files in the library; both are null until known (the panel loads them), then the badge is left out.
 */
export function accountSectionCounts(
  account: Pick<Account, 'assigned_persons' | 'assigned_customers' | 'salesforce_opportunities' | 'open_action_items_count'>,
  extra: { activities?: number | null; pictures?: number | null } = {},
): Record<AccountSection, number | null> {
  const { opportunities, links } = splitAccountLinks(account.salesforce_opportunities);
  return {
    people: (account.assigned_persons?.length ?? 0) + (account.assigned_customers?.length ?? 0),
    opportunities: opportunities.length,
    activities: extra.activities ?? account.open_action_items_count ?? null,
    pictures: extra.pictures ?? null,
    links: links.length,
  };
}
