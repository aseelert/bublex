/**
 * Product heatmap: pure matrix logic (GET /api/statistics/products)
 * ==================================================================
 *
 * The page shows accounts (rows) x products (columns). This module builds the lookup, scales the colour
 * (5 steps, square-root so a single note stays visible next to a cell with 40), finds "white space"
 * (an account never mentioned a product that other accounts of the same cluster talk about) and writes
 * the tooltip text.
 */
import type { HeatmapAccount, HeatmapCell, ProductHeatmap } from '../../services/api/product-heatmap.api';

export const LEVELS = 5;
export const RECENT_RING_DAYS = 30;

export function formatDateDe(iso: string | null | undefined): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso ?? '');
  return m ? `${m[3]}.${m[2]}.${m[1]}` : '';
}

/** Colour step 1..LEVELS for a count (0 for no mention). Square-root scale against the largest cell. */
export function levelFor(count: number, max: number): number {
  if (count <= 0 || max <= 0) return 0;
  const step = Math.ceil(Math.sqrt(count / max) * LEVELS);
  return Math.min(LEVELS, Math.max(1, step));
}

/** Lower bound of the counts that fall in a step, for the legend ("1", "3", ...). */
export function levelStart(level: number, max: number): number {
  for (let n = 1; n <= Math.max(max, 1); n++) if (levelFor(n, max) >= level) return n;
  return max;
}

export function isRecent(lastMention: string | null | undefined, today: Date, days = RECENT_RING_DAYS): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(lastMention ?? '');
  if (!m) return false;
  const then = Date.UTC(+m[1], +m[2] - 1, +m[3]);
  const now = Date.UTC(today.getFullYear(), today.getMonth(), today.getDate());
  return now - then <= days * 86_400_000 && now >= then;
}

export interface Matrix {
  rows: HeatmapAccount[];
  columns: string[];
  cell: (accountId: number, product: string) => HeatmapCell | undefined;
  max: number;
  /** Notes per product across the shown rows. */
  columnTotals: Record<string, number>;
  whiteSpace: (accountId: number, product: string) => boolean;
}

/** Rows filtered by a search text (account or product name); a product match keeps accounts that mention it. */
export function buildMatrix(data: ProductHeatmap, search = ''): Matrix {
  const byKey = new Map<string, HeatmapCell>();
  for (const c of data.cells) byKey.set(`${c.account_id}|${c.product}`, c);
  const q = search.trim().toLowerCase();
  const matchedProducts = q ? new Set(data.products.filter((p) => p.name.toLowerCase().includes(q)).map((p) => p.name)) : null;
  const rows = data.accounts.filter((a) => {
    if (!q) return true;
    if (a.name.toLowerCase().includes(q)) return true;
    return !!matchedProducts && [...matchedProducts].some((p) => byKey.has(`${a.id}|${p}`));
  });
  const columns = data.products
    .filter((p) => !q || matchedProducts!.has(p.name) || rows.some((r) => r.name.toLowerCase().includes(q) && byKey.has(`${r.id}|${p.name}`)))
    .map((p) => p.name);
  const rowIds = new Set(rows.map((r) => r.id));
  const columnTotals: Record<string, number> = {};
  let max = 0;
  for (const c of data.cells) {
    if (!rowIds.has(c.account_id) || !columns.includes(c.product)) continue;
    columnTotals[c.product] = (columnTotals[c.product] ?? 0) + c.notes;
    max = Math.max(max, c.notes);
  }
  const clusterOf = new Map(data.accounts.map((a) => [a.id, a.clusters]));
  const whiteSpace = (accountId: number, product: string): boolean => {
    if (byKey.has(`${accountId}|${product}`)) return false;
    const mine = clusterOf.get(accountId) ?? [];
    if (mine.length === 0) return false;
    return data.accounts.some((o) => o.id !== accountId && o.clusters.some((c) => mine.includes(c)) && byKey.has(`${o.id}|${product}`));
  };
  return { rows, columns, cell: (a, p) => byKey.get(`${a}|${p}`), max, columnTotals, whiteSpace };
}

export function tooltipText(accountName: string, product: string, cell: HeatmapCell | undefined, whiteSpace: boolean): string {
  if (!cell) return whiteSpace ? `${accountName} · ${product}: no mention yet, similar accounts talk about it` : `${accountName} · ${product}: no mention`;
  const last = formatDateDe(cell.last_mention);
  return `${accountName} · ${product}: ${cell.notes} ${cell.notes === 1 ? 'note' : 'notes'}${last ? `, last ${last}` : ''}`;
}

export const PERIODS = [
  { id: 'all', label: 'All', days: null as number | null },
  { id: '365', label: '12 months', days: 365 },
  { id: '90', label: '90 days', days: 90 },
] as const;
