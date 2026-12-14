/**
 * Lays out circles whose area follows a value inside a box, without overlaps:
 * the largest first, each at the free spot closest to the centre (searched on a
 * fine grid). A circle that does not fit is shrunk step by step, down to a
 * minimum; one that still does not fit is left out. Deterministic, so the
 * account bubbles do not jump between renders.
 *
 * `anchor` (0..1, optional) is where across the box an item wants to sit: items with the same anchor
 * gather there, so the cloud reads as loose groups (Home: at risk left, then watch, good, snoozed).
 */
export interface PackedBubble { id: number; x: number; y: number; r: number }

export function packBubbles(items: Array<{ id: number; value: number; anchor?: number }>, width: number, height: number, gap = 6): PackedBubble[] {
  if (items.length === 0) return [];
  const sorted = [...items].sort((a, b) => b.value - a.value);
  const maxV = sorted[0].value || 1;
  const rMax = Math.min(height / 2 - 4, 80);
  const rMin = 20;
  const placed: PackedBubble[] = [];
  const cx = width / 2, cy = height / 2;
  const step = 4;

  const fits = (x: number, y: number, r: number) =>
    x - r >= 0 && x + r <= width && y - r >= 0 && y + r <= height &&
    placed.every((p) => Math.hypot(p.x - x, p.y - y) >= p.r + r + gap);

  for (const it of sorted) {
    const ax = it.anchor === undefined ? cx : width * Math.min(1, Math.max(0, it.anchor));
    let r = Math.max(rMin, rMax * Math.sqrt(Math.max(it.value, 0) / maxV));
    for (;;) {
      let best: { x: number; y: number; d: number } | null = null;
      for (let y = r; y <= height - r; y += step) {
        for (let x = r; x <= width - r; x += step) {
          // flatten the distance to the box's aspect, so bubbles spread sideways
          const d = (it.anchor === undefined ? 0.3 : 5) * ((x - ax) / width) ** 2 + ((y - cy) / height) ** 2;
          if (best && d >= best.d) continue;
          if (fits(x, y, r)) best = { x, y, d };
        }
      }
      if (best) { placed.push({ id: it.id, x: best.x, y: best.y, r }); break; }
      if (r <= rMin) break;
      r = Math.max(rMin, r * 0.85);
    }
  }
  return placed;
}
