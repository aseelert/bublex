import { describe, expect, it } from 'vitest';
import { packBubbles } from './packBubbles';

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
    expect(avg(left)).toBeLessThan(900);
    expect(avg(right)).toBeGreaterThan(1500);
    expect(overlaps(b, 10)).toBe(false);
  });
});
