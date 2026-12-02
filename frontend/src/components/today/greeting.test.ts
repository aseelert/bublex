import { describe, expect, it } from 'vitest';
import { greeting } from './TodayPage';

describe('greeting', () => {
  it('follows the time of day', () => {
    expect(greeting(3)).toBe('Good evening');
    expect(greeting(8)).toBe('Good morning');
    expect(greeting(13)).toBe('Good afternoon');
    expect(greeting(20)).toBe('Good evening');
  });
});
