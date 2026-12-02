import { describe, expect, it } from 'vitest';
import { migrateStorageKeys } from './storageMigration';

function fakeStorage(initial: Record<string, string>): Storage {
  const map = new Map(Object.entries(initial));
  return {
    get length() { return map.size; },
    key: (i: number) => [...map.keys()][i] ?? null,
    getItem: (k: string) => (map.has(k) ? map.get(k)! : null),
    setItem: (k: string, v: string) => { map.set(k, String(v)); },
    removeItem: (k: string) => { map.delete(k); },
    clear: () => map.clear(),
  } as Storage;
}

describe('migrateStorageKeys', () => {
  it('copies synaptik keys to bublex and removes the old ones, keeping the separator', () => {
    const s = fakeStorage({ 'synaptik.agent.open': '1', 'synaptik-x': 'a', synaptik_y: 'b', 'app-layout': 'keep' });
    migrateStorageKeys(s);
    expect(s.getItem('bublex.agent.open')).toBe('1');
    expect(s.getItem('bublex-x')).toBe('a');
    expect(s.getItem('bublex_y')).toBe('b');
    expect(s.getItem('synaptik.agent.open')).toBeNull();
    expect(s.getItem('app-layout')).toBe('keep');
  });

  it('never overwrites a newer value', () => {
    const s = fakeStorage({ 'synaptik.a': 'old', 'bublex.a': 'new' });
    migrateStorageKeys(s);
    expect(s.getItem('bublex.a')).toBe('new');
    expect(s.getItem('synaptik.a')).toBeNull();
  });

  it('is idempotent', () => {
    const s = fakeStorage({ 'synaptik.a': '1' });
    migrateStorageKeys(s);
    migrateStorageKeys(s);
    expect(s.getItem('bublex.a')).toBe('1');
    expect(s.length).toBe(1);
  });

  it('keeps the old key when writing fails', () => {
    const s = fakeStorage({ 'synaptik.a': '1' });
    s.setItem = () => { throw new Error('quota'); };
    expect(() => migrateStorageKeys(s)).not.toThrow();
    expect(s.getItem('synaptik.a')).toBe('1');
  });
});
