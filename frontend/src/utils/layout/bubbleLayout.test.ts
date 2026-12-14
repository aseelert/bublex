import { beforeEach, describe, expect, it, vi } from 'vitest';
import { applyAppearance, getMode } from './layoutManager';
import { packBubbles } from '../../components/layouts/bubble/packBubbles';

// An in-memory localStorage, so the test does not depend on the runtime's storage.
const store = new Map<string, string>();
vi.stubGlobal('localStorage', {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => void store.set(k, String(v)),
  removeItem: (k: string) => void store.delete(k),
  clear: () => store.clear(),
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
    expect(getMode()).toBe('system');
    localStorage.setItem('app-mode-bubble', 'light');
    expect(getMode()).toBe('light');
  });

  it('always renders the Bubble layout and sets dark mode on <html>', () => {
    applyAppearance('dark');
    expect(document.documentElement.getAttribute('data-layout')).toBe('bubble');
    expect(document.documentElement.getAttribute('data-mode')).toBe('dark');
    applyAppearance('light');
    expect(document.documentElement.getAttribute('data-mode')).toBeNull();
    expect(document.documentElement.getAttribute('data-chrome')).toBeNull();
  });
});
