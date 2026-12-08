/**
 * Width of the Insights column (Insights layout), remembered per browser or Mac app window.
 * The key is versioned so a later change of the format never reads a stale value.
 */
export const RAIL_WIDTH_KEY = 'bublex.insightsRailWidth.v1';
export const RAIL_MIN = 260;
export const RAIL_MAX = 520;
export const RAIL_DEFAULT = 320;

export function clampRailWidth(width: number): number {
  if (!Number.isFinite(width)) return RAIL_DEFAULT;
  return Math.min(RAIL_MAX, Math.max(RAIL_MIN, Math.round(width)));
}

export function readRailWidth(storage: Pick<Storage, 'getItem'> | null): number {
  try {
    const raw = storage?.getItem(RAIL_WIDTH_KEY);
    if (!raw) return RAIL_DEFAULT;
    const parsed = JSON.parse(raw) as { v?: number; width?: number };
    return parsed.v === 1 && typeof parsed.width === 'number' ? clampRailWidth(parsed.width) : RAIL_DEFAULT;
  } catch {
    return RAIL_DEFAULT;
  }
}

export function writeRailWidth(storage: Pick<Storage, 'setItem'> | null, width: number): void {
  try {
    storage?.setItem(RAIL_WIDTH_KEY, JSON.stringify({ v: 1, width: clampRailWidth(width) }));
  } catch { /* storage full or blocked: the width is just not remembered */ }
}
