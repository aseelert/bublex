/**
 * Resize the AI Bubbler panel by dragging its edge (Bubble layout)
 * ================================================================
 * The panel floats at the right edge, so its left edge sets the width and its free edge sets the height:
 * the top edge when the panel opens above the round button, the bottom edge when it opens below it
 * (`data-fab-half="top"`). Both edges are separators: focusable, arrow keys change the size (Shift for
 * bigger steps), Home and End go to the smallest and largest size, a double-click puts that side back to
 * the size of the size button. The custom size is kept per device (utils/agent/panelSize.ts) and clamped
 * to the window whenever it changes.
 */
import { useCallback, useEffect, useState } from 'react';
import type { KeyboardEvent, PointerEvent, RefObject } from 'react';
import {
  PANEL_MIN_H, PANEL_MIN_W, clampPanelHeight, clampPanelWidth, keyResize, loadPanelSize, maxPanelHeight,
  maxPanelWidth, savePanelSize,
} from '../../utils/agent/panelSize';
import type { PanelSize, PanelSizeKey } from '../../utils/agent/panelSize';

/** Offset of the panel from the round button (assistant.css: fab + 68 px). */
const FAB_GAP = 68;

const px = (v: string, fallback: number) => {
  const n = parseFloat(v);
  return Number.isFinite(n) ? n : fallback;
};

/** Width of the dock on the left (76 px, 176 px with labels). */
function dockWidth() {
  return px(getComputedStyle(document.documentElement).getPropertyValue('--bx-dock'), 76);
}

/** Which way the height grows and where the fixed edge is, from the CSS variables of the launcher. */
function heightFrame() {
  const root = document.documentElement;
  const style = root.style;
  const vh = window.innerHeight;
  const grows: 'up' | 'down' = root.getAttribute('data-fab-half') === 'top' ? 'down' : 'up';
  const anchor = grows === 'up'
    ? vh - px(style.getPropertyValue('--bx-fab-bottom'), 20) - FAB_GAP
    : px(style.getPropertyValue('--bx-fab-top'), 20) + FAB_GAP;
  const reserve = root.hasAttribute('data-service-chip') ? px(style.getPropertyValue('--service-chip-space'), 56) : 0;
  return { grows, max: maxPanelHeight(vh, grows, anchor, reserve) };
}

export function usePanelResize(panelRef: RefObject<HTMLElement | null>, storageKey: PanelSizeKey, options: { active: boolean; allowHeight: boolean }) {
  const { active, allowHeight } = options;
  const [custom, setCustom] = useState<PanelSize>(() => loadPanelSize(storageKey));
  const [resizing, setResizing] = useState<'w' | 'h' | null>(null);
  const [measured, setMeasured] = useState({ w: 0, h: 0 });
  // Window size, launcher place and service chip: recompute the limits when any of them changes
  const [frame, setFrame] = useState(() => ({ vw: window.innerWidth, dock: dockWidth(), ...heightFrame() }));

  useEffect(() => { setCustom(loadPanelSize(storageKey)); }, [storageKey]);

  useEffect(() => {
    if (!active) return undefined;
    const update = () => {
      const next = { vw: window.innerWidth, dock: dockWidth(), ...heightFrame() };
      setFrame((cur) => (cur.vw === next.vw && cur.dock === next.dock && cur.grows === next.grows && cur.max === next.max ? cur : next));
    };
    update();
    window.addEventListener('resize', update);
    const mo = new MutationObserver(update);
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ['style', 'data-fab-half', 'data-service-chip', 'data-dock-labels'] });
    return () => { window.removeEventListener('resize', update); mo.disconnect(); };
  }, [active]);

  // The size on screen (preset or custom), for the separators' values and as the start of a key step
  useEffect(() => {
    const el = panelRef.current;
    if (!active || !el) return undefined;
    const read = () => { const r = el.getBoundingClientRect(); setMeasured({ w: Math.round(r.width), h: Math.round(r.height) }); };
    read();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const ro = new ResizeObserver(read);
    ro.observe(el);
    return () => ro.disconnect();
  }, [active, panelRef]);

  const maxW = maxPanelWidth(frame.vw, frame.dock);
  const maxH = frame.max;
  const width = custom.w !== undefined ? clampPanelWidth(custom.w, frame.vw, frame.dock) : undefined;
  const height = allowHeight && custom.h !== undefined ? clampPanelHeight(custom.h, maxH) : undefined;

  const commit = useCallback((next: PanelSize) => {
    setCustom(next);
    savePanelSize(storageKey, next);
  }, [storageKey]);

  /** Back to the size of the size button (both sides, or one). */
  const reset = useCallback((side?: 'w' | 'h') => {
    setCustom((cur) => {
      const next: PanelSize = side === 'w' ? { h: cur.h } : side === 'h' ? { w: cur.w } : {};
      savePanelSize(storageKey, next);
      return next;
    });
  }, [storageKey]);

  const startDrag = (side: 'w' | 'h') => (e: PointerEvent<HTMLDivElement>) => {
    const el = panelRef.current;
    if (!el || e.button !== 0) return;
    e.preventDefault();
    const rect = el.getBoundingClientRect();
    const start = { x: e.clientX, y: e.clientY, w: rect.width, h: rect.height, id: e.pointerId };
    const { grows, max } = heightFrame();
    const vw = window.innerWidth;
    const dock = dockWidth();
    let latest: PanelSize = { ...custom };
    setResizing(side);
    const onMove = (ev: globalThis.PointerEvent) => {
      if (ev.pointerId !== start.id) return;
      ev.preventDefault();
      if (side === 'w') latest = { ...latest, w: clampPanelWidth(start.w + (start.x - ev.clientX), vw, dock) };
      else latest = { ...latest, h: clampPanelHeight(start.h + (grows === 'up' ? start.y - ev.clientY : ev.clientY - start.y), max) };
      setCustom(latest);
    };
    const onUp = (ev: globalThis.PointerEvent) => {
      if (ev.pointerId !== start.id) return;
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      setResizing(null);
      commit(latest);
    };
    window.addEventListener('pointermove', onMove, { passive: false });
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  };

  const onKey = (side: 'w' | 'h') => (e: KeyboardEvent<HTMLDivElement>) => {
    const grows = frame.grows;
    // the size on screen right now (the preset size until the first change)
    const rect = panelRef.current?.getBoundingClientRect();
    const nowW = width ?? Math.round(rect?.width ?? measured.w);
    const nowH = height ?? Math.round(rect?.height ?? measured.h);
    const next = side === 'w'
      ? keyResize(e.key, e.shiftKey, nowW, PANEL_MIN_W, maxW, 'ArrowLeft', 'ArrowRight')
      : keyResize(e.key, e.shiftKey, nowH, PANEL_MIN_H, maxH, grows === 'up' ? 'ArrowUp' : 'ArrowDown', grows === 'up' ? 'ArrowDown' : 'ArrowUp');
    if (next === null) return;
    e.preventDefault();
    commit(side === 'w' ? { ...custom, w: next } : { ...custom, h: next });
  };

  const valueW = width ?? Math.min(measured.w, maxW);
  const valueH = height ?? Math.min(measured.h, maxH);

  return {
    /** Inline size for the panel; empty while the preset size applies. */
    style: { ...(width !== undefined ? { width } : {}), ...(height !== undefined ? { height } : {}) },
    resizing,
    custom: width !== undefined || height !== undefined,
    reset,
    /** Which edge carries the height separator. */
    heightEdge: frame.grows === 'up' ? 'top' as const : 'bottom' as const,
    widthHandle: {
      role: 'separator',
      'aria-orientation': 'vertical' as const,
      'aria-label': 'Panel width',
      'aria-valuemin': PANEL_MIN_W,
      'aria-valuemax': maxW,
      'aria-valuenow': valueW,
      tabIndex: 0,
      title: 'Drag to change the width · arrow keys, Home, End · double-click for the standard width',
      onPointerDown: startDrag('w'),
      onKeyDown: onKey('w'),
      onDoubleClick: () => reset('w'),
    },
    heightHandle: {
      role: 'separator',
      'aria-orientation': 'horizontal' as const,
      'aria-label': 'Panel height',
      'aria-valuemin': PANEL_MIN_H,
      'aria-valuemax': maxH,
      'aria-valuenow': valueH,
      tabIndex: 0,
      title: 'Drag to change the height · arrow keys, Home, End · double-click for the standard height',
      onPointerDown: startDrag('h'),
      onKeyDown: onKey('h'),
      onDoubleClick: () => reset('h'),
    },
  };
}
