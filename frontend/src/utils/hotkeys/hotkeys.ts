/**
 * Keyboard shortcut helpers (pure functions, no React).
 *
 * A combo is written like `mod+k`, `shift+?`, `/`, `j`, `enter`. `mod` is Cmd on a Mac (and in the
 * Mac app) and Ctrl everywhere else. Symbol keys (`/`, `?`) ignore Shift, because the Shift state of
 * those characters depends on the keyboard layout.
 */
export interface ParsedCombo {
  key: string;
  mod: boolean;
  ctrl: boolean;
  meta: boolean;
  alt: boolean;
  shift: boolean;
}

const ALIASES: Record<string, string> = { esc: 'escape', return: 'enter', space: ' ', spacebar: ' ' };

export function parseCombo(combo: string): ParsedCombo {
  const parts = combo.trim().toLowerCase().split('+');
  // "mod++" would be the plus key itself
  let key = parts.pop() ?? '';
  if (key === '' && parts.length > 0) key = '+';
  key = ALIASES[key] ?? key;
  const has = (m: string) => parts.includes(m);
  return { key, mod: has('mod'), ctrl: has('ctrl'), meta: has('meta') || has('cmd'), alt: has('alt') || has('option'), shift: has('shift') };
}

/** Same key, same modifiers: one stable string, used to find two bindings fighting for one combo. */
export function normalizeCombo(combo: string): string {
  const p = parseCombo(combo);
  const mods = [p.mod && 'mod', p.ctrl && 'ctrl', p.meta && 'meta', p.alt && 'alt', p.shift && 'shift'].filter(Boolean);
  return [...mods, p.key].join('+');
}

export function isMacPlatform(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  if (ua.includes('BublexApp/')) return true; // the Mac app (WKWebView)
  return /Mac|iPhone|iPad/i.test(navigator.platform || '') || /Macintosh/.test(ua);
}

const isSymbol = (key: string) => key.length === 1 && !/[a-z0-9]/i.test(key);

export function matchesCombo(e: Pick<KeyboardEvent, 'key' | 'ctrlKey' | 'metaKey' | 'altKey' | 'shiftKey'>, combo: string, mac = isMacPlatform()): boolean {
  const p = parseCombo(combo);
  const wantCtrl = p.ctrl || (p.mod && !mac);
  const wantMeta = p.meta || (p.mod && mac);
  if (e.ctrlKey !== wantCtrl || e.metaKey !== wantMeta || e.altKey !== p.alt) return false;
  if ((e.key ?? '').toLowerCase() !== p.key) return false;
  return isSymbol(p.key) && !p.shift ? true : e.shiftKey === p.shift;
}

const NON_TEXT_INPUTS = new Set(['checkbox', 'radio', 'button', 'submit', 'reset', 'range', 'file', 'color', 'image']);

/** True when the user is typing: single-key shortcuts must stay out of the way. */
export function isTypingTarget(el: EventTarget | null): boolean {
  const t = el as HTMLElement | null;
  if (!t || typeof t.tagName !== 'string') return false;
  const tag = t.tagName.toUpperCase();
  if (tag === 'TEXTAREA' || tag === 'SELECT') return true;
  if (tag === 'INPUT') return !NON_TEXT_INPUTS.has(((t as HTMLInputElement).type || 'text').toLowerCase());
  if (t.isContentEditable) return true;
  const ce = t.getAttribute?.('contenteditable');
  return ce === '' || ce === 'true' || ce === 'plaintext-only';
}

const DIALOG_SELECTOR = '[aria-modal="true"], .modal-backdrop, .bx-modal-bg';

/** A modal dialog is open (single-key shortcuts must not act on the page behind it). */
export function isDialogOpen(doc: Document = document): boolean {
  return !!doc.querySelector(DIALOG_SELECTOR);
}

const SYMBOLS_MAC: Record<string, string> = { mod: '⌘', meta: '⌘', cmd: '⌘', ctrl: '⌃', alt: '⌥', option: '⌥', shift: '⇧' };
const SYMBOLS_OTHER: Record<string, string> = { mod: 'Ctrl', meta: 'Win', cmd: 'Win', ctrl: 'Ctrl', alt: 'Alt', option: 'Alt', shift: 'Shift' };
const KEY_LABELS: Record<string, string> = { enter: 'Enter', escape: 'Esc', ' ': 'Space', arrowdown: '↓', arrowup: '↑', arrowleft: '←', arrowright: '→' };

/** Keys to show for a combo, one string per key cap: `mod+k` becomes ['⌘', 'K'] or ['Ctrl', 'K']. */
export function comboKeys(combo: string, mac = isMacPlatform()): string[] {
  const p = parseCombo(combo);
  const sym = mac ? SYMBOLS_MAC : SYMBOLS_OTHER;
  const keys: string[] = [];
  if (p.ctrl) keys.push(sym.ctrl);
  if (p.alt) keys.push(sym.alt);
  if (p.shift) keys.push(sym.shift);
  if (p.meta) keys.push(sym.meta);
  if (p.mod) keys.push(sym.mod);
  keys.push(KEY_LABELS[p.key] ?? (p.key.length === 1 ? p.key.toUpperCase() : p.key));
  return keys;
}

export interface ConflictInput { id: number; combos: string[]; scope: string; label?: string }
export interface Conflict { combo: string; scope: string; ids: number[] }

/** Two bindings of the same scope on one combo. Different scopes (a page over the global one) are fine: the page wins. */
export function findConflicts(entries: ConflictInput[]): Conflict[] {
  const seen = new Map<string, number[]>();
  for (const en of entries) {
    for (const c of new Set(en.combos.map(normalizeCombo))) {
      const k = `${en.scope}|${c}`;
      seen.set(k, [...(seen.get(k) ?? []), en.id]);
    }
  }
  return [...seen.entries()]
    .filter(([, ids]) => ids.length > 1)
    .map(([k, ids]) => { const [scope, combo] = [k.slice(0, k.indexOf('|')), k.slice(k.indexOf('|') + 1)]; return { combo, scope, ids }; });
}
