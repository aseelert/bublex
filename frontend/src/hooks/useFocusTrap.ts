import { useEffect, type RefObject } from 'react';

const FOCUSABLE = 'a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])';

/** Focusable controls inside `root`, without hidden ones. */
export function focusableIn(root: HTMLElement): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE)).filter((el) => !el.hasAttribute('hidden') && el.getAttribute('aria-hidden') !== 'true');
}

/**
 * Keeps keyboard focus inside a dialog or popover while it is open and gives it back to the
 * control that opened it when it closes.
 *
 * - On open: focus moves into the container (to `initialFocus`, else `[data-autofocus]`, else the first
 *   control, else the container itself) unless something inside already has focus.
 * - Tab / Shift+Tab wrap around at the ends.
 * - On close: focus returns to the element that was focused before it opened (if still in the page).
 */
export function useFocusTrap(ref: RefObject<HTMLElement>, active: boolean = true, initialFocus?: RefObject<HTMLElement>): void {
  useEffect(() => {
    const root = ref.current;
    if (!active || !root) return;
    const opener = document.activeElement as HTMLElement | null;

    if (!root.contains(document.activeElement)) {
      const first = initialFocus?.current ?? root.querySelector<HTMLElement>('[data-autofocus]') ?? focusableIn(root)[0];
      if (first) first.focus();
      else { root.setAttribute('tabindex', '-1'); root.focus(); }
    }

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
      if (opener && opener !== document.body && document.contains(opener)) opener.focus();
    };
  }, [ref, active]); // eslint-disable-line react-hooks/exhaustive-deps
}
