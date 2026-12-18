/**
 * Long lists in Settings: grouping, folding and paging
 * ====================================================
 *
 * Product highlights, Images, Customers, People, Accounts and the backup list grow with every entry.
 * The sections group their rows (by letter, account, role, cluster or month), fold the groups and show a
 * first page with "Show more". The pure parts live here so they can be unit tested; the React pieces are
 * in `components/settings/sections/LongList.tsx`.
 */

/** The letters of the A–Z jump; `#` collects names that start with a digit or a sign. */
export const ALPHABET: readonly string[] = [...'ABCDEFGHIJKLMNOPQRSTUVWXYZ', '#'];

/** The jump letter of a name: its first letter without accents (Ä → A), else `#`. */
export function firstLetter(name: string): string {
  const ch = (name || '').trim().normalize('NFD').replace(/[̀-ͯ]/g, '').charAt(0).toUpperCase();
  return ch >= 'A' && ch <= 'Z' ? ch : '#';
}

const collator = typeof Intl !== 'undefined' ? new Intl.Collator('en', { sensitivity: 'base', numeric: true }) : null;
/** A–Z order that ignores case and accents and sorts numbers naturally ("Item 2" before "Item 10"). */
export function compareNames(a: string, b: string): number {
  return collator ? collator.compare(a, b) : a.localeCompare(b);
}

/** Items grouped by their first letter, A to Z and `#` last; inside a letter A–Z. */
export function groupByLetter<T>(items: readonly T[], nameOf: (item: T) => string): Array<[string, T[]]> {
  const map = new Map<string, T[]>();
  for (const item of items) {
    const letter = firstLetter(nameOf(item));
    const list = map.get(letter);
    if (list) list.push(item);
    else map.set(letter, [item]);
  }
  return ALPHABET.filter((l) => map.has(l)).map((l) => [l, [...map.get(l)!].sort((a, b) => compareNames(nameOf(a), nameOf(b)))]);
}

/**
 * Items grouped by one or more keys each (an item with two accounts is listed under both), groups A–Z,
 * the group of items without a key (`emptyLabel`) last. The order of the items inside a group is kept.
 */
export function groupByKeys<T>(
  items: readonly T[],
  keysOf: (item: T) => readonly string[],
  emptyLabel: string,
): Array<[string, T[]]> {
  const map = new Map<string, T[]>();
  const empty: T[] = [];
  for (const item of items) {
    const keys = Array.from(new Set(keysOf(item).filter(Boolean)));
    if (keys.length === 0) {
      empty.push(item);
      continue;
    }
    for (const key of keys) {
      const list = map.get(key);
      if (list) list.push(item);
      else map.set(key, [item]);
    }
  }
  const groups: Array<[string, T[]]> = [...map.entries()].sort(([a], [b]) => compareNames(a, b));
  if (empty.length) groups.push([emptyLabel, empty]);
  return groups;
}

/** `YYYY-MM` of a date (local time); `unknown` for an invalid one. */
export function monthKey(date: string | Date): string {
  const d = date instanceof Date ? date : new Date(date);
  if (Number.isNaN(d.getTime())) return 'unknown';
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
/** "December 2026" for `2026-12`. */
export function monthLabel(key: string): string {
  const m = /^(\d{4})-(\d{2})$/.exec(key);
  if (!m) return 'Unknown date';
  return `${MONTHS[Number(m[2]) - 1] ?? m[2]} ${m[1]}`;
}

/** Items grouped by month, newest month first; the order inside a month is kept. */
export function groupByMonth<T>(items: readonly T[], dateOf: (item: T) => string | Date): Array<[string, T[]]> {
  const map = new Map<string, T[]>();
  for (const item of items) {
    const key = monthKey(dateOf(item));
    const list = map.get(key);
    if (list) list.push(item);
    else map.set(key, [item]);
  }
  return [...map.entries()].sort(([a], [b]) => (a === 'unknown' ? 1 : b === 'unknown' ? -1 : b.localeCompare(a)));
}

/**
 * Fold state of the groups of one list. `overrides` holds the groups the person opened or folded by hand
 * (group → open); every other group follows the default: the first `openFirst` groups open, the rest
 * folded. While a search runs (`forceOpen`) every group that has a hit is open.
 */
export function isGroupOpen(
  group: string,
  index: number,
  overrides: Readonly<Record<string, boolean>>,
  opts: { openFirst: number; forceOpen?: boolean },
): boolean {
  if (opts.forceOpen) return true;
  if (Object.prototype.hasOwnProperty.call(overrides, group)) return overrides[group];
  return index < opts.openFirst;
}

/** The overrides after one group was opened or folded by hand. */
export function withGroupOpen(overrides: Readonly<Record<string, boolean>>, group: string, open: boolean): Record<string, boolean> {
  return { ...overrides, [group]: open };
}

/** The overrides after "Open all" / "Fold all" over the given groups. */
export function withAllGroups(overrides: Readonly<Record<string, boolean>>, groups: readonly string[], open: boolean): Record<string, boolean> {
  const next = { ...overrides };
  for (const g of groups) next[g] = open;
  return next;
}

/** How many of `total` rows show after `shown`, and how many the next "Show more" adds. */
export function pageInfo(total: number, shown: number, step: number): { visible: number; rest: number; next: number } {
  const visible = Math.max(0, Math.min(total, shown));
  const rest = total - visible;
  return { visible, rest, next: Math.min(rest, step) };
}

/** Lower-case search text that matches when every word of `query` is in one of `fields`. */
export function matchesQuery(query: string, fields: ReadonlyArray<string | null | undefined>): boolean {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return true;
  const hay = fields.filter(Boolean).join(' \u0001 ').toLowerCase();
  return words.every((w) => hay.includes(w));
}
