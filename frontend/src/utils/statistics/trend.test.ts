import { describe, expect, it } from 'vitest';
import { changeTone, deltaColorClass, growthLabel, growthSentence } from './trend';

describe('growthLabel', () => {
  it('says new when the account had nothing before', () => {
    expect(growthLabel(0, 14, 14)).toBe('new');
  });
  it('signs positive and keeps negative and zero', () => {
    expect(growthLabel(3, 9, 6)).toBe('+6');
    expect(growthLabel(9, 3, -6)).toBe('-6');
    expect(growthLabel(0, 0, 0)).toBe('0');
  });
});

describe('changeTone', () => {
  it('maps the sign', () => {
    expect(changeTone(2)).toBe('up');
    expect(changeTone(-2)).toBe('down');
    expect(changeTone(0)).toBe('flat');
  });
});

describe('deltaColorClass', () => {
  it('is neutral for counts, up or down', () => {
    expect(deltaColorClass(-40)).toBe('text-apple-gray-500');
    expect(deltaColorClass(40)).toBe('text-apple-gray-500');
  });
  it('is neutral for nothing to compare or no change', () => {
    expect(deltaColorClass(null, 'down')).toBe('text-apple-gray-500');
    expect(deltaColorClass(0, 'down')).toBe('text-apple-gray-500');
  });
  it('colours only metrics with a good direction', () => {
    expect(deltaColorClass(-3, 'down')).toBe('text-success');
    expect(deltaColorClass(3, 'down')).toBe('text-error');
    expect(deltaColorClass(3, 'up')).toBe('text-success');
  });
});

describe('growthSentence', () => {
  it('handles a zero baseline', () => {
    expect(growthSentence(0, 14)).toBe('new, 14 notes');
    expect(growthSentence(3, 9)).toBe('3 → 9 notes');
  });
});
