/**
 * One-time rename of browser storage keys after the product was renamed from Synaptik to Bublex.
 * Every key starting with "synaptik" (synaptik.*, synaptik-*, synaptik_*) is copied to the same key with
 * "bublex", only when the new key does not exist yet, and the old key is removed afterwards.
 * Never throws and never drops a value; safe to run on every load.
 */

const OLD_PREFIX = 'synaptik';
const NEW_PREFIX = 'bublex';

export function migrateStorageKeys(storage: Storage | undefined = safeLocalStorage()): void {
  if (!storage) return;
  try {
    const keys: string[] = [];
    for (let i = 0; i < storage.length; i += 1) {
      const key = storage.key(i);
      if (key && key.startsWith(OLD_PREFIX)) keys.push(key);
    }
    for (const oldKey of keys) {
      try {
        const newKey = NEW_PREFIX + oldKey.slice(OLD_PREFIX.length);
        const value = storage.getItem(oldKey);
        if (value === null) continue;
        if (storage.getItem(newKey) === null) storage.setItem(newKey, value);
        // The old key goes only once the new key holds a value (copied now or already newer).
        if (storage.getItem(newKey) !== null) storage.removeItem(oldKey);
      } catch {
        /* quota or access problem: leave the old key in place and retry on the next load */
      }
    }
  } catch {
    /* storage unavailable */
  }
}

function safeLocalStorage(): Storage | undefined {
  try {
    return typeof localStorage === 'undefined' ? undefined : localStorage;
  } catch {
    return undefined;
  }
}
