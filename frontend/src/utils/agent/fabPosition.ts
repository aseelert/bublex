import { appStorage } from '../storage';
/**
 * Where the "My AI Bubbler" button sits on the right edge (Bubble layout)
 * =====================================================================
 *
 * The round launcher can be dragged up and down the right edge. Its place is kept as the
 * distance from the bottom of the window (px), stored in localStorage, and clamped so the
 * button never leaves the window when the window gets smaller.
 *
 * The open panel follows the button: when the button is in the lower half the panel opens
 * above it (as in the mockup), in the upper half it opens below it. The layout publishes the
 * place as CSS variables on <html> (see `applyFabPosition`), which assistant.css reads.
 */

export const FAB_KEY = 'bublex.agent.fabBottom';
/** Mockup default: 20px from the bottom edge. */
export const FAB_DEFAULT_BOTTOM = 20;
export const FAB_SIZE = 56;
/** Keep this much room to the top and bottom window edges. */
export const FAB_MARGIN = 12;
/** Pointer travel (px) before a press counts as a drag and not as a click. */
export const DRAG_THRESHOLD = 4;
/** Step for Alt+Arrow keys. */
export const KEY_STEP = 40;

/** Keep the button inside the window. */
export function clampFabBottom(bottom: number, viewportHeight: number): number {
  const max = Math.max(FAB_MARGIN, viewportHeight - FAB_SIZE - FAB_MARGIN);
  if (!Number.isFinite(bottom)) return FAB_DEFAULT_BOTTOM;
  return Math.round(Math.min(max, Math.max(FAB_MARGIN, bottom)));
}

export function loadFabBottom(): number {
  try {
    const raw = appStorage.getItem(FAB_KEY);
    const value = raw === null ? NaN : Number(raw);
    return Number.isFinite(value) ? value : FAB_DEFAULT_BOTTOM;
  } catch {
    return FAB_DEFAULT_BOTTOM;
  }
}

export function saveFabBottom(bottom: number) {
  try {
    if (bottom === FAB_DEFAULT_BOTTOM) appStorage.removeItem(FAB_KEY);
    else appStorage.setItem(FAB_KEY, String(Math.round(bottom)));
  } catch {
    /* storage unavailable: the place is kept for this visit only */
  }
}

/** True when the button sits in the upper half of the window (the panel then opens below it). */
export function fabInUpperHalf(bottom: number, viewportHeight: number): boolean {
  return bottom + FAB_SIZE / 2 > viewportHeight / 2;
}

/** Publish the place for the CSS (panel placement) and for anything else that anchors to the button. */
export function applyFabPosition(bottom: number, viewportHeight: number, root: HTMLElement = document.documentElement) {
  const top = Math.max(0, viewportHeight - bottom - FAB_SIZE);
  root.style.setProperty('--bx-fab-bottom', `${bottom}px`);
  root.style.setProperty('--bx-fab-top', `${top}px`);
  root.setAttribute('data-fab-half', fabInUpperHalf(bottom, viewportHeight) ? 'top' : 'bottom');
}
