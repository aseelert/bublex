/**
 * The one keyboard shortcut registry. A single `keydown` listener on `window` serves every binding in
 * the app; pages and widgets register through `hooks/useHotkeys`.
 *
 * Rules
 * - A `page` binding wins over a `global` one on the same combo; inside one scope the most recently registered wins.
 * - A handler that returns `false` passes the key on to the next matching binding.
 * - Keys already handled (defaultPrevented), IME composition and typing in a field are ignored, unless
 *   the binding says `allowInInput` (use it for modifier combos like Cmd+K only).
 * - Single keys do nothing while a modal dialog is open (unless `allowInDialog`).
 * - Two enabled bindings with the same combo and scope are a conflict: reported with a console warning.
 * - `infoOnly` entries have no handler; they only appear in the shortcut cheat-sheet (list shortcuts).
 */
import { findConflicts, isDialogOpen, isMacPlatform, isTypingTarget, matchesCombo, type Conflict } from './hotkeys';

export interface HotkeyBinding {
  combo: string | string[];
  description: string;
  group?: string;
  /** `global` (default) or `page`: bindings of different scopes may share a combo; the later one wins. */
  scope?: 'global' | 'page';
  handler?: (e: KeyboardEvent) => void | boolean;
  enabled?: boolean;
  allowInInput?: boolean;
  allowInDialog?: boolean;
  infoOnly?: boolean;
}

export interface HotkeyEntry extends Required<Pick<HotkeyBinding, 'description' | 'group' | 'scope' | 'enabled' | 'allowInInput' | 'allowInDialog' | 'infoOnly'>> {
  id: number;
  combos: string[];
  ref: { current: HotkeyBinding };
}

let entries: HotkeyEntry[] = [];
let nextId = 1;
let listening = false;
let snapshot: readonly HotkeyEntry[] = [];
const subscribers = new Set<() => void>();

const toEntry = (id: number, ref: { current: HotkeyBinding }): HotkeyEntry => {
  const b = ref.current;
  return {
    id, ref,
    combos: Array.isArray(b.combo) ? b.combo : [b.combo],
    description: b.description, group: b.group ?? 'General', scope: b.scope ?? 'global',
    enabled: b.enabled !== false, allowInInput: !!b.allowInInput, allowInDialog: !!b.allowInDialog, infoOnly: !!b.infoOnly,
  };
};

function publish() {
  snapshot = entries.slice();
  subscribers.forEach((fn) => fn());
}

export function dispatchKey(e: KeyboardEvent, opts: { mac?: boolean } = {}): boolean {
  if (e.defaultPrevented || e.isComposing) return false;
  const mac = opts.mac ?? isMacPlatform();
  const typing = isTypingTarget(e.target);
  let dialog: boolean | null = null;
  // Page bindings come before global ones; inside one scope the most recent registration wins.
  const ordered = [...entries].reverse().sort((a, b) => Number(b.scope === 'page') - Number(a.scope === 'page'));
  for (const en of ordered) {
    if (!en.enabled || en.infoOnly || !en.ref.current.handler) continue;
    if (!en.combos.some((c) => matchesCombo(e, c, mac))) continue;
    if (typing && !en.allowInInput) continue;
    if (!en.allowInDialog) {
      dialog ??= isDialogOpen();
      if (dialog) continue;
    }
    if (en.ref.current.handler(e) === false) continue;
    e.preventDefault();
    return true;
  }
  return false;
}

const onKeyDown = (e: KeyboardEvent) => { dispatchKey(e); };

/** Add a binding; returns the function that removes it. */
export function registerHotkey(binding: HotkeyBinding): () => void {
  const ref = { current: binding };
  const id = nextId++;
  entries.push(toEntry(id, ref));
  if (!listening && typeof window !== 'undefined') { window.addEventListener('keydown', onKeyDown); listening = true; }
  warnConflicts();
  publish();
  return () => {
    entries = entries.filter((x) => x.id !== id);
    if (entries.length === 0 && listening) { window.removeEventListener('keydown', onKeyDown); listening = false; }
    publish();
  };
}

/** Bindings that share a combo and scope right now (enabled, with a handler). */
export function getConflicts(): Conflict[] {
  return findConflicts(entries.filter((e) => e.enabled && !e.infoOnly).map((e) => ({ id: e.id, combos: e.combos, scope: e.scope })));
}

function warnConflicts() {
  const conflicts = getConflicts();
  if (conflicts.length === 0) return;
  for (const c of conflicts) {
    const names = c.ids.map((id) => entries.find((e) => e.id === id)?.description).join(' / ');
    console.warn(`[hotkeys] "${c.combo}" is bound twice in scope "${c.scope}": ${names}`);
  }
}

export function subscribeHotkeys(fn: () => void): () => void {
  subscribers.add(fn);
  return () => { subscribers.delete(fn); };
}
export const getHotkeySnapshot = (): readonly HotkeyEntry[] => snapshot;

/** Test helper. */
export function resetHotkeys(): void {
  entries = [];
  if (listening && typeof window !== 'undefined') window.removeEventListener('keydown', onKeyDown);
  listening = false;
  publish();
}
