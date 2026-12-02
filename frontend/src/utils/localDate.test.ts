import { describe, expect, it } from 'vitest';
import { localDate } from './localDate';

describe('localDate', () => {
  it('gives the local calendar day, also just after midnight', () => {
    expect(localDate(new Date(2026, 9, 17, 0, 5))).toBe('2026-10-17');
    expect(localDate(new Date(2026, 0, 1, 23, 59))).toBe('2026-01-01');
  });
});
