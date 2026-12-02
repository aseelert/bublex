/**
 * Drag the "My AI Bubbler" button up and down the right edge (Bubble layout only).
 * A press that moves less than DRAG_THRESHOLD px is a normal click; after a real drag the
 * click is swallowed so the panel does not open or close by accident. Alt+Arrow Up/Down moves
 * it from the keyboard, a double-click puts it back to the default place. The place is kept
 * in localStorage and published as CSS variables (see utils/agent/fabPosition.ts).
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import type { KeyboardEvent, MouseEvent, PointerEvent } from 'react';
import {
  DRAG_THRESHOLD, FAB_DEFAULT_BOTTOM, KEY_STEP, applyFabPosition, clampFabBottom, loadFabBottom, saveFabBottom,
} from '../../utils/agent/fabPosition';

export function useDraggableFab(enabled: boolean) {
  const [bottom, setBottom] = useState(() => clampFabBottom(loadFabBottom(), window.innerHeight));
  const [dragging, setDragging] = useState(false);
  const drag = useRef<{ startY: number; startBottom: number; moved: boolean; id: number } | null>(null);
  const swallowClick = useRef(false);

  // Publish the place, and pull it back in when the window gets smaller
  useEffect(() => {
    if (!enabled) return;
    const sync = () => {
      const clamped = clampFabBottom(bottom, window.innerHeight);
      if (clamped !== bottom) setBottom(clamped);
      applyFabPosition(clamped, window.innerHeight);
    };
    sync();
    window.addEventListener('resize', sync);
    return () => window.removeEventListener('resize', sync);
  }, [enabled, bottom]);

  useEffect(() => () => {
    const root = document.documentElement;
    root.style.removeProperty('--bx-fab-bottom');
    root.style.removeProperty('--bx-fab-top');
    root.removeAttribute('data-fab-half');
  }, []);

  const move = useCallback((next: number) => {
    const clamped = clampFabBottom(next, window.innerHeight);
    setBottom(clamped);
    return clamped;
  }, []);

  // Move and release are followed on the window: a fast drag leaves the button before it moves
  const onPointerDown = (e: PointerEvent<HTMLButtonElement>) => {
    if (!enabled || e.button !== 0) return;
    const d = { startY: e.clientY, startBottom: bottom, moved: false, id: e.pointerId };
    drag.current = d;
    const onMove = (ev: globalThis.PointerEvent) => {
      if (ev.pointerId !== d.id) return;
      const dy = ev.clientY - d.startY;
      if (!d.moved && Math.abs(dy) < DRAG_THRESHOLD) return;
      if (!d.moved) { d.moved = true; setDragging(true); }
      ev.preventDefault();
      move(d.startBottom - dy);
    };
    const onUp = (ev: globalThis.PointerEvent) => {
      if (ev.pointerId !== d.id) return;
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      drag.current = null;
      if (d.moved) {
        swallowClick.current = true;
        // the click after a drag lands on the button only if the pointer ended on it
        window.setTimeout(() => { swallowClick.current = false; }, 0);
        setDragging(false);
        setBottom((b) => { saveFabBottom(b); return b; });
      }
    };
    window.addEventListener('pointermove', onMove, { passive: false });
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  };
  /** Wrap the button's click: returns false right after a drag. */
  const shouldClick = (e: MouseEvent) => {
    if (swallowClick.current) {
      swallowClick.current = false;
      e.preventDefault();
      return false;
    }
    return true;
  };
  const onKeyDown = (e: KeyboardEvent<HTMLButtonElement>) => {
    if (!enabled || !e.altKey || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown')) return;
    e.preventDefault();
    saveFabBottom(move(bottom + (e.key === 'ArrowUp' ? KEY_STEP : -KEY_STEP)));
  };
  const onDoubleClick = () => {
    if (!enabled) return;
    saveFabBottom(move(FAB_DEFAULT_BOTTOM));
  };

  return {
    dragging,
    props: enabled
      ? {
          onPointerDown,
          onKeyDown,
          onDoubleClick,
          style: { bottom, touchAction: 'none' as const },
          'data-dragging': dragging ? '' : undefined,
        }
      : {},
    shouldClick,
  };
}
