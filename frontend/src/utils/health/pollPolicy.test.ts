// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { backoffDelay, isTabVisible } from './pollPolicy';

describe('isTabVisible', () => {
  it('pauses only while hidden', () => {
    expect(isTabVisible('hidden')).toBe(false);
    expect(isTabVisible('visible')).toBe(true);
    expect(isTabVisible(undefined)).toBe(true);
  });
});

describe('backoffDelay', () => {
  it('keeps the base delay while all is well', () => {
    expect(backoffDelay(5_000, 0, 60_000)).toBe(5_000);
  });
  it('doubles per failure and stops at the cap', () => {
    expect(backoffDelay(5_000, 1, 60_000)).toBe(10_000);
    expect(backoffDelay(5_000, 2, 60_000)).toBe(20_000);
    expect(backoffDelay(5_000, 10, 60_000)).toBe(60_000);
  });
  it('tolerates free failures at the base rate', () => {
    expect(backoffDelay(5_000, 2, 60_000, 2)).toBe(5_000);
    expect(backoffDelay(5_000, 3, 60_000, 2)).toBe(10_000);
  });
});
