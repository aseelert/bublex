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
  // bubbles grow with the box: a bigger card gets bigger bubbles (not just more empty space)
  const rMax = Math.min(height / 2 - 4, Math.max(80, Math.sqrt(width * height) / 6.5));
  const rMin = Math.max(20, rMax / 4.5);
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
          // one cluster around the centre; an anchor only leans an item towards its side of it
          const d = 0.3 * ((x - cx) / width) ** 2 + (it.anchor === undefined ? 0 : 0.9 * ((x - ax) / width) ** 2) + ((y - cy) / height) ** 2;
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

/**
 * Where a bubble dropped at (x, y) can stay: the nearest free spot inside the box that keeps `gap`
 * to every other bubble, searched in rings around the drop point. Falls back to the drop point
 * clamped into the box when nothing is free nearby.
 */
export function settleDrop(drop: { x: number; y: number; r: number }, others: PackedBubble[], width: number, height: number, gap = 6): { x: number; y: number } {
  const { r } = drop;
  const clampX = (x: number) => Math.min(width - r, Math.max(r, x));
  const clampY = (y: number) => Math.min(height - r, Math.max(r, y));
  const free = (x: number, y: number) => others.every((o) => Math.hypot(o.x - x, o.y - y) >= o.r + r + gap);
  const x0 = clampX(drop.x), y0 = clampY(drop.y);
  if (free(x0, y0)) return { x: x0, y: y0 };
  for (let dist = 6; dist <= Math.max(width, height); dist += 6) {
    const steps = Math.max(12, Math.round(dist / 4));
    for (let k = 0; k < steps; k += 1) {
      const a = (k / steps) * Math.PI * 2;
      const x = clampX(x0 + Math.cos(a) * dist), y = clampY(y0 + Math.sin(a) * dist);
      if (free(x, y)) return { x, y };
    }
  }
  return { x: x0, y: y0 };
}
