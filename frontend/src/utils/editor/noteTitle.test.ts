// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { NOTE_TITLE_MAX, clampTitle, ellipsize, titleCounterState } from './noteTitle';

describe('note title limit', () => {
  it('keeps short titles and cuts long ones at 200', () => {
    expect(clampTitle('Weekly sync')).toBe('Weekly sync');
    expect(clampTitle('x'.repeat(250))).toHaveLength(NOTE_TITLE_MAX);
    expect(clampTitle('x'.repeat(200))).toHaveLength(200);
  });
  it('counter turns warn at 180 and full at 200', () => {
    expect(titleCounterState(10)).toBe('ok');
    expect(titleCounterState(179)).toBe('ok');
    expect(titleCounterState(180)).toBe('warn');
    expect(titleCounterState(200)).toBe('full');
  });
  it('ellipsize shortens with one ellipsis character and respects the limit', () => {
    expect(ellipsize('short', 30)).toBe('short');
    const out = ellipsize('a'.repeat(50), 30);
    expect(out).toHaveLength(30);
    expect(out.endsWith('…')).toBe(true);
  });
});
