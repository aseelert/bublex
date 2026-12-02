import { describe, expect, it } from 'vitest';
import { movePercent, moveSummary } from './attachmentMove';

describe('attachment move progress', () => {
  it('computes the percentage from done and failed', () => {
    expect(movePercent({ total: 0, done: 0, failed: 0 })).toBe(0);
    expect(movePercent({ total: 4, done: 1, failed: 1 })).toBe(50);
    expect(movePercent({ total: 3, done: 3, failed: 0 })).toBe(100);
    expect(movePercent(null)).toBe(0);
  });
  it('words each state', () => {
    expect(moveSummary({ state: 'running', total: 10, done: 3, failed: 1 })).toBe('Moving 4 of 10 (1 failed)');
    expect(moveSummary({ state: 'done', total: 0 })).toBe('Nothing to move.');
    expect(moveSummary({ state: 'done_with_errors', total: 3, done: 2, failed: 1 })).toContain('1 could not be moved');
    expect(moveSummary({ state: 'idle' })).toBe('');
  });
});
