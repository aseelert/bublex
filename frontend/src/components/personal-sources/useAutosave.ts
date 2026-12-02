import { useCallback, useEffect, useRef, useState } from 'react';

const isPlain = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

/** Two waiting patches become one: a section of both (wiki: {path} and wiki: {extra_paths}) is merged, a newer value wins. */
export function mergePatches<T>(older: Partial<T> | null, newer: Partial<T>): Partial<T> {
  const out: Record<string, unknown> = { ...(older ?? {}) };
  for (const [key, value] of Object.entries(newer)) {
    const before = out[key];
    out[key] = isPlain(before) && isPlain(value) ? { ...before, ...value } : value;
  }
  return out as Partial<T>;
}

export type SaveState = 'idle' | 'saving' | 'saved' | 'error';

/**
 * Saves a part of the settings as soon as it changes, so a person does not have to find a Save button.
 *
 * `save(patch)` sends only that part. Calls are queued, one request at a time and the newest patch of a key wins,
 * so quick changes (typing, removing three feeds) arrive in order and never overwrite each other with an older value.
 * `state` tells the UI what to show: "Saving…", "Saved" (for two seconds) or the error.
 */
export function useAutosave<T>(send: (patch: Partial<T>) => Promise<void>, onError?: (message: string) => void) {
  const [state, setState] = useState<SaveState>('idle');
  const queue = useRef<Partial<T> | null>(null);
  const running = useRef(false);
  const timer = useRef<number | undefined>(undefined);
  const mounted = useRef(true);
  useEffect(() => () => { mounted.current = false; window.clearTimeout(timer.current); }, []);

  const drain = useCallback(async () => {
    if (running.current) return;
    running.current = true;
    try {
      while (queue.current) {
        const patch = queue.current;
        queue.current = null;
        if (mounted.current) setState('saving');
        try {
          await send(patch);
          if (mounted.current && !queue.current) {
            setState('saved');
            window.clearTimeout(timer.current);
            timer.current = window.setTimeout(() => mounted.current && setState('idle'), 2000);
          }
        } catch (error) {
          if (mounted.current) setState('error');
          onError?.(error instanceof Error ? error.message : 'Could not save');
        }
      }
    } finally {
      running.current = false;
    }
  }, [send, onError]);

  const save = useCallback((patch: Partial<T>) => {
    queue.current = mergePatches(queue.current, patch);
    void drain();
  }, [drain]);

  return { state, save };
}
