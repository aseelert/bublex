import { describe, expect, it } from 'vitest';
import { packBubbles, settleDrop } from './packBubbles';

const overlaps = (b: ReturnType<typeof packBubbles>, gap: number) =>
  b.some((p, i) => b.some((q, j) => j > i && Math.hypot(p.x - q.x, p.y - q.y) < p.r + q.r + gap - 0.01));

describe('packBubbles', () => {
  it('places circles without overlap, keeping the gap', () => {
    const items = Array.from({ length: 18 }, (_, i) => ({ id: i, value: 20 - i }));
    const b = packBubbles(items, 900, 300, 14);
    expect(b.length).toBeGreaterThan(12);
    expect(overlaps(b, 14)).toBe(false);
  });

  it('gathers items with the same anchor on their side of the box', () => {
    const items = [
      ...Array.from({ length: 5 }, (_, i) => ({ id: i, value: 5, anchor: 0.15 })),
      ...Array.from({ length: 5 }, (_, i) => ({ id: 10 + i, value: 5, anchor: 0.85 })),
    ];
    const b = packBubbles(items, 2400, 300, 10);
    const left = b.filter((p) => p.id < 10), right = b.filter((p) => p.id >= 10);
    const avg = (l: typeof b) => l.reduce((s, p) => s + p.x, 0) / l.length;
    expect(avg(left)).toBeLessThan(avg(right) - 300);
    expect(overlaps(b, 10)).toBe(false);
  });

  it('keeps one cluster: no wide hole between the groups', () => {
    const items = Array.from({ length: 16 }, (_, i) => ({ id: i, value: 3 + (i % 5), anchor: [0.14, 0.34, 0.62, 0.9][i % 4] }));
    const b = packBubbles(items, 1200, 320, 14).sort((p, q) => p.x - q.x);
    const holes = b.slice(1).map((p, i) => (p.x - p.r) - (b[i].x + b[i].r));
    expect(Math.max(...holes)).toBeLessThan(120);
  });

  it('settles a dropped bubble on the nearest free spot', () => {
    const others = [{ id: 1, x: 100, y: 100, r: 40 }];
    expect(settleDrop({ x: 300, y: 100, r: 30 }, others, 600, 300, 10)).toEqual({ x: 300, y: 100 });
    const p = settleDrop({ x: 110, y: 100, r: 30 }, others, 600, 300, 10);
    expect(Math.hypot(p.x - 100, p.y - 100)).toBeGreaterThanOrEqual(80);
    expect(p.x).toBeGreaterThanOrEqual(30);
  });
});
