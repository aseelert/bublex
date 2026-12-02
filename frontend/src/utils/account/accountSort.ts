import type { Account } from '../../types';

// How the accounts list is arranged: grouped by cluster or one flat list, and the
// order inside each group (or the flat list). "Activity" = the last note created or
// updated (`last_note_activity`); "created" = when the account itself was created.
export type AccountGroupMode = 'clusters' | 'none';
export type AccountOrder = 'activity-desc' | 'activity-asc' | 'created-desc' | 'created-asc' | 'az';

export interface AccountSortPref {
  group: AccountGroupMode;
  order: AccountOrder;
}

export const DEFAULT_ACCOUNT_SORT: AccountSortPref = { group: 'clusters', order: 'az' };

export const ACCOUNT_ORDER_LABELS: Record<AccountOrder, string> = {
  'activity-desc': 'Newest activity first',
  'activity-asc': 'Oldest activity first',
  'created-desc': 'Newest created first',
  'created-asc': 'Oldest created first',
  az: 'A–Z',
};

const ORDERS = Object.keys(ACCOUNT_ORDER_LABELS) as AccountOrder[];

/** Read the stored choice. Also understands the old single-value format (default / recent / oldest). */
export function parseAccountSort(raw: string | null | undefined): AccountSortPref {
  if (!raw) return DEFAULT_ACCOUNT_SORT;
  if (raw === 'recent') return { group: 'clusters', order: 'activity-desc' };
  if (raw === 'oldest') return { group: 'clusters', order: 'activity-asc' };
  if (raw === 'default') return DEFAULT_ACCOUNT_SORT;
  try {
    const v = JSON.parse(raw) as Partial<AccountSortPref>;
    return {
      group: v.group === 'none' ? 'none' : 'clusters',
      order: ORDERS.includes(v.order as AccountOrder) ? (v.order as AccountOrder) : DEFAULT_ACCOUNT_SORT.order,
    };
  } catch {
    return DEFAULT_ACCOUNT_SORT;
  }
}

/** Backend timestamps are UTC and may lack a timezone suffix; normalise before parsing. */
export function activityTime(value?: string | null): number | null {
  if (!value) return null;
  const hasTimezone = /[zZ]|[+\-]\d{2}:?\d{2}$/.test(value);
  const time = new Date(hasTimezone ? value : `${value.replace(' ', 'T')}Z`).getTime();
  return Number.isNaN(time) ? null : time;
}

/** The timestamp an order sorts by, or null (`az` has none). */
function orderKey(account: Account, order: AccountOrder): number | null {
  if (order.startsWith('activity')) return activityTime(account.last_note_activity);
  if (order.startsWith('created')) return activityTime(account.created_at);
  return null;
}

/** Which date to show under an account name for this order: "updated" or "created". */
export function orderDate(account: Account, order: AccountOrder): { kind: 'updated' | 'created'; value: string } | null {
  if (order.startsWith('created')) return account.created_at ? { kind: 'created', value: account.created_at } : null;
  return account.last_note_activity ? { kind: 'updated', value: account.last_note_activity } : null;
}

/** Entries without a date always sink to the bottom. */
function compareKeys(a: number | null, b: number | null, desc: boolean): number {
  if (a === null && b === null) return 0;
  if (a === null) return 1;
  if (b === null) return -1;
  return desc ? b - a : a - b;
}

/** Sort accounts by the chosen order. Stable; does not mutate the input. */
export function sortAccounts(list: Account[], order: AccountOrder): Account[] {
  if (order === 'az') {
    return [...list].sort((a, b) => a.name.localeCompare(b.name, 'de', { sensitivity: 'base' }));
  }
  const desc = order.endsWith('desc');
  return [...list].sort((a, b) => compareKeys(orderKey(a, order), orderKey(b, order), desc));
}

/**
 * Arrange the cluster groups. `clusters`: each cluster's accounts are sorted; for a date
 * order the clusters themselves rank by their first account, for A-Z they keep their
 * original order. `none`: one flat group (`flatName`) holding every account, except the
 * groups listed in `separate` (e.g. the Personal group), which stay their own groups.
 */
export function arrangeAccounts(
  groups: Record<string, Account[]>,
  pref: AccountSortPref,
  flatName = 'All accounts',
  separate: string[] = []
): Array<[string, Account[]]> {
  const { group, order } = pref;
  const names = Object.keys(groups);
  if (group === 'none') {
    const all = names.filter((n) => !separate.includes(n)).flatMap((n) => groups[n]);
    const out: Array<[string, Account[]]> = all.length ? [[flatName, sortAccounts(all, order)]] : [];
    for (const n of names) if (separate.includes(n)) out.push([n, sortAccounts(groups[n], order)]);
    return out;
  }
  const entries = names.map((n) => [n, sortAccounts(groups[n], order)] as [string, Account[]]);
  if (order === 'az') return entries;
  const desc = order.endsWith('desc');
  const lead = (accounts: Account[]) => (accounts[0] ? orderKey(accounts[0], order) : null);
  return entries
    .map((entry, index) => ({ entry, index }))
    .sort((a, b) => compareKeys(lead(a.entry[1]), lead(b.entry[1]), desc) || a.index - b.index)
    .map(({ entry }) => entry);
}
