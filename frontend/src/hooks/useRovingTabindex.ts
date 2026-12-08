import { useEffect, useLayoutEffect, useRef, type RefObject } from 'react';

/**
 * Roving tabindex for a bar of controls (the dock): the group is ONE tab stop, the arrow keys
 * (Up/Down, and Left/Right) move between the controls, Home/End jump to the first/last one.
 * The control that was focused last (or the current page) is the one Tab lands on.
 * Works on the DOM, so the controls can come from several components.
 */
export function useRovingTabindex(ref: RefObject<HTMLElement>, itemSelector: string, currentSelector = '[aria-current="page"]') {
  const active = useRef<HTMLElement | null>(null);

  const items = (): HTMLElement[] =>
    Array.from(ref.current?.querySelectorAll<HTMLElement>(itemSelector) ?? []).filter((el) => !el.hasAttribute('disabled'));

  const sync = () => {
    const list = items();
    if (!list.length) return;
    if (!active.current || !list.includes(active.current)) {
      active.current = list.find((el) => el.matches(currentSelector)) ?? list[0];
    }
    list.forEach((el) => el.setAttribute('tabindex', el === active.current ? '0' : '-1'));
  };

  // Every render (the dock's contents and badges change) keeps the tab stops in step.
  useLayoutEffect(sync);

  useEffect(() => {
    const root = ref.current;
    if (!root) return;
    const onFocusIn = (e: FocusEvent) => {
      const el = (e.target as HTMLElement).closest<HTMLElement>(itemSelector);
      if (el && root.contains(el)) { active.current = el; sync(); }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      const el = (e.target as HTMLElement).closest<HTMLElement>(itemSelector);
      if (!el || !root.contains(el) || e.altKey || e.ctrlKey || e.metaKey) return;
      const list = items();
      const i = list.indexOf(el);
      if (i < 0) return;
      let next = -1;
      if (e.key === 'ArrowDown' || e.key === 'ArrowRight') next = (i + 1) % list.length;
      else if (e.key === 'ArrowUp' || e.key === 'ArrowLeft') next = (i - 1 + list.length) % list.length;
      else if (e.key === 'Home') next = 0;
      else if (e.key === 'End') next = list.length - 1;
      if (next < 0) return;
      e.preventDefault();
      active.current = list[next];
      sync();
      list[next].focus();
    };
    root.addEventListener('focusin', onFocusIn);
    root.addEventListener('keydown', onKeyDown);
    return () => { root.removeEventListener('focusin', onFocusIn); root.removeEventListener('keydown', onKeyDown); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ref, itemSelector]);
}
