import { useCallback, useEffect, useRef } from 'react';

/** True when an error comes from an aborted request (not a real failure). */
export function isRequestCanceled(error: unknown): boolean {
  const e = error as { code?: string; name?: string } | null;
  return !!e && (e.code === 'ERR_CANCELED' || e.name === 'CanceledError' || e.name === 'AbortError');
}

/**
 * One abortable request at a time, for AI buttons that stop on a second click.
 * `start()` returns the signal to pass to the API call; `cancel()` aborts it. A caller that
 * resets its own busy flag in `cancel`'s place should skip the reset when `signal.aborted`.
 */
export function useCancelableRequest() {
  const controller = useRef<AbortController | null>(null);
  const start = useCallback((): AbortSignal => {
    controller.current?.abort();
    controller.current = new AbortController();
    return controller.current.signal;
  }, []);
  // leaving the screen stops the request (for a streamed answer: the model too)
  useEffect(() => () => controller.current?.abort(), []);
  const cancel = useCallback(() => {
    controller.current?.abort();
    controller.current = null;
  }, []);
  return { start, cancel };
}
