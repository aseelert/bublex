/**
 * Paging helpers for the notes of one account.
 *
 * `GET /accounts/{id}/notes` returns at most 200 notes per call (50 by default) and puts the number
 * of notes that match the filters in the `X-Total-Count` header. These pure functions keep the
 * list code honest about that cap: they know when a list is incomplete, how many notes remain,
 * and how to read the rest without duplicates.
 */

/** First page and "load more" step of the notes list. */
export const NOTES_PAGE_SIZE = 50;
/** Largest page the API accepts. */
export const NOTES_MAX_PAGE = 200;
/** Safety stop when loading everything: 100 pages of 200 = 20 000 notes. */
const MAX_PAGES = 100;

export interface PageResult<T> {
  items: T[];
  /** Notes matching the filters, or null when the server did not report it. */
  total: number | null;
}

/** Reads the `X-Total-Count` header value; null for a missing or invalid value. */
export function parseTotalCount(raw: unknown): number | null {
  if (raw === undefined || raw === null || raw === '') return null;
  const value = typeof raw === 'number' ? raw : Number(String(raw).trim());
  if (!Number.isFinite(value) || value < 0) return null;
  return Math.floor(value);
}

/** Appends `incoming` to `existing`, dropping notes already present (paging while notes change). */
export function mergeNotePages<T extends { id: number }>(existing: T[], incoming: T[]): T[] {
  if (incoming.length === 0) return existing;
  const seen = new Set(existing.map(item => item.id));
  const fresh = incoming.filter(item => !seen.has(item.id));
  return fresh.length === 0 ? existing : [...existing, ...fresh];
}

/**
 * True when more notes can be loaded. With a known total this is exact; without one a full last
 * page (as many rows as requested) is the only hint.
 */
export function hasMoreNotes(
  loaded: number,
  total: number | null,
  lastPageSize: number,
  lastRequestedLimit: number,
): boolean {
  if (total !== null) return loaded < total;
  return lastPageSize >= lastRequestedLimit && lastRequestedLimit > 0;
}

/** Notes not loaded yet; 0 when the total is unknown. */
export function remainingNotes(loaded: number, total: number | null): number {
  return total === null ? 0 : Math.max(total - loaded, 0);
}

/** Label of the "load more" control, e.g. `Load more (12 remaining)`. */
export function loadMoreLabel(remaining: number): string {
  return remaining > 0 ? `Load more (${remaining} remaining)` : 'Load more';
}

/** The total to show in a badge: the server total when known, otherwise what is loaded. */
export function displayTotal(loaded: number, total: number | null): number {
  return total === null ? loaded : Math.max(total, loaded);
}

/** How many notes a reload should fetch so that a list the user already extended does not shrink. */
export function reloadTarget(loaded: number, pageSize: number = NOTES_PAGE_SIZE): number {
  return Math.max(loaded, pageSize);
}

/**
 * Fetches pages from `skip = start` until `want` notes are collected (or `Infinity` for all), the
 * server has no more, or a page comes back empty. Pages are requested sequentially and capped at
 * NOTES_MAX_PAGE rows. Returns everything collected from `start` plus the last known total.
 */
export async function fetchNotePages<T extends { id: number }>(
  fetchPage: (skip: number, limit: number) => Promise<PageResult<T>>,
  options: { want: number; start?: number; existing?: T[] } = { want: NOTES_PAGE_SIZE },
): Promise<{ items: T[]; total: number | null; hasMore: boolean }> {
  let items: T[] = options.existing ?? [];
  const start = options.start ?? items.length;
  let skip = start;
  let total: number | null = null;
  let hasMore = true;

  for (let page = 0; page < MAX_PAGES; page++) {
    const remainingWanted = options.want - (skip - start);
    if (remainingWanted <= 0) break;
    const limit = Math.min(NOTES_MAX_PAGE, remainingWanted);
    const result = await fetchPage(skip, limit);
    total = result.total ?? total;
    items = mergeNotePages(items, result.items);
    skip += result.items.length;
    const lastSize = result.items.length;
    // offset advances by rows received, completeness is judged by distinct notes
    hasMore = lastSize > 0 && hasMoreNotes(items.length, total, lastSize, limit);
    if (!hasMore) break;
  }
  return { items, total, hasMore };
}

/** Every note of the account (all pages). Use where a complete set is required, e.g. link pickers. */
export function fetchAllNotePages<T extends { id: number }>(
  fetchPage: (skip: number, limit: number) => Promise<PageResult<T>>,
) {
  return fetchNotePages(fetchPage, { want: Number.POSITIVE_INFINITY, start: 0 });
}

/**
 * Every row of a list endpoint that reports no total (accounts, people, customers, activities):
 * pages are requested until one comes back shorter than asked. Use instead of relying on the
 * API's default `limit`, which silently cuts the list.
 */
export async function fetchAllRows<T extends { id: number }>(
  fetchRows: (skip: number, limit: number) => Promise<T[]>,
): Promise<T[]> {
  const result = await fetchAllNotePages<T>(async (skip, limit) => ({ items: await fetchRows(skip, limit), total: null }));
  return result.items;
}
