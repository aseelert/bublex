import { describe, expect, it } from 'vitest';
import { presetOf, presetPeriod } from './reportPeriod';

const sunday = new Date(2026, 2, 1, 23, 30); // 01.03.2026

describe('periods of the manager report', () => {
  it.each([
    ['this_week', '2026-02-23', '2026-03-01'],
    ['last_week', '2026-02-16', '2026-02-22'],
    ['this_month', '2026-03-01', '2026-03-31'],
    ['this_year', '2026-01-01', '2026-12-31'],
    ['all', '2020-01-01', '2026-03-01'],
  ] as const)('%s', (preset, start, end) => {
    expect(presetPeriod(preset, sunday)).toEqual({ start, end });
    expect(presetOf({ start, end }, sunday)).toBe(preset);
  });

  it('calls any other range custom', () => {
    expect(presetOf({ start: '2026-02-20', end: '2026-03-01' }, sunday)).toBe('custom');
  });
});
