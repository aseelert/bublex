/**
 * React side of the keyboard shortcut registry (utils/hotkeys/registry.ts).
 *
 *   useHotkey({ combo: 'mod+k', description: 'Open the command palette', handler: open });
 *   useHotkey({ combo: '/', description: 'Go to search', handler: focusSearch, enabled: tabActive });
 *
 * The handler can change on every render; the binding is only re-registered when the combo, the
 * description or the options change. `useHotkeyList()` gives the cheat-sheet its rows.
 */
import { useEffect, useRef, useSyncExternalStore } from 'react';
import { getHotkeySnapshot, registerHotkey, subscribeHotkeys, type HotkeyBinding, type HotkeyEntry } from '../utils/hotkeys/registry';

export function useHotkey(binding: HotkeyBinding): void {
  const latest = useRef(binding);
  latest.current = binding;
  const combos = Array.isArray(binding.combo) ? binding.combo.join('|') : binding.combo;
  const { description, group, scope, enabled, allowInInput, allowInDialog, infoOnly } = binding;
  useEffect(() => {
    if (enabled === false) return;
    return registerHotkey({
      combo: combos.split('|'), description, group, scope, allowInInput, allowInDialog, infoOnly,
      handler: (e) => latest.current.handler?.(e),
    });
  }, [combos, description, group, scope, enabled, allowInInput, allowInDialog, infoOnly]);
}

/** Every enabled binding right now (re-renders when bindings come and go). */
export function useHotkeyList(): readonly HotkeyEntry[] {
  return useSyncExternalStore(subscribeHotkeys, getHotkeySnapshot, getHotkeySnapshot);
}
