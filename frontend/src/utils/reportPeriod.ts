/** The periods of the manager report: which dates a chip stands for, and which chip some dates belong to. */
import type { DateRangePreset } from '../components/common/DateRangePicker';
import { localDate } from './localDate';

export interface Period { start: string; end: string }

export const PRESETS: DateRangePreset[] = ['this_week', 'last_week', 'this_month', 'this_year', 'all'];

export function presetPeriod(preset: DateRangePreset, today = new Date()): Period {
  const y = today.getFullYear(), m = today.getMonth(), d = today.getDate();
  const monday = d - ((today.getDay() + 6) % 7); // weeks run Monday to Sunday
  const period = (start: Date, end: Date) => ({ start: localDate(start), end: localDate(end) });
  switch (preset) {
    case 'this_week': return period(new Date(y, m, monday), new Date(y, m, monday + 6));
    case 'last_week': return period(new Date(y, m, monday - 7), new Date(y, m, monday - 1));
    case 'this_month': return period(new Date(y, m, 1), new Date(y, m + 1, 0));
    case 'this_year': return period(new Date(y, 0, 1), new Date(y, 11, 31));
    default: return period(new Date(2020, 0, 1), today);
  }
}

export function presetOf({ start, end }: Period, today = new Date()): DateRangePreset {
  return PRESETS.find((preset) => {
    const p = presetPeriod(preset, today);
    return p.start === start && p.end === end;
  }) ?? 'custom';
}
