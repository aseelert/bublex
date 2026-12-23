// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { describeRhythm, tomorrow } from './recurrence';

describe('recurring activities', () => {
  it('says the rhythm in words', () => {
    expect(describeRhythm('daily', '2026-12-29')).toBe('Every day');
    expect(describeRhythm('weekly', '2026-12-29')).toBe('Every week on Tuesday');
    expect(describeRhythm('monthly', '2026-12-22')).toBe('Every month on the 22nd');
    expect(describeRhythm('quarterly', '2026-12-11')).toBe('Every three months on the 11th');
  });
  it('keeps the chosen day in a month that is too short for it', () => {
    expect(describeRhythm('monthly', '2027-02-28', 31)).toBe('Every month on the 31st (or the last day)');
  });
  it('starts tomorrow, also over the end of a year', () => {
    expect(tomorrow(new Date(2026, 11, 31, 23, 30))).toBe('2027-01-01');
  });
});
