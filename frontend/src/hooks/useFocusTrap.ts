import { useEffect, useRef, type RefObject } from 'react';

const FOCUSABLE = 'a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])';

/** Focusable controls inside `root`, without hidden ones. */
export function focusableIn(root: HTMLElement): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE)).filter((el) => !el.hasAttribute('hidden') && el.getAttribute('aria-hidden') !== 'true');
}

/** The control that opened a dialog and, when that control was inside another dialog, what opened that one. */
interface Opening { by: Element | null; from?: Opening }
const openings = new WeakMap<Element, Opening>();

function openingNow(): Opening {
  const by = document.activeElement;
  for (let el = by; el; el = el.parentElement) {
    const from = openings.get(el);
    if (from) return { by, from };
  }
  return { by };
}

/**
 * Keeps keyboard focus inside a dialog or popover while it is open and gives it back to the
 * control that opened it when it closes.
 *
 * - On open: focus moves into the container (to `initialFocus`, else `[data-autofocus]`, else the first
 *   control, else the container itself) unless something inside already has focus.
 * - Tab / Shift+Tab wrap around at the ends.
 * - On close: focus returns to the element that was focused before it opened. If that one is gone, because it was in a
 *   dialog that has closed too, to the control that opened that dialog.
 */
export function useFocusTrap(ref: RefObject<HTMLElement>, active: boolean = true, initialFocus?: RefObject<HTMLElement>): void {
  // Remembered while rendering: `autoFocus` moves the focus into the dialog before the effect runs
  const opening = useRef<Opening>({ by: null });
  const wasActive = useRef(false);
  const firstInside = useRef<Element | null>(null);
  if (active && !wasActive.current) opening.current = openingNow();
  wasActive.current = active;
  useEffect(() => {
    const root = ref.current;
    if (!active || !root) return;
    openings.set(root, opening.current);

    if (!root.contains(document.activeElement)) {
      // the effect can run again for the same open dialog (React StrictMode): keep the field that had the focus
      const before = firstInside.current && root.contains(firstInside.current) ? firstInside.current as HTMLElement : null;
      const first = before ?? initialFocus?.current ?? root.querySelector<HTMLElement>('[data-autofocus]') ?? focusableIn(root)[0];
      if (first) first.focus();
      else { root.setAttribute('tabindex', '-1'); root.focus(); }
    }

    firstInside.current = document.activeElement;

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Tab') return;
      const list = focusableIn(root);
      if (!list.length) { e.preventDefault(); return; }
      const first = list[0];
      const last = list[list.length - 1];
      const cur = document.activeElement;
      if (e.shiftKey && (cur === first || !root.contains(cur))) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && (cur === last || !root.contains(cur))) { e.preventDefault(); first.focus(); }
    };
    root.addEventListener('keydown', onKeyDown);
    return () => {
      root.removeEventListener('keydown', onKeyDown);
      let back: Opening | undefined = opening.current;
      while (back && !(back.by && document.contains(back.by))) back = back.from;
      if (back?.by && back.by !== document.body) (back.by as HTMLElement).focus();
    };
  }, [ref, active]); // eslint-disable-line react-hooks/exhaustive-deps
}
