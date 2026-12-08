import { useEffect, useState, type RefObject } from 'react';

/** Current width of an element (px), kept up to date with a ResizeObserver. 0 until measured. */
export function useElementWidth(ref: RefObject<HTMLElement | null>, resetKey?: unknown): number {
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    setWidth(el.clientWidth);
    if (typeof ResizeObserver === 'undefined') return undefined;
    const ro = new ResizeObserver((entries) => {
      const w = entries[0]?.contentRect.width;
      if (typeof w === 'number') setWidth(Math.round(w));
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref, resetKey]);
  return width;
}
