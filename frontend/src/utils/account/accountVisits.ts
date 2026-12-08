import { appStorage } from '../storage';
/**
 * Last visit per account, kept in the browser (localStorage `bxAccountVisits` = {accountId: iso}).
 * The "Since your last visit" card shows when the last visit is at least `MIN_DAYS_AWAY` days ago; a first visit
 * ever shows nothing (there is no "since").
 */
export const VISITS_KEY = 'bxAccountVisits';
export const MIN_DAYS_AWAY = 3;
/** Opening an account briefly does not count as a visit. */
export const VISIT_AFTER_MS = 30_000;
const DAY_MS = 86_400_000;

export type VisitMap = Record<string, string>;

export function readVisits(storage: Pick<Storage, 'getItem'> = appStorage): VisitMap {
  try {
    const parsed = JSON.parse(storage.getItem(VISITS_KEY) || '{}');
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

export function lastVisit(accountId: number, storage?: Pick<Storage, 'getItem'>): string | null {
  const value = readVisits(storage)[String(accountId)];
  return value && !Number.isNaN(Date.parse(value)) ? value : null;
}

export function recordVisit(accountId: number, now: Date = new Date(), storage: Pick<Storage, 'getItem' | 'setItem'> = appStorage): void {
  try {
    storage.setItem(VISITS_KEY, JSON.stringify({ ...readVisits(storage), [String(accountId)]: now.toISOString() }));
  } catch {
    /* private mode or full storage: the card just does not show next time */
  }
}

/** Whole days between the last visit and now (null without a valid visit). */
export function daysAway(last: string | null, now: Date = new Date()): number | null {
  if (!last || Number.isNaN(Date.parse(last))) return null;
  return Math.floor((now.getTime() - Date.parse(last)) / DAY_MS);
}

export function shouldShowSinceCard(last: string | null, now: Date = new Date(), minDays: number = MIN_DAYS_AWAY): boolean {
  const days = daysAway(last, now);
  return days !== null && days >= minDays;
}

/** "24.11." for the card title. */
export function shortDate(iso: string | null | undefined): string {
  const d = iso ? new Date(iso) : null;
  if (!d || Number.isNaN(d.getTime())) return '';
  return `${String(d.getDate()).padStart(2, '0')}.${String(d.getMonth() + 1).padStart(2, '0')}.`;
}

/** "24.11.2026" for a card line. */
export function fullDate(iso: string | null | undefined): string {
  const short = shortDate(iso);
  return short ? `${short}${new Date(iso as string).getFullYear()}` : '';
}
