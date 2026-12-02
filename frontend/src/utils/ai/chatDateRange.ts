/**
 * Date range for the AI chat note scope.
 *
 * The chat searches the notes selected in its Note Filter. A date range narrows that
 * selection to notes created in a period (last week, last month, last 3 months or a
 * custom range) so questions can be limited to what happened recently.
 *
 * The quick presets are rolling windows that end today ("last month" = the past 30
 * days), which is what you want for "what happened recently". Presets from the shared
 * calendar picker (this week, last week Mon-Sun, ...) are converted to a custom range.
 */
import type { DateRangePreset } from '../../components/common/DateRangePicker';

export type ChatRangePreset = 'all' | 'last_week' | 'last_month' | 'last_3_months' | 'custom';

export interface ChatDateRange {
  preset: ChatRangePreset;
  /** ISO date (YYYY-MM-DD), only for 'custom' */
  start: string | null;
  end: string | null;
}

export const ALL_TIME: ChatDateRange = { preset: 'all', start: null, end: null };

export const CHAT_RANGE_CHIPS: { preset: ChatRangePreset; label: string; hint: string }[] = [
  { preset: 'all', label: 'All time', hint: 'No date limit' },
  { preset: 'last_week', label: 'Last week', hint: 'Notes from the past 7 days' },
  { preset: 'last_month', label: 'Last month', hint: 'Notes from the past 30 days' },
  { preset: 'last_3_months', label: 'Last 3 months', hint: 'Notes from the past 90 days' },
];

const ROLLING_DAYS: Partial<Record<ChatRangePreset, number>> = {
  last_week: 7,
  last_month: 30,
  last_3_months: 90,
};

const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
const endOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate(), 23, 59, 59, 999);

const toIsoDate = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

const parseIsoDate = (value: string) => {
  const [y, m, d] = value.split('-').map(Number);
  return new Date(y, m - 1, d);
};

/** Inclusive bounds of a range, or null when the range does not limit anything. */
export function resolveChatRange(
  range: ChatDateRange,
  now: Date = new Date()
): { from: Date; to: Date } | null {
  if (range.preset === 'custom') {
    if (!range.start || !range.end) return null;
    return { from: startOfDay(parseIsoDate(range.start)), to: endOfDay(parseIsoDate(range.end)) };
  }
  const days = ROLLING_DAYS[range.preset];
  if (!days) return null;
  // The window includes today: 7 days = today and the 6 days before.
  const from = startOfDay(now);
  from.setDate(from.getDate() - (days - 1));
  return { from, to: endOfDay(now) };
}

export function isRangeActive(range: ChatDateRange): boolean {
  return resolveChatRange(range) !== null;
}

/** Notes dated inside the range; every note when the range does not limit anything. A note's date is its
 * meeting date (due_date) when it has one, else when it was created: an imported or synced note about a May
 * meeting belongs to May, not to the day it was imported. */
export function filterNotesByRange<T extends { created_at: string; due_date?: string | null }>(
  notes: T[],
  range: ChatDateRange,
  now: Date = new Date()
): T[] {
  const bounds = resolveChatRange(range, now);
  if (!bounds) return notes;
  return notes.filter((note) => {
    const day = note.due_date ? parseIsoDate(note.due_date.slice(0, 10)) : new Date(note.created_at);
    return day >= bounds.from && day <= bounds.to;
  });
}

/** Turn a preset of the shared calendar picker into an explicit custom range. */
export function rangeFromPickerPreset(
  preset: DateRangePreset,
  custom: { start: string | null; end: string | null },
  now: Date = new Date()
): ChatDateRange {
  if (preset === 'custom') {
    return custom.start && custom.end
      ? { preset: 'custom', start: custom.start, end: custom.end }
      : ALL_TIME;
  }
  const today = startOfDay(now);
  // Weeks run Monday to Sunday, like the picker.
  const daysFromMonday = (today.getDay() + 6) % 7;
  const monday = new Date(today);
  monday.setDate(today.getDate() - daysFromMonday);
  switch (preset) {
    case 'this_week': {
      const sunday = new Date(monday);
      sunday.setDate(monday.getDate() + 6);
      return { preset: 'custom', start: toIsoDate(monday), end: toIsoDate(sunday) };
    }
    case 'last_week': {
      const lastMonday = new Date(monday);
      lastMonday.setDate(monday.getDate() - 7);
      const lastSunday = new Date(lastMonday);
      lastSunday.setDate(lastMonday.getDate() + 6);
      return { preset: 'custom', start: toIsoDate(lastMonday), end: toIsoDate(lastSunday) };
    }
    case 'this_month':
      return {
        preset: 'custom',
        start: toIsoDate(new Date(today.getFullYear(), today.getMonth(), 1)),
        end: toIsoDate(new Date(today.getFullYear(), today.getMonth() + 1, 0)),
      };
    case 'this_year':
      return {
        preset: 'custom',
        start: toIsoDate(new Date(today.getFullYear(), 0, 1)),
        end: toIsoDate(new Date(today.getFullYear(), 11, 31)),
      };
    default:
      return ALL_TIME;
  }
}
