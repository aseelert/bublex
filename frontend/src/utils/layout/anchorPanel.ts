import { PHONE_MAX } from './phonePane';

/**
 * Where a header popup (notifications, filters, workspace) opens, next to the
 * button that opened it. In the top bar it drops down, right-aligned with the
 * button. In the Bubble dock (a vertical bar on the left) it opens to the right
 * of the button, kept inside the window.
 */
export interface PanelPos {
  top?: number;
  right?: number;
  left?: number;
  bottom?: number;
  maxHeight?: string;
}

/** Room between the anchored side and the other edge of the window; the panel scrolls inside. */
const fit = (offset: number) => `min(620px, ${Math.round(window.innerHeight - offset - 12)}px)`;

export function anchorPanel(btn: HTMLElement): PanelPos {
  const r = btn.getBoundingClientRect();
  const dock = btn.closest('[data-bubble-dock]');
  if (dock) {
    // At phone width the dock is a bar at the bottom: the panel opens above it.
    if (window.innerWidth <= PHONE_MAX) {
      const bottom = window.innerHeight - dock.getBoundingClientRect().top + 8;
      return { left: 12, right: 12, bottom, maxHeight: fit(bottom) };
    }
    const left = r.right + 14;
    // Lower buttons open upwards so the panel stays on screen.
    if (r.top > window.innerHeight / 2) {
      const bottom = Math.max(12, window.innerHeight - r.bottom);
      return { left, bottom, maxHeight: fit(bottom) };
    }
    const top = Math.max(12, r.top);
    return { left, top, maxHeight: fit(top) };
  }
  return { top: r.bottom + 8, right: window.innerWidth - r.right };
}
