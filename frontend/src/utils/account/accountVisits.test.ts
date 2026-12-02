import { describe, expect, it } from 'vitest';
import { daysAway, lastVisit, readVisits, recordVisit, shortDate, shouldShowSinceCard, VISITS_KEY } from './accountVisits';

const memory = (initial?: string) => {
  const data: Record<string, string> = initial ? { [VISITS_KEY]: initial } : {};
  return { getItem: (k: string) => data[k] ?? null, setItem: (k: string, v: string) => { data[k] = v; }, data };
};
const NOW = new Date('2026-12-01T10:00:00Z');

describe('accountVisits', () => {
  it('shows nothing on a first visit', () => {
    expect(shouldShowSinceCard(null, NOW)).toBe(false);
    expect(shouldShowSinceCard('garbage', NOW)).toBe(false);
  });
  it('shows from 3 full days away', () => {
    expect(shouldShowSinceCard('2026-11-28T10:00:00Z', NOW)).toBe(true);
    expect(shouldShowSinceCard('2026-11-28T10:00:01Z', NOW)).toBe(false);
    expect(shouldShowSinceCard('2026-11-30T10:00:00Z', NOW)).toBe(false);
    expect(daysAway('2026-11-21T10:00:00Z', NOW)).toBe(10);
  });
  it('stores a visit per account without touching others', () => {
    const s = memory(JSON.stringify({ '1': '2026-11-01T00:00:00.000Z' }));
    recordVisit(2, NOW, s);
    expect(readVisits(s)).toEqual({ '1': '2026-11-01T00:00:00.000Z', '2': NOW.toISOString() });
    expect(lastVisit(2, s)).toBe(NOW.toISOString());
    expect(lastVisit(3, s)).toBeNull();
  });
  it('survives broken storage', () => {
    expect(readVisits(memory('{not json'))).toEqual({});
    expect(readVisits(memory('[1,2]'))).toEqual({});
  });
  it('formats the card date', () => {
    expect(shortDate('2026-11-24T12:00:00')).toBe('24.11.');
    expect(shortDate(null)).toBe('');
  });
});
