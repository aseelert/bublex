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
}

export function anchorPanel(btn: HTMLElement): PanelPos {
  const r = btn.getBoundingClientRect();
  const dock = btn.closest('[data-bubble-dock]');
  if (dock) {
    // At phone width the dock is a bar at the bottom: the panel opens above it.
    if (window.innerWidth <= PHONE_MAX) return { left: 12, right: 12, bottom: window.innerHeight - dock.getBoundingClientRect().top + 8 };
    const left = r.right + 14;
    // Lower buttons open upwards so the panel stays on screen.
    if (r.top > window.innerHeight / 2) return { left, bottom: Math.max(12, window.innerHeight - r.bottom) };
    return { left, top: Math.max(12, r.top) };
  }
  return { top: r.bottom + 8, right: window.innerWidth - r.right };
}
