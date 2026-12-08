import { describe, expect, it } from 'vitest';
import { scrollCue, scrollStep } from './boardScroll';

describe('scrollCue', () => {
  it('shows only the right cue at the start of a wide board', () => {
    expect(scrollCue(0, 1000, 1800)).toEqual({ left: false, right: true });
  });
  it('shows both cues in the middle', () => {
    expect(scrollCue(300, 1000, 1800)).toEqual({ left: true, right: true });
  });
  it('shows only the left cue at the end, with fractional positions', () => {
    expect(scrollCue(799.5, 1000, 1800)).toEqual({ left: true, right: false });
  });
  it('shows nothing when everything fits', () => {
    expect(scrollCue(0, 1000, 1000)).toEqual({ left: false, right: false });
  });
});

describe('scrollStep', () => {
  it('is 80 percent of the width but never tiny', () => {
    expect(scrollStep(1000)).toBe(800);
    expect(scrollStep(100)).toBe(160);
  });
});
