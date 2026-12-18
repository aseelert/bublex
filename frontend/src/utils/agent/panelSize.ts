import { getJSON, removeKey, setJSON } from '../storage';
/**
 * Size of the AI Bubbler panel set by dragging its edge (Bubble layout)
 * ====================================================================
 *
 * The panel floats at the right edge, above (or below) the round launcher. Its size comes from the
 * size button (compact, wide, full); dragging the left edge or the free top/bottom edge sets a custom
 * width or height on top of that, which is kept per device in localStorage. A broken or old stored
 * value is ignored (the preset size applies). The applied size is clamped to the window each time,
 * so a size saved on a big screen never pushes the panel out of a smaller one; the stored value stays.
 */

export const PANEL_SIZE_KEY = 'bublex.agent.panelSize';
export const ACCOUNT_PANEL_SIZE_KEY = 'bublex.agent.account.panelSize';
export type PanelSizeKey = typeof PANEL_SIZE_KEY | typeof ACCOUNT_PANEL_SIZE_KEY;

export interface PanelSize {
  /** Custom width in px; absent = the width of the size preset. */
  w?: number;
  /** Custom height in px; absent = the height of the size preset. */
  h?: number;
}

export const PANEL_MIN_W = 320;
export const PANEL_MIN_H = 320;
/** The panel never gets wider than this share of the window. */
export const PANEL_MAX_SHARE = 0.7;
/** Width of the dock on the left (--bx-dock: 76 px, 176 px with labels). */
export const DOCK_WIDTH = 76;
/** Air on each side of the panel: 20 px to the right window edge and 20 px to the dock. */
export const SIDE_MARGINS = 40;
/** Keep this much room to the window edge the panel grows towards (matches assistant.css). */
export const EDGE_MARGIN = 22;
/** Arrow key step, and the step with Shift. */
export const KEY_STEP = 16;
export const KEY_STEP_BIG = 64;

/** Largest width for this window: 70 % of it, and never under the dock. */
export function maxPanelWidth(viewportWidth: number, dockWidth = DOCK_WIDTH): number {
  const limit = Math.min(viewportWidth * PANEL_MAX_SHARE, viewportWidth - dockWidth - SIDE_MARGINS);
  return Math.max(PANEL_MIN_W, Math.floor(limit));
}

export function clampPanelWidth(width: number, viewportWidth: number, dockWidth = DOCK_WIDTH): number {
  return Math.round(Math.min(maxPanelWidth(viewportWidth, dockWidth), Math.max(PANEL_MIN_W, width)));
}

/**
 * Largest height: the room between the edge the panel is anchored to and the opposite window edge.
 * `anchorEdge` is the y of the fixed edge (the bottom edge when the panel opens above the button, the
 * top edge when it opens below it); `reserveBottom` keeps the service chip free when the panel grows down.
 */
export function maxPanelHeight(viewportHeight: number, grows: 'up' | 'down', anchorEdge: number, reserveBottom = 0): number {
  const room = grows === 'up' ? anchorEdge - EDGE_MARGIN : viewportHeight - anchorEdge - EDGE_MARGIN - reserveBottom;
  return Math.max(PANEL_MIN_H, Math.floor(room));
}

export function clampPanelHeight(height: number, maxHeight: number): number {
  return Math.round(Math.min(Math.max(PANEL_MIN_H, maxHeight), Math.max(PANEL_MIN_H, height)));
}

const validDim = (v: unknown): number | undefined =>
  typeof v === 'number' && Number.isFinite(v) && v >= 100 && v <= 10000 ? Math.round(v) : undefined;

/** Read a stored size; anything broken counts as "no custom size". */
export function parsePanelSize(raw: unknown): PanelSize {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const r = raw as Record<string, unknown>;
  const out: PanelSize = {};
  const w = validDim(r.w);
  const h = validDim(r.h);
  if (w !== undefined) out.w = w;
  if (h !== undefined) out.h = h;
  return out;
}

export function loadPanelSize(key: PanelSizeKey): PanelSize {
  return parsePanelSize(getJSON<unknown>(key, null));
}

export function savePanelSize(key: PanelSizeKey, size: PanelSize): void {
  const clean = parsePanelSize(size);
  if (clean.w === undefined && clean.h === undefined) removeKey(key);
  else setJSON(key, clean);
}

/**
 * Keyboard step for a separator. `grow` names the key that makes the panel bigger (ArrowLeft for the
 * left edge, ArrowUp for the top edge, ArrowDown for the bottom edge). Returns the new size, or null
 * when the key does nothing here.
 */
export function keyResize(key: string, shift: boolean, current: number, min: number, max: number, grow: string, shrink: string): number | null {
  const step = shift ? KEY_STEP_BIG : KEY_STEP;
  if (key === grow) return Math.min(max, current + step);
  if (key === shrink) return Math.max(min, current - step);
  if (key === 'Home') return min;
  if (key === 'End') return max;
  return null;
}
