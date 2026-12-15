/**
 * Pure helpers for the extra views of the Home dashboard cards (tiles, timeline strip, weekly columns, gauges).
 * Kept apart from the components so they can be tested. Dates are ISO `YYYY-MM-DD` strings.
 */

const DAY = 86_400_000;
const utc = (iso: string) => Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10));
const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/** Whole days from `a` to `b` (positive when `b` is later). */
export function daysBetween(a: string, b: string): number {
  return Math.round((utc(b.slice(0, 10)) - utc(a.slice(0, 10))) / DAY);
}

export interface Bucket { key: string; label: string; count: number }

/** How late the overdue activities are (1-7, 8-30, over 30 days) or how far away the upcoming ones are. */
export function dueBuckets(dates: string[], mode: 'overdue' | 'upcoming' | 'open', today: string): Bucket[] {
  const defs: Array<[string, string, (d: number) => boolean]> = mode === 'overdue'
    ? [['w1', '1 to 7 days late', (d) => d >= -7], ['w2', '8 to 30 days late', (d) => d < -7 && d >= -30], ['w3', 'Over 30 days late', (d) => d < -30]]
    : [['today', 'Today', (d) => d <= 0], ['soon', 'In 1 to 3 days', (d) => d >= 1 && d <= 3], ['week', 'In 4 to 7 days', (d) => d >= 4 && d <= 7], ['later', 'Later', (d) => d > 7]];
  const out: Bucket[] = defs.map(([key, label]) => ({ key, label, count: 0 }));
  dates.forEach((dt) => {
    const d = daysBetween(today, dt);
    const at = defs.findIndex(([, , test]) => test(d));
    if (at >= 0) out[at].count += 1;
  });
  return out;
}

export interface StripDay { date: string; label: string; count: number; edge?: boolean }

/**
 * One column per day (the next `n` days, or the last `n` days for overdue) plus one for everything beyond,
 * which is left out when empty. `label` is the day of the month.
 */
export function dayStrip(dates: string[], mode: 'overdue' | 'upcoming' | 'open', today: string, n = 14): StripDay[] {
  const t = utc(today);
  const days: StripDay[] = Array.from({ length: n }, (_, k) => {
    const date = iso(mode === 'overdue' ? t - (n - k) * DAY : t + k * DAY);
    return { date, label: String(+date.slice(8, 10)), count: 0 };
  });
  let beyond = 0;
  dates.forEach((dt) => {
    const hit = days.find((d) => d.date === dt.slice(0, 10));
    if (hit) hit.count += 1; else beyond += 1;
  });
  if (beyond === 0) return days;
  const edge: StripDay = { date: '', label: mode === 'overdue' ? '‹' : '›', count: beyond, edge: true };
  return mode === 'overdue' ? [edge, ...days] : [...days, edge];
}

export interface WeekBucket { start: string; label: string; count: number }

/** Counts per calendar week (Monday start), the last `weeks` weeks up to and including this one, oldest first. */
export function weekBuckets(dates: string[], weeks: number, today: string): WeekBucket[] {
  const t = utc(today);
  const dow = (new Date(t).getUTCDay() + 6) % 7;
  const monday = t - dow * DAY;
  const out: WeekBucket[] = Array.from({ length: weeks }, (_, k) => {
    const start = iso(monday - (weeks - 1 - k) * 7 * DAY);
    return { start, label: `${start.slice(8, 10)}.${start.slice(5, 7)}.`, count: 0 };
  });
  dates.forEach((dt) => {
    if (!dt) return;
    const w = Math.floor((utc(dt.slice(0, 10)) - (monday - (weeks - 1) * 7 * DAY)) / (7 * DAY));
    if (w >= 0 && w < weeks) out[w].count += 1;
  });
  return out;
}

/** Share of rows whose `last_checked` is within `days` days of today (rows without a date count as not checked). */
export function checkedShare(lastChecked: Array<string | null | undefined>, days: number, today: string): { checked: number; total: number } {
  const checked = lastChecked.filter((d) => d && daysBetween(d, today) <= days && daysBetween(d, today) >= 0).length;
  return { checked, total: lastChecked.length };
}

/** A round upper end for a gauge without a target: 10, 20, 50, 100, 200, 500 ... above `value`. */
export function niceMax(value: number): number {
  const v = Math.max(1, value);
  const steps = [10, 20, 50];
  for (let mag = 1; mag < 1e9; mag *= 10) for (const s of steps) if (v <= s * mag) return s * mag;
  return v;
}

/** A target typed by the user ("12", "12,5"); null when empty or not a positive number. */
export function parseTarget(v: unknown): number | null {
  const n = Number(String(v ?? '').trim().replace(',', '.'));
  return Number.isFinite(n) && n > 0 ? n : null;
}

/**
 * A short amount for a card: "10.5M EUR", "1.2M EUR", "980k EUR", "7.5k EUR", "640 EUR". One style for every card
 * (Pipeline, Opportunities, Key numbers), so the same amount never reads two ways on one board.
 */
export function shortMoney(value: number, currency?: string | null): string {
  const a = Math.abs(value);
  const one = (n: number) => n.toFixed(1).replace(/\.0$/, '');
  const num = a >= 1e6 ? `${one(value / 1e6)}M` : a >= 1e4 ? `${Math.round(value / 1e3)}k` : a >= 1e3 ? `${one(value / 1e3)}k` : String(Math.round(value));
  const code = (currency ?? '').trim().toUpperCase();
  return code ? `${num} ${code}` : num;
}
