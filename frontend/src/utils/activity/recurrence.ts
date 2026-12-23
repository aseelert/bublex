/** Words and dates of a recurring activity. Dates are plain `YYYY-MM-DD` days. */
import type { Rhythm } from '../../services/api/recurring-activities.api';

export const RHYTHMS: Array<{ value: Rhythm; label: string }> = [
  { value: 'daily', label: 'Every day' },
  { value: 'weekly', label: 'Every week' },
  { value: 'biweekly', label: 'Every two weeks' },
  { value: 'monthly', label: 'Every month' },
  { value: 'quarterly', label: 'Every three months' },
];

export const isMonthly = (rhythm: Rhythm) => rhythm === 'monthly' || rhythm === 'quarterly';

export const dayOfMonth = (day: string) => Number(day.slice(8, 10));

const ordinal = (n: number) => {
  const teen = n % 100 >= 11 && n % 100 <= 13;
  return `${n}${teen ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] ?? 'th'}`;
};

/** "Every week on Tuesday", "Every month on the 31st (or the last day)". */
export function describeRhythm(rhythm: Rhythm, next: string, day?: number | null): string {
  const label = RHYTHMS.find((r) => r.value === rhythm)?.label ?? rhythm;
  if (rhythm === 'daily') return label;
  if (!isMonthly(rhythm)) {
    return `${label} on ${new Date(`${next}T12:00:00Z`).toLocaleDateString('en-GB', { weekday: 'long', timeZone: 'UTC' })}`;
  }
  const date = day || dayOfMonth(next);
  return `${label} on the ${ordinal(date)}${date > 28 ? ' (or the last day)' : ''}`;
}

/** The day after `now` in the user's time zone: today's activity is written by hand, the template takes over after that. */
export function tomorrow(now: Date = new Date()): string {
  const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
