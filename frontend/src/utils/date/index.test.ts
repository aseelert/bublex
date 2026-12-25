import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  addLocalDays, daysUntilDay, dueBucket, formatDayShort, formatDueShort, formatGermanDay, parseGermanDay, parseLocalDay,
  parseServerDate, relativeDay, startOfDay, toLocalDay,
} from './index';

afterEach(() => vi.useRealTimers());

describe('parseLocalDay', () => {
  it('reads a plain day as local midnight', () => {
    const d = parseLocalDay('2026-03-01')!;
    expect([d.getFullYear(), d.getMonth(), d.getDate(), d.getHours()]).toEqual([2026, 2, 1, 0]);
  });
  it('takes the first 10 characters of an ISO timestamp', () => {
    expect(toLocalDay(parseLocalDay('2026-12-31T23:59:59Z')!)).toBe('2026-12-31');
  });
  it('rejects empty, invalid and impossible days', () => {
    expect(parseLocalDay(null)).toBeNull();
    expect(parseLocalDay('')).toBeNull();
    expect(parseLocalDay('soon')).toBeNull();
    expect(parseLocalDay('2026-02-30')).toBeNull();
    expect(parseLocalDay('2026-13-01')).toBeNull();
  });
  it('knows leap days', () => {
    expect(parseLocalDay('2028-02-29')).not.toBeNull();
    expect(parseLocalDay('2027-02-29')).toBeNull();
  });
});

describe('parseServerDate', () => {
  it('reads a zone-less timestamp as UTC', () => {
    expect(parseServerDate('2026-03-01T10:00:00').toISOString()).toBe('2026-03-01T10:00:00.000Z');
  });
  it('keeps explicit zones and plain days', () => {
    expect(parseServerDate('2026-03-01T10:00:00+02:00').toISOString()).toBe('2026-03-01T08:00:00.000Z');
    expect(parseServerDate('2026-03-01T10:00:00Z').toISOString()).toBe('2026-03-01T10:00:00.000Z');
  });
});

describe('daysUntilDay and buckets', () => {
  const today = new Date(2026, 2, 10, 23, 59);
  it('counts calendar days, not 24 hour blocks', () => {
    expect(daysUntilDay('2026-03-10', today)).toBe(0);
    expect(daysUntilDay('2026-03-11', today)).toBe(1);
    expect(daysUntilDay('2026-03-09', today)).toBe(-1);
  });
  it('is not confused by the spring and autumn clock change', () => {
    // 2026-03-29 and 2026-10-25 are the EU clock change days; the result is whole days in any zone.
    expect(daysUntilDay('2026-03-30', new Date(2026, 2, 28, 12))).toBe(2);
    expect(daysUntilDay('2026-10-26', new Date(2026, 9, 24, 0, 30))).toBe(2);
  });
  it('crosses month and year ends', () => {
    expect(daysUntilDay('2026-03-01', new Date(2026, 1, 28))).toBe(1);
    expect(daysUntilDay('2027-01-01', new Date(2026, 11, 31))).toBe(1);
  });
  it('buckets', () => {
    expect(dueBucket('2026-03-09', today)).toBe('overdue');
    expect(dueBucket('2026-03-10', today)).toBe('today');
    expect(dueBucket('2026-03-17', today)).toBe('week');
    expect(dueBucket('2026-03-18', today)).toBe('later');
    expect(dueBucket(null, today)).toBe('none');
    expect(dueBucket('garbage', today)).toBe('none');
  });
  it('words', () => {
    expect(relativeDay('2026-03-10', today)).toBe('Today');
    expect(relativeDay('2026-03-11', today)).toBe('Tomorrow');
    expect(relativeDay('2026-03-09', today)).toBe('Yesterday');
    expect(relativeDay('2026-03-14', today)).toBe('In 4 days');
    expect(relativeDay('2026-03-05', today)).toBe('5 days ago');
    expect(relativeDay(undefined, today)).toBeNull();
  });
});

describe('German day format', () => {
  it('formats DD.MM.YYYY and never ISO', () => {
    expect(formatGermanDay('2026-03-01')).toBe('01.03.2026');
    expect(formatGermanDay(new Date(2026, 11, 5))).toBe('05.12.2026');
    expect(formatGermanDay('nope')).toBe('');
    expect(formatGermanDay(null)).toBe('');
  });
  it('parses DD.MM.YYYY back and round-trips', () => {
    expect(toLocalDay(parseGermanDay('01.03.2026')!)).toBe('2026-03-01');
    expect(toLocalDay(parseGermanDay('1.3.2026')!)).toBe('2026-03-01');
    expect(formatGermanDay(parseGermanDay('29.02.2028')!)).toBe('29.02.2028');
    expect(parseGermanDay('31.04.2026')).toBeNull();
    expect(parseGermanDay('2026-03-01')).toBeNull();
    expect(parseGermanDay('')).toBeNull();
  });
});

describe('short labels', () => {
  it('omits the year only for the current year', () => {
    const now = new Date(2026, 5, 1);
    expect(formatDayShort(new Date(2026, 2, 3), now)).toBe('3 Mar');
    expect(formatDayShort(new Date(2025, 2, 3), now)).toBe('3 Mar 2025');
  });
  it('formats a due day and keeps unparsable text', () => {
    expect(formatDueShort('2026-03-05', 'en-GB')).toBe('05 Mar');
    expect(formatDueShort('', 'en-GB')).toBe('');
    expect(formatDueShort(undefined)).toBe('');
    expect(formatDueShort('tbd')).toBe('tbd');
  });
});

describe('startOfDay / toLocalDay', () => {
  it('uses the local day just after midnight', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 0, 1, 0, 5));
    expect(toLocalDay()).toBe('2026-01-01');
    expect(startOfDay().getHours()).toBe(0);
  });
});

interface ViteMeta { glob: (pattern: string, options: object) => Record<string, string> }

describe('today in the local time zone', () => {
  it('counts calendar days, also over the clock change', () => {
    expect(addLocalDays(1, new Date(2026, 2, 28, 23, 30))).toBe('2026-03-29');
    expect(addLocalDays(2, new Date(2026, 9, 24, 0, 30))).toBe('2026-10-26');
    expect(addLocalDays(-1, new Date(2027, 0, 1, 0, 5))).toBe('2026-12-31');
  });
  it('is never taken from toISOString, which gives the UTC day', () => {
    const files = (import.meta as unknown as ViteMeta).glob('../../**/*.{ts,tsx}', { query: '?raw', import: 'default', eager: true });
    const wrong = Object.entries(files)
      .filter(([name, text]) => !name.includes('.test.') && /new Date\((Date\.now\(\)[^)]*)?\)\.toISOString\(\)\.(slice\(0, ?10\)|split)/.test(text))
      .map(([name]) => name);
    expect(wrong).toEqual([]);
  });
});
