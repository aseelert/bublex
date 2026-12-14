/**
 * List shortcuts for a list of cards (notes, activities): j / k move the selection, Enter opens, e edits.
 * They only work while the focus is inside the list container (click a card or Tab into the list), so they never fire
 * while the user is elsewhere on the page. The container carries `data-hotkey-list`, every card `data-hotkey-item`
 * and `data-item-id`. The current card gets `data-hotkey-current="true"` (outlined in globals.css).
 */
import { useEffect, type RefObject } from 'react';
import { registerHotkey } from '../utils/hotkeys/registry';

const ITEM = '[data-hotkey-item]';

function visibleItems(c: HTMLElement): HTMLElement[] {
  return Array.from(c.querySelectorAll<HTMLElement>(ITEM)).filter((el) => !el.closest('[hidden]'));
}

export function moveCurrent(c: HTMLElement, delta: 1 | -1): HTMLElement | null {
  const items = visibleItems(c);
  if (items.length === 0) return null;
  let i = items.findIndex((el) => el.getAttribute('data-hotkey-current') === 'true');
  if (i < 0) i = items.findIndex((el) => el.querySelector('.is-selected') || el.classList.contains('is-selected'));
  const next = items[Math.max(0, Math.min(items.length - 1, i < 0 ? (delta > 0 ? 0 : items.length - 1) : i + delta))];
  items.forEach((el) => el.removeAttribute('data-hotkey-current'));
  next.setAttribute('data-hotkey-current', 'true');
  next.scrollIntoView?.({ block: 'nearest' });
  return next;
}

export function currentItem(c: HTMLElement): HTMLElement | null {
  return visibleItems(c).find((el) => el.getAttribute('data-hotkey-current') === 'true') ?? null;
}

interface Options {
  /** What the list is called in the cheat-sheet: "notes", "activities". */
  label: string;
  onOpen: (id: number) => void;
  onEdit?: (id: number) => void;
  enabled?: boolean;
}

/** "activities" -> "activity", "notes" -> "note". */
export function singular(label: string): string {
  return /ies$/.test(label) ? label.replace(/ies$/, 'y') : label.replace(/s$/, '');
}

export function useListHotkeys(ref: RefObject<HTMLElement>, { label, onOpen, onEdit, enabled = true }: Options, deps: unknown[] = []): void {
  useEffect(() => {
    if (!enabled) return;
    const inList = () => {
      const c = ref.current;
      const a = document.activeElement;
      return c && a && c.contains(a) ? c : null;
    };
    const idOf = (el: HTMLElement | null) => (el ? Number(el.getAttribute('data-item-id')) : NaN);
    const group = 'Lists';
    const offs = [
      registerHotkey({ combo: 'j', description: `Next ${singular(label)} in the list`, group, scope: 'page', handler: () => { const c = inList(); if (!c) return false; moveCurrent(c, 1); } }),
      registerHotkey({ combo: 'k', description: `Previous ${singular(label)} in the list`, group, scope: 'page', handler: () => { const c = inList(); if (!c) return false; moveCurrent(c, -1); } }),
      registerHotkey({
        combo: 'enter', description: `Open the ${singular(label)} (list focused)`, group, scope: 'page',
        handler: () => {
          const c = inList();
          const a = document.activeElement as HTMLElement | null;
          // Enter on a button or link inside a card keeps its own meaning
          if (!c || !a || (a !== c && !a.hasAttribute('data-hotkey-item'))) return false;
          const id = idOf(currentItem(c));
          if (Number.isNaN(id)) return false;
          onOpen(id);
        },
      }),
      ...(onEdit ? [registerHotkey({
        combo: 'e', description: `Edit the ${singular(label)} (list focused)`, group, scope: 'page',
        handler: () => { const c = inList(); if (!c) return false; const id = idOf(currentItem(c)); if (Number.isNaN(id)) return false; onEdit(id); },
      })] : []),
    ];
    return () => offs.forEach((off) => off());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, label, !!onEdit, ...deps]);
}
