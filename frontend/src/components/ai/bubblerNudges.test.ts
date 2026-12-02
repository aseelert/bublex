import { describe, expect, it } from 'vitest';
import { NUDGE_LINES, pickLine, pickMove, randomBetween, shouldStayQuiet, QUIET_AFTER_INPUT_MS } from './bubblerNudges';

describe('Bubbler nudges', () => {
  it('never repeats the last line', () => {
    for (let i = 0; i < 50; i++) {
      const last = NUDGE_LINES[i % NUDGE_LINES.length];
      expect(pickLine(last, Math.random)).not.toBe(last);
    }
  });
  it('picks a known move and stays within the time range', () => {
    expect(['nudge-left', 'nudge-up', 'jump', 'freeze', 'wobble']).toContain(pickMove(() => 0.99));
    expect(randomBetween([10, 20], () => 0)).toBe(10);
    expect(randomBetween([10, 20], () => 1)).toBe(20);
  });
  it('stays quiet while typing, in dialogs, in the background or right after input', () => {
    const base = { now: 100_000, lastInputAt: 0, hidden: false, dialogOpen: false, typing: false };
    expect(shouldStayQuiet(base)).toBe(false);
    expect(shouldStayQuiet({ ...base, typing: true })).toBe(true);
    expect(shouldStayQuiet({ ...base, dialogOpen: true })).toBe(true);
    expect(shouldStayQuiet({ ...base, hidden: true })).toBe(true);
    expect(shouldStayQuiet({ ...base, lastInputAt: base.now - QUIET_AFTER_INPUT_MS + 1 })).toBe(true);
  });
});
