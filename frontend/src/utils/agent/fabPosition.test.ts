import { describe, expect, it } from 'vitest';
import { FAB_DEFAULT_BOTTOM, FAB_MARGIN, FAB_SIZE, clampFabBottom, fabInUpperHalf } from './fabPosition';

describe('clampFabBottom', () => {
  it('keeps a place inside the window', () => {
    expect(clampFabBottom(300, 900)).toBe(300);
  });
  it('stops at the bottom margin', () => {
    expect(clampFabBottom(-50, 900)).toBe(FAB_MARGIN);
  });
  it('stops below the top edge', () => {
    expect(clampFabBottom(5000, 900)).toBe(900 - FAB_SIZE - FAB_MARGIN);
  });
  it('falls back to the default for nonsense', () => {
    expect(clampFabBottom(Number.NaN, 900)).toBe(FAB_DEFAULT_BOTTOM);
  });
  it('pulls a stored place back in when the window got smaller', () => {
    expect(clampFabBottom(700, 500)).toBe(500 - FAB_SIZE - FAB_MARGIN);
  });
});

describe('fabInUpperHalf', () => {
  it('is false near the bottom', () => {
    expect(fabInUpperHalf(20, 900)).toBe(false);
  });
  it('is true near the top', () => {
    expect(fabInUpperHalf(800, 900)).toBe(true);
  });
});
