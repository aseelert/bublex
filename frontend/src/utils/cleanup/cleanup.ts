/**
 * Clean-up page helpers (pure)
 * ============================
 * Keys of findings, the "Ignore" list kept in the browser (`bxCleanupIgnored`), and the counts the
 * header shows ("N things to tidy, M quick") once ignored and already fixed rows are taken out.
 */
import type { CleanupGroup, CleanupItem } from '../../services/api/cleanup.api';

export const IGNORED_STORAGE_KEY = 'bxCleanupIgnored';

/** Stable key of one finding, for "ignored" and "fixed" bookkeeping. */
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

export interface GroupView extends CleanupGroup {
  /** Rows to draw: not fixed, and not ignored unless "Show ignored" is on. */
  rows: CleanupItem[];
  /** Findings still waiting (not ignored, not fixed): what the badge shows. */
  open: number;
  /** Ignored rows among the loaded ones. */
  ignored: number;
}

/**
 * The groups as the page draws them. `count` from the server covers every finding; rows the page holds
 * that were fixed or ignored are subtracted so the badge follows what you do without a reload.
 */
export function buildView(groups: CleanupGroup[], ignored: Set<string>, fixed: Set<string>, showIgnored: boolean): GroupView[] {
  return groups
    .map((group) => {
      const items = group.items.filter((item) => !fixed.has(itemKey(group.id, item)));
      const fixedCount = group.items.length - items.length;
      const ignoredItems = items.filter((item) => ignored.has(itemKey(group.id, item)));
      const rows = showIgnored ? items : items.filter((item) => !ignored.has(itemKey(group.id, item)));
      return {
        ...group,
        rows,
        open: Math.max(0, group.count - fixedCount - ignoredItems.length),
        ignored: ignoredItems.length,
      };
    })
    .filter((view) => view.open > 0 || (showIgnored && view.ignored > 0));
}

/** Findings waiting, and how many of them have a one-click fix. */
export function summarise(views: GroupView[]): { count: number; quick: number } {
  let count = 0;
  let quick = 0;
  for (const view of views) {
    count += view.open;
    if (view.items[0]?.fix.quick) quick += view.open;
  }
  return { count, quick };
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

/** Whether a groups needs another request to refill its rows (rows were cut and most are gone). */
export function needsRefill(group: CleanupGroup, remainingRows: number): boolean {
  return group.truncated && remainingRows < 5;
}
