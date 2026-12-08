import type { KeyboardEvent } from 'react';

/**
 * Keyboard access for a clickable row that cannot be a native `<button>` because it holds other
 * buttons or block content (a note card, an account row). Spread it on the row:
 * it gets `role="button"`, one tab stop and Enter / Space activation, with no visual change.
 * Keys pressed inside a nested control (button, link, field) are left alone.
 */
export function rowButtonProps(onActivate: () => void, label?: string) {
  return {
    role: 'button' as const,
    tabIndex: 0,
    'aria-label': label,
    onClick: onActivate,
    onKeyDown: (e: KeyboardEvent<HTMLElement>) => {
      if (e.target !== e.currentTarget) return;
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        onActivate();
      }
    },
  };
}
