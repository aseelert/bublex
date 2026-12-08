import type { MouseEvent } from 'react';

/** Where "main content" is, in order of preference: a real <main>, else the Bubble workspace. */
const TARGETS = ['.bx-tabpage:not([hidden]) main', '.bx-tabpage:not([hidden]) .bx-ws', '.bx-tabpage:not([hidden])'];

/**
 * "Skip to main content": the first stop in the tab order. Hidden until it has keyboard focus,
 * then it moves focus past the dock (about a dozen tab stops) to the page itself.
 */
export default function SkipLink() {
  const go = (e: MouseEvent<HTMLAnchorElement>) => {
    e.preventDefault();
    for (const sel of TARGETS) {
      const el = document.querySelector<HTMLElement>(sel);
      if (!el) continue;
      el.setAttribute('tabindex', '-1');
      el.setAttribute('data-skip-target', '');
      el.focus({ preventScroll: false });
      return;
    }
  };
  return <a href="#main" className="bx-skip" onClick={go}>Skip to main content</a>;
}
