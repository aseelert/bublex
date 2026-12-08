/**
 * Pure date-grid helpers for the Activities calendar (week and month views). Dates are local calendar
 * days written as YYYY-MM-DD; weeks start on Monday. No React, no network.
 */
import type { ActionItem } from '../types';

export type CalendarView = 'week' | 'month';

export const pad2 = (n: number) => String(n).padStart(2, '0');

/** YYYY-MM-DD of a local date. */
export const toIsoDay = (d: Date): string => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;

/** Local date (midnight) of a YYYY-MM-DD or ISO string. */
export const fromIsoDay = (value: string): Date => {
  const [y, m, d] = value.slice(0, 10).split('-').map(Number);
  return new Date(y, (m || 1) - 1, d || 1);
};

export const addDays = (d: Date, days: number): Date => new Date(d.getFullYear(), d.getMonth(), d.getDate() + days);

/** Monday of the week that contains the date. */
export const startOfWeek = (d: Date): Date => addDays(d, -((d.getDay() + 6) % 7));

/** The seven days (Monday to Sunday) of the week around the anchor. */
export const weekDays = (anchor: Date): Date[] => {
  const start = startOfWeek(anchor);
  return Array.from({ length: 7 }, (_, i) => addDays(start, i));
};

/** The weeks that cover the anchor's month, each Monday to Sunday (4 to 6 rows). */
export const monthGrid = (anchor: Date): Date[][] => {
  const first = new Date(anchor.getFullYear(), anchor.getMonth(), 1);
  const last = new Date(anchor.getFullYear(), anchor.getMonth() + 1, 0);
  const start = startOfWeek(first);
  const weeks: Date[][] = [];
  for (let day = start; day <= last || weeks.length === 0; day = addDays(day, 7)) {
    weeks.push(Array.from({ length: 7 }, (_, i) => addDays(day, i)));
  }
  return weeks;
};

/** Anchor after pressing previous (-1) or next (+1). Months keep the day clamped to the new month. */
export const shiftAnchor = (anchor: Date, view: CalendarView, delta: number): Date => {
  if (view === 'week') return addDays(anchor, 7 * delta);
  const target = new Date(anchor.getFullYear(), anchor.getMonth() + delta, 1);
  const lastDay = new Date(target.getFullYear(), target.getMonth() + 1, 0).getDate();
  return new Date(target.getFullYear(), target.getMonth(), Math.min(anchor.getDate(), lastDay));
};

/** Heading above the grid, for example "March 2026" or "02.03. - 08.03.2026". */
export const rangeLabel = (anchor: Date, view: CalendarView, locale?: string): string => {
  if (view === 'month') return anchor.toLocaleDateString(locale, { month: 'long', year: 'numeric' });
  const days = weekDays(anchor);
  const a = days[0];
  const b = days[6];
  return `${pad2(a.getDate())}.${pad2(a.getMonth() + 1)}. - ${pad2(b.getDate())}.${pad2(b.getMonth() + 1)}.${b.getFullYear()}`;
};

/** "HH:MM" of a time as the API sends it ("HH:MM:SS"), or null for a whole-day activity. */
export const shortTime = (time?: string | null): string | null => (time ? time.slice(0, 5) : null);

/** Whole-day activities first, then by start time, then by title. */
export const compareInDay = (a: ActionItem, b: ActionItem): number => {
  const ta = shortTime(a.due_time);
  const tb = shortTime(b.due_time);
  if (!ta && tb) return -1;
  if (ta && !tb) return 1;
  if (ta && tb && ta !== tb) return ta < tb ? -1 : 1;
  return a.title.localeCompare(b.title);
};

/** Activities that have a due date, grouped by day (YYYY-MM-DD) and ordered inside each day. */
export const itemsByDay = (items: ActionItem[]): Map<string, ActionItem[]> => {
  const map = new Map<string, ActionItem[]>();
  for (const item of items) {
    if (!item.due_date) continue;
    const key = item.due_date.slice(0, 10);
    const list = map.get(key);
    if (list) list.push(item);
    else map.set(key, [item]);
  }
  map.forEach((list) => list.sort(compareInDay));
  return map;
};

/** Number of activities without a due date: they cannot appear in the calendar. */
export const countUndated = (items: ActionItem[]): number => items.filter((i) => !i.due_date).length;

/** New due date after dropping an activity on a day; null when nothing changes. Times stay as they are. */
export const dueDateAfterDrop = (item: Pick<ActionItem, 'due_date'>, targetDay: string): string | null =>
  item.due_date && item.due_date.slice(0, 10) === targetDay ? null : targetDay;
