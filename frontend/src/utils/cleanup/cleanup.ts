/**
 * Clean-up page helpers (pure)
 * ============================
 * Keys of findings, the "Ignore" list kept in the browser (`bxCleanupIgnored`), the header text, and the
 * bookkeeping of the one-group-at-a-time view: which group is open, merging "Show more" pages, rows grouped by
 * account, which bulk actions a group offers, and how a bulk change is undone.
 */
import type { CleanupGroup, CleanupGroupId, CleanupItem } from '../../services/api/cleanup.api';

export const IGNORED_STORAGE_KEY = 'bxCleanupIgnored';
/** Rows per page ("Show more" adds this many). */
export const PAGE_SIZE = 20;
/** The bulk endpoints take at most this many ids per call. */
export const BULK_CHUNK = 200;
/** Bulk actions on more rows than this ask first. */
export const CONFIRM_OVER = 20;

/** Stable key of one finding, for "ignored" bookkeeping (the server builds the same: `item.key`). */
export function itemKey(groupId: string, item: Pick<CleanupItem, 'type' | 'id'>): string {
  return `${groupId}:${item.type}:${item.id}`;
}

export function parseIgnored(raw: string | null | undefined): Set<string> {
  if (!raw) return new Set();
  try {
    const parsed: unknown = JSON.parse(raw);
    return new Set(Array.isArray(parsed) ? parsed.filter((v): v is string => typeof v === 'string') : []);
  } catch {
    return new Set();
  }
}

export function serialiseIgnored(keys: Set<string>): string {
  return JSON.stringify([...keys].sort());
}

export function subtitle(sum: { count: number; quick: number }): string {
  if (sum.count === 0) return 'Nothing to tidy. Everything looks in order.';
  return `${sum.count} thing${sum.count === 1 ? '' : 's'} to tidy, ${sum.quick} quick`;
}

/** The short label for the Today card and link: "Clean-up · 12", or just "Clean-up". */
export function cleanupLabel(count: number | null | undefined): string {
  return count ? `Clean-up · ${count}` : 'Clean-up';
}

/** ISO date of `days` days after `from` (local time, so "+1 week" does not jump a day at night). */
export function addDaysIso(from: Date, days: number): string {
  const d = new Date(from.getFullYear(), from.getMonth(), from.getDate() + days);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/**
 * The group to show: the one asked for (URL) while it still has findings or ignored ones, otherwise the first
 * group with findings (the list is in severity order), otherwise the first one at all.
 */
export function pickGroup(groups: Pick<CleanupGroup, 'id' | 'total' | 'ignored'>[], wanted: string | null | undefined): CleanupGroupId | null {
  const hit = groups.find((g) => g.id === wanted && (g.total > 0 || g.ignored > 0));
  if (hit) return hit.id;
  return (groups.find((g) => g.total > 0) ?? groups[0])?.id ?? null;
}

/** Rows after "Show more": the loaded ones, then the new page without rows already shown. */
export function mergePage(loaded: CleanupItem[], page: CleanupItem[], groupId: string): CleanupItem[] {
  const seen = new Set(loaded.map((i) => itemKey(groupId, i)));
  return [...loaded, ...page.filter((i) => !seen.has(itemKey(groupId, i)))];
}

export interface AccountRun {
  accountId: number | null;
  accountName: string | null;
  items: CleanupItem[];
}

/** Consecutive rows of one account (the server sorts by account for "Group by account"). */
export function runsByAccount(items: CleanupItem[]): AccountRun[] {
  const runs: AccountRun[] = [];
  for (const item of items) {
    const last = runs[runs.length - 1];
    if (last && last.accountId === item.account_id) last.items.push(item);
    else runs.push({ accountId: item.account_id, accountName: item.account_name, items: [item] });
  }
  return runs;
}

export type BulkAction = 'done' | 'week' | 'archive' | 'assign' | 'ignore' | 'restore';

/** Bulk actions a group offers. Every group can ignore; the ignored view can only bring rows back. */
export function bulkActions(groupId: CleanupGroupId, ignoredView: boolean): BulkAction[] {
  if (ignoredView) return ['restore'];
  if (groupId === 'overdue_activities') return ['done', 'week', 'archive', 'ignore'];
  if (groupId === 'notes_without_people') return ['assign', 'ignore'];
  return ['ignore'];
}

/** The numeric ids of the bulk endpoints (activity or note id). */
export function bulkIds(items: CleanupItem[]): number[] {
  return items.map((i) => i.id).filter((id): id is number => typeof id === 'number');
}

/** Ids in chunks the bulk endpoints accept. */
export function chunks<T>(list: T[], size = BULK_CHUNK): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
  return out;
}

/**
 * How to undo a bulk change of overdue activities: the ids per old value (status or due date), so one bulk call
 * per distinct value puts every row back as it was.
 */
export function undoPlan(items: CleanupItem[], field: 'status' | 'due_date'): Array<{ value: string; ids: number[] }> {
  const by = new Map<string, number[]>();
  for (const item of items) {
    if (item.fix.kind !== 'activity') continue;
    const value = field === 'status' ? item.fix.status : item.fix.due_date;
    if (!value) continue;
    by.set(value, [...(by.get(value) ?? []), item.fix.activity_id]);
  }
  return [...by.entries()].map(([value, ids]) => ({ value, ids }));
}

/** "1 finding" / "24 findings", for buttons and dialogs. */
export function rowsLabel(n: number, one = 'finding', many = `${one}s`): string {
  return `${n} ${n === 1 ? one : many}`;
}

/** "Showing 20 of 315". */
export function showingLabel(shown: number, count: number): string {
  return shown >= count ? `All ${count} shown` : `Showing ${shown} of ${count}`;
}
