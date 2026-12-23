/**
 * Pure helpers of Settings -> Archive (no React, unit tested): tabs, month groups, the honest date line,
 * the month/year filter, the request parameters and the id chunks for the bulk calls (at most 200 ids each).
 */
import type { ArchiveBulkKind, ArchiveCounts, ArchiveListKind, ArchiveQuery, ArchiveSort } from '../../services/api/archive.api';
import { formatArchiveDate } from '../account/archivePlan';

export interface ArchiveTab {
  kind: ArchiveListKind;
  label: string;
}

/** Notes and activities first: they are the ones that grow into the thousands. */
export const ARCHIVE_TABS: ArchiveTab[] = [
  { kind: 'notes', label: 'Notes' },
  { kind: 'activities', label: 'Activities' },
  { kind: 'accounts', label: 'Accounts' },
  { kind: 'people', label: 'People' },
  { kind: 'contacts', label: 'Customer contacts' },
  { kind: 'clusters', label: 'Groups' },
  { kind: 'deleted', label: 'Recently deleted' },
];

export const PAGE_SIZE = 50;
export const BULK_MAX = 200;

/** The first tab that has something in it (Notes when everything is empty). */
export function defaultTab(counts: Partial<ArchiveCounts> | null | undefined): ArchiveListKind {
  const hit = ARCHIVE_TABS.find((t) => (counts?.[t.kind] ?? 0) > 0);
  return hit ? hit.kind : 'notes';
}

/** Minutes east of UTC for the request, so the server cuts months and days where the browser shows them. */
export function tzOffsetMinutes(at: Date = new Date()): number {
  return -at.getTimezoneOffset();
}

/** YYYY-MM of a timestamp in local time; 'unknown' without a date. */
export function monthKey(iso: string | null | undefined): string {
  if (!iso) return 'unknown';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return 'unknown';
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/** "November 2026" for 2026-11; "Date unknown" otherwise. */
export function monthLabel(key: string): string {
  const m = /^(\d{4})-(\d{2})$/.exec(key);
  if (!m) return 'Date unknown';
  return `${MONTHS[Number(m[2]) - 1] ?? m[2]} ${m[1]}`;
}

/** Consecutive rows of the same month as [month, rows] pairs, in the order the rows came. */
export function groupByMonth<T>(rows: readonly T[], dateOf: (row: T) => string | null | undefined): Array<[string, T[]]> {
  const out: Array<[string, T[]]> = [];
  for (const row of rows) {
    const key = monthKey(dateOf(row));
    const last = out[out.length - 1];
    if (last && last[0] === key) last[1].push(row);
    else out.push([key, [row]]);
  }
  return out;
}

/** The kinds you can select rows of and that have an account, or null for the others. */
export const bulkKindOf = (kind: ArchiveListKind | null): ArchiveBulkKind | null =>
  (kind === 'notes' || kind === 'activities' || kind === 'deleted' ? kind : null);

/** "Archived 03.11.2026", "Deleted …" in Recently deleted, or "Last changed …" when no archive time is recorded (notes). */
export function dateLine(row: { date: string | null; date_kind: 'archived' | 'changed' | 'deleted' }): string {
  const when = formatArchiveDate(row.date);
  if (!when) return row.date_kind === 'changed' ? 'Last change unknown' : 'Archive date unknown';
  if (row.date_kind === 'deleted') return `Deleted ${when}`;
  return row.date_kind === 'changed' ? `Last changed ${when}` : `Archived ${when}`;
}

/** Month or year filter value -> inclusive day range. '2026-11' = November, '2026' = the whole year, '' = no range. */
export function periodRange(value: string): { from?: string; to?: string } {
  const month = /^(\d{4})-(\d{2})$/.exec(value);
  if (month) {
    const y = Number(month[1]);
    const m = Number(month[2]);
    const last = new Date(y, m, 0).getDate();
    return { from: `${month[1]}-${month[2]}-01`, to: `${month[1]}-${month[2]}-${String(last).padStart(2, '0')}` };
  }
  if (/^\d{4}$/.test(value)) return { from: `${value}-01-01`, to: `${value}-12-31` };
  return {};
}

/** Months of the facet grouped by year (newest first), for the period menu. */
export function yearsOf(months: ReadonlyArray<{ month: string; count: number }>): Array<{ year: string; count: number; months: Array<{ month: string; count: number }> }> {
  const byYear = new Map<string, { year: string; count: number; months: Array<{ month: string; count: number }> }>();
  for (const m of months) {
    if (!/^\d{4}-\d{2}$/.test(m.month)) continue;
    const year = m.month.slice(0, 4);
    const entry = byYear.get(year) ?? { year, count: 0, months: [] };
    entry.count += m.count;
    entry.months.push(m);
    byYear.set(year, entry);
  }
  return [...byYear.values()]
    .sort((a, b) => b.year.localeCompare(a.year))
    .map((y) => ({ ...y, months: [...y.months].sort((a, b) => b.month.localeCompare(a.month)) }));
}

export interface ArchiveFilterState {
  q: string;
  accountId: number | null;
  period: string;
  source: '' | 'auto' | 'manual';
  sensitive: '' | 'only' | 'hide';
  sort: ArchiveSort;
  includePrivate: boolean;
}

export const EMPTY_FILTERS: ArchiveFilterState = { q: '', accountId: null, period: '', source: '', sensitive: '', sort: 'recent', includePrivate: false };

/** True when any filter narrows the list (the private switch and the sort do not count). */
export function hasFilters(f: ArchiveFilterState): boolean {
  return Boolean(f.q.trim() || f.accountId !== null || f.period || f.source || f.sensitive);
}

/** Request parameters for one page; filters that do not apply to the kind are left out. */
export function buildArchiveQuery(kind: ArchiveListKind, f: ArchiveFilterState, offset = 0, limit = PAGE_SIZE, tz = tzOffsetMinutes()): ArchiveQuery {
  const range = periodRange(f.period);
  return {
    kind,
    q: f.q.trim() || undefined,
    account_id: f.accountId ?? undefined,
    from: range.from,
    to: range.to,
    source: kind === 'activities' && f.source ? f.source : undefined,
    sensitive: (kind === 'notes' || kind === 'deleted') && f.sensitive ? f.sensitive : undefined,
    include_private: f.includePrivate || undefined,
    sort: f.sort === 'recent' ? undefined : f.sort,
    offset: offset || undefined,
    limit,
    tz_offset: tz || undefined,
  };
}

/** Ids in chunks the bulk endpoints accept. */
export function chunkIds(ids: readonly number[], size: number = BULK_MAX): number[][] {
  const out: number[][] = [];
  for (let i = 0; i < ids.length; i += size) out.push(ids.slice(i, i + size));
  return out;
}

/** "1 note" / "37 notes" / "1 activity" ... for toasts and dialogs. */
export function rowCountLabel(kind: ArchiveBulkKind, n: number): string {
  if (kind !== 'activities') return `${n} note${n === 1 ? '' : 's'}`;
  return `${n} ${n === 1 ? 'activity' : 'activities'}`;
}
