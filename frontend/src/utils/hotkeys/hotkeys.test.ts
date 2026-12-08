import { afterEach, describe, expect, it, vi } from 'vitest';
import { comboKeys, findConflicts, isTypingTarget, matchesCombo, normalizeCombo, parseCombo } from './hotkeys';
import { dispatchKey, getConflicts, registerHotkey, resetHotkeys } from './registry';
import { RECENT_KEY, RECENT_MAX, filterPaletteItems, fuzzyScore, loadRecent, pushRecent, type PaletteItem } from './paletteItems';

// Node 26 ships an experimental, unusable `localStorage` that hides jsdom's: use a plain in-memory one
const memory = new Map<string, string>();
vi.stubGlobal('localStorage', {
  getItem: (k: string) => memory.get(k) ?? null, setItem: (k: string, v: string) => void memory.set(k, String(v)),
  removeItem: (k: string) => void memory.delete(k), clear: () => memory.clear(), key: () => null, get length() { return memory.size; },
});

const key = (k: string, init: KeyboardEventInit = {}, target?: HTMLElement) => {
  const e = new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...init });
  if (target) Object.defineProperty(e, 'target', { value: target });
  return e;
};

afterEach(() => { resetHotkeys(); document.body.innerHTML = ''; localStorage.clear(); vi.restoreAllMocks(); });

describe('combos', () => {
  it('parses and normalizes', () => {
    expect(parseCombo('Mod+K')).toMatchObject({ key: 'k', mod: true });
    expect(normalizeCombo('shift+mod+k')).toBe('mod+shift+k');
    expect(parseCombo('esc').key).toBe('escape');
  });
  it('mod is Cmd on a Mac and Ctrl elsewhere', () => {
    expect(matchesCombo(key('k', { metaKey: true }), 'mod+k', true)).toBe(true);
    expect(matchesCombo(key('k', { ctrlKey: true }), 'mod+k', true)).toBe(false);
    expect(matchesCombo(key('k', { ctrlKey: true }), 'mod+k', false)).toBe(true);
    expect(matchesCombo(key('k', { metaKey: true }), 'mod+k', false)).toBe(false);
  });
  it('plain keys do not match with a modifier, symbols ignore shift', () => {
    expect(matchesCombo(key('j', { ctrlKey: true }), 'j', false)).toBe(false);
    expect(matchesCombo(key('?', { shiftKey: true }), '?', false)).toBe(true);
    expect(matchesCombo(key('J', { shiftKey: true }), 'j', false)).toBe(false);
  });
  it('shows Mac symbols or names', () => {
    expect(comboKeys('mod+k', true)).toEqual(['⌘', 'K']);
    expect(comboKeys('mod+k', false)).toEqual(['Ctrl', 'K']);
  });
});

describe('typing targets', () => {
  it('detects fields and contenteditable', () => {
    const input = document.createElement('input');
    const box = document.createElement('input'); box.type = 'checkbox';
    const ce = document.createElement('div'); ce.setAttribute('contenteditable', 'true');
    expect(isTypingTarget(input)).toBe(true);
    expect(isTypingTarget(box)).toBe(false);
    expect(isTypingTarget(document.createElement('textarea'))).toBe(true);
    expect(isTypingTarget(ce)).toBe(true);
    expect(isTypingTarget(document.createElement('div'))).toBe(false);
  });
});

describe('conflicts', () => {
  it('finds the same combo twice in one scope only', () => {
    expect(findConflicts([{ id: 1, combos: ['mod+k'], scope: 'global' }, { id: 2, combos: ['Mod+K'], scope: 'global' }])).toEqual([{ combo: 'mod+k', scope: 'global', ids: [1, 2] }]);
    expect(findConflicts([{ id: 1, combos: ['/'], scope: 'global' }, { id: 2, combos: ['/'], scope: 'page' }])).toEqual([]);
  });
  it('the registry reports and warns about a double binding', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    registerHotkey({ combo: 'x', description: 'one', handler: () => undefined });
    registerHotkey({ combo: 'x', description: 'two', handler: () => undefined });
    expect(getConflicts()).toHaveLength(1);
    expect(warn).toHaveBeenCalled();
  });
});

describe('registry dispatch', () => {
  it('a page binding beats a global one, and false passes the key on', () => {
    const g = vi.fn(); const p = vi.fn(() => false);
    registerHotkey({ combo: '/', description: 'g', handler: g });
    registerHotkey({ combo: '/', description: 'p', scope: 'page', handler: p });
    const e = key('/');
    expect(dispatchKey(e, { mac: false })).toBe(true);
    expect(p).toHaveBeenCalled();
    expect(g).toHaveBeenCalled();
    expect(e.defaultPrevented).toBe(true);
  });
  it('ignores single keys in fields and dialogs but not modifier combos that allow it', () => {
    const single = vi.fn(); const palette = vi.fn();
    registerHotkey({ combo: 'j', description: 'j', handler: single });
    registerHotkey({ combo: 'mod+k', description: 'k', allowInInput: true, handler: palette });
    const input = document.createElement('input'); document.body.appendChild(input);
    expect(dispatchKey(key('j', {}, input), { mac: false })).toBe(false);
    expect(dispatchKey(key('k', { ctrlKey: true }, input), { mac: false })).toBe(true);
    const dlg = document.createElement('div'); dlg.setAttribute('aria-modal', 'true'); document.body.appendChild(dlg);
    expect(dispatchKey(key('j'), { mac: false })).toBe(false);
    expect(single).not.toHaveBeenCalled();
    expect(palette).toHaveBeenCalledTimes(1);
  });
  it('a disabled or removed binding does nothing; one listener serves all', () => {
    const add = vi.spyOn(window, 'addEventListener');
    const off = registerHotkey({ combo: 'a', description: 'a', handler: () => undefined });
    registerHotkey({ combo: 'b', description: 'b', handler: () => undefined });
    expect(add.mock.calls.filter((c) => c[0] === 'keydown')).toHaveLength(1);
    off();
    expect(dispatchKey(key('a'), { mac: false })).toBe(false);
  });
});

describe('palette filtering', () => {
  const items: PaletteItem[] = [
    { key: '1', kind: 'account', title: 'Acme Retail' },
    { key: '2', kind: 'account', title: 'Bluefield Energy' },
    { key: '3', kind: 'action', title: 'Switch to dark mode', keywords: 'theme night' },
    { key: '4', kind: 'page', title: 'Go to Settings' },
  ];
  it('ranks exact > prefix > word > contains > fuzzy and rejects non-matches', () => {
    expect(fuzzyScore('Acme', 'acme')).toBe(100);
    expect(fuzzyScore('Acme Retail', 'ac')).toBe(90);
    expect(fuzzyScore('Acme Retail', 'ret')).toBe(80);
    expect(fuzzyScore('Acme Retail', 'cme')).toBe(70);
    expect(fuzzyScore('Acme Retail', 'aml')).toBeGreaterThan(0);
    expect(fuzzyScore('Acme Retail', 'zzz')).toBe(0);
  });
  it('filters, finds by keyword and keeps order for an empty query', () => {
    expect(filterPaletteItems(items, 'blue').map((i) => i.key)).toEqual(['2']);
    expect(filterPaletteItems(items, 'night').map((i) => i.key)).toEqual(['3']);
    expect(filterPaletteItems(items, 'set').map((i) => i.key)).toEqual(['4']);
    expect(filterPaletteItems(items, '').map((i) => i.key)).toEqual(['1', '2', '3', '4']);
    expect(filterPaletteItems(items, 'qqq')).toEqual([]);
  });
  it('remembers recent items, newest first, no duplicates, capped', () => {
    for (let i = 0; i < RECENT_MAX + 3; i++) pushRecent({ key: `k${i}`, kind: 'account', title: `T${i}`, path: '/' });
    pushRecent({ key: 'k5', kind: 'account', title: 'T5', path: '/' });
    const r = loadRecent();
    expect(r).toHaveLength(RECENT_MAX);
    expect(r[0].key).toBe('k5');
    expect(new Set(r.map((x) => x.key)).size).toBe(RECENT_MAX);
    localStorage.setItem(RECENT_KEY, 'not json');
    expect(loadRecent()).toEqual([]);
  });
});
