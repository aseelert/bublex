/**
 * One place for date parsing, formatting and due-date buckets.
 *
 * Rules:
 * - A plain `YYYY-MM-DD` is a calendar day, never an instant: it is parsed as a LOCAL day
 *   (`new Date('2026-03-01')` would be UTC midnight, which is the day before west of UTC).
 * - Server timestamps are UTC without a zone suffix: they are read as UTC.
 * - Dates in note text stay German style `DD.MM.YYYY`; nothing here converts them to ISO text.
 */

const pad = (n: number) => String(n).padStart(2, '0');

/** A date as YYYY-MM-DD in the browser's local time zone (`toISOString()` would give the UTC day). */
export function toLocalDay(d: Date = new Date()): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** The local day `n` days after `d` (negative = before) as YYYY-MM-DD; calendar days, so the clock change does not matter. */
export function addLocalDays(n: number, d: Date = new Date()): string {
  return toLocalDay(new Date(d.getFullYear(), d.getMonth(), d.getDate() + n));
}

/** Midnight (local) of the given moment, default now. */
export function startOfDay(d: Date = new Date()): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate());
}

/**
 * Parses `YYYY-MM-DD` (or an ISO string, only the first 10 characters count) as a local calendar day.
 * Returns null for empty or invalid input and for days that do not exist (30.02.).
 */
export function parseLocalDay(value?: string | null): Date | null {
  if (!value) return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(value);
  if (!m) return null;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  const date = new Date(y, mo - 1, d);
  if (date.getFullYear() !== y || date.getMonth() !== mo - 1 || date.getDate() !== d) return null;
  return date;
}

/** Server timestamps are UTC without a zone suffix; read them as UTC, not local time. */
export function parseServerDate(value: string): Date {
  return new Date(/(Z|[+-]\d\d:?\d\d)$/i.test(value) || !value.includes('T') ? value : `${value}Z`);
}

/** Whole calendar days from `today` to the due day (negative = past). DST safe. Null when empty or invalid. */
export function daysUntilDay(due?: string | null, today: Date = new Date()): number | null {
  const day = parseLocalDay(due);
  if (!day) return null;
  const a = Date.UTC(day.getFullYear(), day.getMonth(), day.getDate());
  const b = Date.UTC(today.getFullYear(), today.getMonth(), today.getDate());
  return Math.round((a - b) / 86_400_000);
}

export type DueBucket = 'overdue' | 'today' | 'week' | 'later' | 'none';

/** Overdue, today, within the next 7 days, later, or no (valid) due date. */
export function dueBucket(due?: string | null, today: Date = new Date()): DueBucket {
  const days = daysUntilDay(due, today);
  if (days === null) return 'none';
  if (days < 0) return 'overdue';
  if (days === 0) return 'today';
  if (days <= 7) return 'week';
  return 'later';
}

/** "Today", "Tomorrow", "Yesterday", "In 3 days", "5 days ago"; null for empty or invalid input. */
export function relativeDay(due?: string | null, today: Date = new Date()): string | null {
  const days = daysUntilDay(due, today);
  if (days === null) return null;
  if (days === 0) return 'Today';
  if (days === 1) return 'Tomorrow';
  if (days === -1) return 'Yesterday';
  return days > 0 ? `In ${days} days` : `${-days} days ago`;
}

/** German note-text style: DD.MM.YYYY. Empty string for empty or invalid input. */
export function formatGermanDay(value?: string | Date | null): string {
  const d = value instanceof Date ? value : parseLocalDay(value);
  if (!d || Number.isNaN(d.getTime())) return '';
  return `${pad(d.getDate())}.${pad(d.getMonth() + 1)}.${d.getFullYear()}`;
}

/** Reads `DD.MM.YYYY` (also `D.M.YYYY`) as a local day. Null when it is not a real day. */
export function parseGermanDay(value?: string | null): Date | null {
  const m = /^\s*(\d{1,2})\.(\d{1,2})\.(\d{4})\s*$/.exec(value ?? '');
  if (!m) return null;
  return parseLocalDay(`${m[3]}-${pad(Number(m[2]))}-${pad(Number(m[1]))}`);
}

/** "3 Mar", with the year when it is not the current year (en-GB, as the activity lists show it). */
export function formatDayShort(date: Date, now: Date = new Date()): string {
  return date.toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'short',
    ...(date.getFullYear() !== now.getFullYear() && { year: 'numeric' }),
  });
}

/** Short label for a `YYYY-MM-DD` day in the user's locale ("05 Mar"); the raw text when it is not a day. */
export function formatDueShort(day?: string | null, locale?: string): string {
  const d = parseLocalDay(day);
  if (!d) return day ?? '';
  return d.toLocaleDateString(locale, { day: '2-digit', month: 'short' });
}
