/**
 * Pure helpers of the Bubble PreSales Loop page: filters, week and account grouping, tiles and the
 * colour of chips. No React, no dates from the clock (callers pass today as YYYY-MM-DD).
 */
import type { LedgerEntry } from '../../services/api';

export type RangeKey = 'week' | '30' | 'all';
export type GroupBy = 'week' | 'account';

export interface EntryFilters {
  q: string;
  account: string;
  types: string[];
  range: RangeKey;
}

export const EMPTY_FILTERS: EntryFilters = { q: '', account: '', types: [], range: 'all' };

const DAY_MS = 86_400_000;
const utc = (day: string): number => Date.parse(`${day}T00:00:00Z`);
const iso = (ms: number): string => new Date(ms).toISOString().slice(0, 10);

/** Monday of the week that contains `day` (YYYY-MM-DD). Not a date: returned unchanged. */
export function weekStart(day: string): string {
  const ms = utc(day);
  if (Number.isNaN(ms)) return day;
  const dow = (new Date(ms).getUTCDay() + 6) % 7; // Monday = 0
  return iso(ms - dow * DAY_MS);
}

/** First day an entry may have to be inside the range, or null for "All". */
export function rangeStart(range: RangeKey, today: string): string | null {
  if (range === 'all') return null;
  if (range === 'week') return weekStart(today);
  const ms = utc(today);
  return Number.isNaN(ms) ? null : iso(ms - 29 * DAY_MS);
}

export function filterEntries(entries: LedgerEntry[], f: EntryFilters, today: string): LedgerEntry[] {
  const q = f.q.trim().toLowerCase();
  const from = rangeStart(f.range, today);
  return entries.filter((e) => {
    if (f.account && e.account !== f.account) return false;
    if (f.types.length && !f.types.includes(e.type)) return false;
    if (from && (e.date || '') < from) return false;
    if (q && !`${e.title} ${e.account} ${e.type} ${e.outcome} ${e.notes ?? ''}`.toLowerCase().includes(q)) return false;
    return true;
  });
}

export interface EntryGroup {
  key: string;
  label: string;
  entries: LedgerEntry[];
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "24 Nov" for 2026-11-24. Not a date: returned unchanged. */
export function shortDate(day: string): string {
  const m = /^\d{4}-(\d{2})-(\d{2})$/.exec(day);
  if (!m || +m[1] < 1 || +m[1] > 12) return day;
  return `${+m[2]} ${MONTHS[+m[1] - 1]}`;
}

/** "This week", "Last week" or "17 – 23 Nov" for the week starting on `start`. */
export function weekLabel(start: string, today: string): string {
  const thisWeek = weekStart(today);
  if (start === thisWeek) return 'This week';
  const ms = utc(thisWeek);
  if (!Number.isNaN(ms) && start === iso(ms - 7 * DAY_MS)) return 'Last week';
  const s = utc(start);
  if (Number.isNaN(s)) return start;
  return `${shortDate(start)} – ${shortDate(iso(s + 6 * DAY_MS))}`;
}

/** Groups newest first (by week), or by account with the most entries first; entries newest first inside a group. */
export function groupEntries(entries: LedgerEntry[], by: GroupBy, today: string): EntryGroup[] {
  const newestFirst = [...entries].sort((a, b) => (b.date || '').localeCompare(a.date || '') || a.title.localeCompare(b.title));
  const map = new Map<string, EntryGroup>();
  for (const e of newestFirst) {
    const key = by === 'week' ? weekStart(e.date || '') : e.account || 'No account';
    let g = map.get(key);
    if (!g) {
      g = { key, label: by === 'week' ? weekLabel(key, today) : key, entries: [] };
      map.set(key, g);
    }
    g.entries.push(e);
  }
  const groups = [...map.values()];
  if (by === 'week') return groups.sort((a, b) => b.key.localeCompare(a.key));
  return groups.sort((a, b) => b.entries.length - a.entries.length || a.label.localeCompare(b.label));
}

/** Distinct values with their counts, most frequent first (type chips, account picker). */
export function countBy(entries: LedgerEntry[], pick: (e: LedgerEntry) => string): { value: string; count: number }[] {
  const counts = new Map<string, number>();
  for (const e of entries) {
    const v = pick(e);
    if (v) counts.set(v, (counts.get(v) ?? 0) + 1);
  }
  return [...counts].map(([value, count]) => ({ value, count })).sort((a, b) => b.count - a.count || a.value.localeCompare(b.value));
}

export interface OverviewTiles {
  thisWeek: number;
  accounts: number;
  openNext: number;
  notLogged: number;
}

/** The four tiles. Week and open counts come from the entries given; accounts and to-dos from the whole summary. */
export function overviewTiles(
  entries: LedgerEntry[],
  byAccount: Record<string, number>,
  byOutcome: Record<string, number>,
  todos: number,
  today: string,
): OverviewTiles {
  const from = weekStart(today);
  return {
    thisWeek: entries.filter((e) => (e.date || '') >= from).length,
    accounts: Object.keys(byAccount).length,
    openNext: (byOutcome.open ?? 0) + (byOutcome.next_step ?? 0),
    notLogged: todos,
  };
}

export type Tone = 'sky' | 'butter' | 'peach' | 'lilac' | 'mint';
const TONES: Tone[] = ['sky', 'butter', 'peach', 'lilac', 'mint'];
const TYPE_TONE: Record<string, Tone> = {
  discovery: 'sky', workshop: 'lilac', demo: 'butter', poc: 'peach', deal: 'mint', event: 'lilac',
  outreach: 'sky', request: 'butter', asset: 'mint', enablement: 'peach', feedback: 'butter', internal: 'sky',
};

/** Stable pastel for a type (known types fixed, others by name). */
export function typeTone(type: string): Tone {
  return TYPE_TONE[type] ?? toneFor(type);
}

/** Stable pastel for any name (accounts). */
export function toneFor(name: string): Tone {
  let h = 0;
  for (const ch of name) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return TONES[h % TONES.length];
}

/** "Acme Retail" -> "AR", "Bluefield" -> "B". */
export function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return '?';
  return (parts.length === 1 ? parts[0][0] : parts[0][0] + parts[1][0]).toUpperCase();
}

/** "next_step" -> "Next step"; "poc" stays "PoC". */
export function typeLabel(type: string): string {
  if (type === 'poc') return 'PoC';
  const t = type.replace(/_/g, ' ');
  return t.charAt(0).toUpperCase() + t.slice(1);
}
