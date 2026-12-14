import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  VERSIONS_KEY, _resetMemoryForTests, appStorage, getBool, getJSON, getString, removeKey, resetStaleView,
  runStorageMigrations, setJSON, setString, subscribe,
} from './storage';
import { initialSort } from './notes/noteStacks';
import { getMode } from './layout/layoutManager';
import { readStoredPersonIds } from './personPicker';

// Node 26 ships its own (disabled) localStorage that hides jsdom's: use a plain in-memory Storage.
class FakeStorage {
  private map = new Map<string, string>();
  get length() { return this.map.size; }
  key(i: number) { return [...this.map.keys()][i] ?? null; }
  getItem(k: string) { return this.map.has(k) ? this.map.get(k)! : null; }
  setItem(k: string, v: string) { this.map.set(k, String(v)); }
  removeItem(k: string) { this.map.delete(k); }
  clear() { this.map.clear(); }
}
beforeEach(() => {
  vi.stubGlobal('localStorage', new FakeStorage());
  _resetMemoryForTests();
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe('typed access', () => {
  it('reads and writes strings, flags and JSON under the old key names', () => {
    setString('sidebarCollapsed', 'true');
    expect(localStorage.getItem('sidebarCollapsed')).toBe('true');
    expect(getBool('sidebarCollapsed', false)).toBe(true);
    setJSON('accountSort', { by: 'name' });
    expect(localStorage.getItem('accountSort')).toBe('{"by":"name"}');
    expect(getJSON('accountSort', null)).toEqual({ by: 'name' });
    removeKey('accountSort');
    expect(getString('accountSort')).toBeNull();
  });
  it('uses suffixes for prefixed keys and refuses a missing suffix', () => {
    setString('app-mode-', 'dark', 'bubble');
    expect(localStorage.getItem('app-mode-bubble')).toBe('dark');
    expect(() => getString('app-mode-')).toThrow();
  });
  it('returns the fallback for corrupt JSON and never throws', () => {
    localStorage.setItem('accountFilters', '{not json');
    expect(getJSON('accountFilters', { a: 1 })).toEqual({ a: 1 });
    localStorage.setItem('accountFilters', 'null');
    expect(getJSON('accountFilters', { a: 1 })).toEqual({ a: 1 });
  });
});

describe('unavailable or full storage', () => {
  it('keeps the value in memory when setItem hits the quota', () => {
    vi.spyOn(FakeStorage.prototype, 'setItem').mockImplementation(() => { throw new DOMException('full', 'QuotaExceededError'); });
    setString('notesSortOrder', 'updated');
    expect(getString('notesSortOrder')).toBe('updated');
    removeKey('notesSortOrder');
    expect(getString('notesSortOrder')).toBeNull();
  });
  it('works when reading throws (blocked site data)', () => {
    vi.spyOn(FakeStorage.prototype, 'getItem').mockImplementation(() => { throw new Error('denied'); });
    expect(getString('notesSortOrder')).toBeNull();
    expect(getJSON('accountFilters', 5)).toBe(5);
    expect(() => runStorageMigrations()).not.toThrow();
  });
  it('works when the storage object itself is not reachable', () => {
    Object.defineProperty(globalThis, 'localStorage', { configurable: true, get() { throw new Error('SecurityError'); } });
    setString('sidebarCollapsed', 'true');
    expect(getString('sidebarCollapsed')).toBe('true');
    expect(appStorage.getItem('sidebarCollapsed')).toBe('true');
    expect(() => runStorageMigrations()).not.toThrow();
  });
});

describe('storage event', () => {
  it('reports a change made in another tab for the right key only', () => {
    const cb = vi.fn();
    const off = subscribe('sidebarCollapsed', cb);
    localStorage.setItem('sidebarCollapsed', 'true');
    window.dispatchEvent(new StorageEvent('storage', { key: 'accountSort', newValue: 'x' }));
    expect(cb).not.toHaveBeenCalled();
    window.dispatchEvent(new StorageEvent('storage', { key: 'sidebarCollapsed', newValue: 'true' }));
    expect(cb).toHaveBeenCalledWith('true');
    off();
    window.dispatchEvent(new StorageEvent('storage', { key: 'sidebarCollapsed', newValue: 'false' }));
    expect(cb).toHaveBeenCalledTimes(1);
  });
});

describe('migrations', () => {
  it('records the versions and is idempotent', () => {
    runStorageMigrations();
    const first = localStorage.getItem(VERSIONS_KEY);
    expect(JSON.parse(first!).notesSortOrder).toBe(2);
    localStorage.setItem('notesSortOrder', 'custom'); // a choice made after the migration
    runStorageMigrations();
    expect(localStorage.getItem('notesSortOrder')).toBe('custom');
    expect(localStorage.getItem(VERSIONS_KEY)).toBe(first);
  });
  it('turns an old notes order into created once, and keeps a later choice', () => {
    localStorage.setItem('notesSortOrder', 'custom');
    runStorageMigrations();
    expect(initialSort(getString('notesSortOrder'))).toBe('created');
    localStorage.setItem('notesSortOrder', 'updated');
    runStorageMigrations();
    expect(initialSort(getString('notesSortOrder'))).toBe('updated');
  });
  it('keeps a choice marked by the old notesSortMigrated flag and removes the flag', () => {
    localStorage.setItem('notesSortOrder', 'custom');
    localStorage.setItem('notesSortMigrated', '2');
    runStorageMigrations();
    expect(getString('notesSortOrder')).toBe('custom');
    expect(localStorage.getItem('notesSortMigrated')).toBeNull();
  });
  it('moves a saved Bento layout to Bubble with its mode', () => {
    localStorage.setItem('app-layout', 'bento');
    localStorage.setItem('app-mode-bento', 'dark');
    runStorageMigrations();
    expect(localStorage.getItem('app-layout')).toBeNull();
    expect(localStorage.getItem('app-mode-bubble')).toBe('dark');
    expect(localStorage.getItem('app-mode-bento')).toBeNull();
  });
  it('keeps the Bubble appearance when the saved layout was Bubble', () => {
    localStorage.setItem('app-layout', 'bubble');
    localStorage.setItem('app-mode-bubble', 'light');
    localStorage.setItem('app-mode-insights', 'dark');
    runStorageMigrations();
    expect(localStorage.getItem('app-layout')).toBeNull();
    expect(getMode()).toBe('light');
  });
  it('adds personIds to old filter saves without losing a field', () => {
    localStorage.setItem('accountFilters', JSON.stringify({ techsalesId: 7, search: 'acme', onlyWithNotes: true, maskNames: true }));
    localStorage.setItem('globalFilters', JSON.stringify({ personId: 3, personName: 'Alex' }));
    runStorageMigrations();
    const acc = JSON.parse(localStorage.getItem('accountFilters')!);
    expect(acc).toMatchObject({ techsalesId: 7, search: 'acme', onlyWithNotes: true, maskNames: true, personIds: [7] });
    expect(readStoredPersonIds(JSON.parse(localStorage.getItem('globalFilters')!))).toEqual([3]);
  });
  it('leaves corrupt values alone', () => {
    localStorage.setItem('accountFilters', '{broken');
    runStorageMigrations();
    expect(localStorage.getItem('accountFilters')).toBe('{broken');
  });
});

describe('old saved values never hide a feature', () => {
  it.each(['custom', 'updated'])('notes order %s opens as created (stacks and date groups visible)', (value) => {
    localStorage.setItem('notesSortOrder', value);
    runStorageMigrations();
    expect(initialSort(getString('notesSortOrder'))).toBe('created');
  });
  it('an old Insights layout opens in Bubble with its appearance; the filters stay readable', () => {
    localStorage.setItem('app-layout', 'insights');
    localStorage.setItem('app-mode-insights', 'dark');
    localStorage.setItem('app-mode-bubble', 'light');
    localStorage.setItem('app-chrome-insights', 'dark');
    localStorage.setItem('accountFilters', JSON.stringify({ personId: 4, search: 'x', onlyWithNotes: true }));
    localStorage.setItem('globalFilters', JSON.stringify({ techsalesId: 4, search: 'x', onlyWithNotes: true }));
    runStorageMigrations();
    expect(localStorage.getItem('app-layout')).toBeNull();
    expect(getMode()).toBe('dark');
    expect(localStorage.getItem('app-mode-insights')).toBeNull();
    expect(localStorage.getItem('app-chrome-insights')).toBeNull();
    expect(readStoredPersonIds(getJSON('accountFilters', {}))).toEqual([4]);
    expect(readStoredPersonIds(getJSON('globalFilters', {}))).toEqual([4]);
    expect(getJSON<{ search: string }>('accountFilters', { search: '' }).search).toBe('x');
  });
  it('a fresh profile starts with the defaults', () => {
    runStorageMigrations();
    expect(getMode()).toBe('system');
    expect(initialSort(getString('notesSortOrder'))).toBe('created');
  });
});

describe('resetStaleView', () => {
  it('clears view preferences but keeps device data', () => {
    localStorage.setItem('notesSortOrder', 'updated');
    localStorage.setItem('app-mode-bubble', 'dark');
    localStorage.setItem('accountFilters', '{}');
    localStorage.setItem('bublex.agent.history', '[1]');
    localStorage.setItem('bxAccountVisits', '{}');
    localStorage.setItem('other', 'x');
    const removed = resetStaleView();
    expect(removed.sort()).toEqual(['accountFilters', 'app-mode-bubble', 'notesSortOrder']);
    expect(localStorage.getItem('bublex.agent.history')).toBe('[1]');
    expect(localStorage.getItem('bxAccountVisits')).toBe('{}');
    expect(localStorage.getItem('other')).toBe('x');
  });
});

describe('no direct localStorage in the app', () => {
  it('only utils/storage.ts touches localStorage', () => {
    const files = (import.meta as unknown as { glob: (p: string, o: object) => unknown }).glob('../**/*.{ts,tsx}', { query: '?raw', import: 'default', eager: true }) as Record<string, string>;
    const hits = Object.entries(files)
      .filter(([path]) => !/\.test\./.test(path) && path !== './storage.ts' && !path.includes('__tests__'))
      .filter(([, src]) => /\blocalStorage\b/.test(src.split('\n').filter((l: string) => !/^\s*(\/\/|\*|\/\*)/.test(l)).map((l: string) => l.split(' // ')[0]).join('\n')))
      .map(([path]) => path);
    expect(hits).toEqual([]);
  });
});
