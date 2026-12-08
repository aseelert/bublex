import { createContext, memo, useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { nextAverage, shouldRenderItem, spacerHeight } from '../../utils/layout/listWindow';

/**
 * Windowing for the notes list. Cards have different heights (stacks, related panels, folded
 * groups), so instead of fixed row math each top-level item measures itself: while it is far from
 * the viewport it is replaced by an empty spacer of its last measured height, and it renders
 * again as it scrolls near. The DOM order, keys, sticky date headers, drag and drop, fold state
 * and the scroll position stay as they are; only the cards' contents come and go.
 */
export const WindowRootContext = createContext<React.RefObject<HTMLElement | null> | null>(null);

const heightAverage = { avg: 0, n: 0 };
const MARGIN = '900px 0px';

interface Props {
  index: number;
  /** Always render (holds the open note, or is being dragged). */
  forced: boolean;
  enabled: boolean;
  children: ReactNode;
}

function WindowedItem({ index, forced, enabled, children }: Props) {
  const rootRef = useContext(WindowRootContext);
  const ref = useRef<HTMLDivElement>(null);
  const height = useRef<number | undefined>(undefined);
  const [inView, setInView] = useState(true);

  useEffect(() => {
    const el = ref.current;
    if (!enabled || !el || typeof IntersectionObserver === 'undefined') return undefined;
    const observer = new IntersectionObserver(
      (entries) => { const last = entries[entries.length - 1]; if (last) setInView(last.isIntersecting); },
      { root: rootRef?.current ?? null, rootMargin: MARGIN },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [enabled, rootRef]);

  const render = !enabled || shouldRenderItem({ index, inView, forced });

  // Remember the real height while the content is on screen
  useLayoutEffect(() => {
    const el = ref.current;
    if (!enabled || !el || !render) return undefined;
    const measure = () => {
      const h = el.offsetHeight;
      if (h > 0) {
        if (height.current === undefined) Object.assign(heightAverage, nextAverage(heightAverage, h));
        height.current = h;
      }
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [enabled, render]);

  if (!enabled) return <>{children}</>;
  return (
    <div
      ref={ref}
      data-windowed={render ? 'on' : 'off'}
      style={render ? undefined : { height: spacerHeight(height.current, heightAverage.n ? heightAverage.avg : null) }}
    >
      {render ? children : null}
    </div>
  );
}

export default memo(WindowedItem);
