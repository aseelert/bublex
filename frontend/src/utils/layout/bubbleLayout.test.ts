import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getLayout, getMode, LAYOUTS } from './layoutManager';
import { packBubbles } from '../../components/layouts/bubble/packBubbles';

// An in-memory localStorage, so the test does not depend on the runtime's storage.
const store = new Map<string, string>();
vi.stubGlobal('localStorage', {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => void store.set(k, String(v)),
  removeItem: (k: string) => void store.delete(k),
  clear: () => store.clear(),
});

describe('Bubble replaces Bento', () => {
  beforeEach(() => store.clear());

  it('offers Bubble (the default) and Insights only', () => {
    expect(LAYOUTS.map((l) => l.id)).toEqual(['bubble', 'insights']);
  });

  it('opens in Bubble when nothing is saved, and keeps a saved Insights choice', () => {
    expect(getLayout()).toBe('bubble');
    localStorage.setItem('app-layout', 'insights');
    expect(getLayout()).toBe('insights');
  });

  it('moves a saved Bento choice to Bubble and keeps its appearance', () => {
    localStorage.setItem('app-layout', 'bento');
    localStorage.setItem('app-mode-bento', 'dark');
    expect(getLayout()).toBe('bubble');
    expect(localStorage.getItem('app-layout')).toBe('bubble');
    expect(getMode('bubble')).toBe('dark');
  });

  it('keeps an appearance already chosen for Bubble', () => {
    localStorage.setItem('app-layout', 'bento');
    localStorage.setItem('app-mode-bento', 'dark');
    localStorage.setItem('app-mode-bubble', 'light');
    getLayout();
    expect(getMode('bubble')).toBe('light');
  });

  it('falls back to Bubble for unknown values', () => {
    localStorage.setItem('app-layout', 'editorial');
    expect(getLayout()).toBe('bubble');
  });
});

describe('packBubbles', () => {
  it('places circles inside the box without overlaps, biggest value = biggest circle', () => {
    const items = Array.from({ length: 12 }, (_, i) => ({ id: i + 1, value: 30 - i * 2 }));
    const out = packBubbles(items, 760, 250);
    expect(out.length).toBeGreaterThan(8);
    for (const b of out) {
      expect(b.x - b.r).toBeGreaterThanOrEqual(0);
      expect(b.x + b.r).toBeLessThanOrEqual(760);
      expect(b.y - b.r).toBeGreaterThanOrEqual(0);
      expect(b.y + b.r).toBeLessThanOrEqual(250);
    }
    for (let i = 0; i < out.length; i++)
      for (let j = i + 1; j < out.length; j++)
        expect(Math.hypot(out[i].x - out[j].x, out[i].y - out[j].y)).toBeGreaterThanOrEqual(out[i].r + out[j].r);
    expect(out.find((b) => b.id === 1)!.r).toBeGreaterThan(out.find((b) => b.id === 12)?.r ?? 0);
  });

  it('returns nothing for no items', () => {
    expect(packBubbles([], 100, 100)).toEqual([]);
  });
});

describe('appearance default', () => {
  beforeEach(() => store.clear());

  it('follows the OS until a choice is saved, then keeps the choice', () => {
    expect(getMode('bubble')).toBe('system');
    expect(getMode('insights')).toBe('system');
    localStorage.setItem('app-mode-bubble', 'light');
    expect(getMode('bubble')).toBe('light');
  });
});
