import { useCallback, useEffect, useMemo, useRef } from 'react';
import { showToast } from '../components/common/Toast';
import { AI_STOPPED_TEXT, isAbortedRequest } from '../utils/ai/aiStop';

/** True when an error comes from an aborted request (not a real failure). */
export function isRequestCanceled(error: unknown): boolean {
  return isAbortedRequest(error);
}

/**
 * One abortable request at a time, for AI actions the user can stop.
 * `start()` returns the signal to pass to the API call; `cancel()` aborts it silently (a newer request, leaving
 * the screen); `stop()` is the Stop button: it aborts and tells the user that it was stopped and nothing was saved.
 * Aborting also stops the model on the server (the API call is made with `stoppable(signal)` or a stream).
 * The caller puts its screen back right where it calls `stop()`. In the `finally` of the request it resets its busy
 * flag only when `!signal.aborted` (an aborted request was replaced or already put back), and in `catch` it treats
 * `isAiStopped(error)` as "not a failure": with `!signal.aborted` the stop came from the AI indicator, so the screen
 * is put back there; no error is shown.
 */
export function useCancelableRequest() {
  const controller = useRef<AbortController | null>(null);
  const start = useCallback((): AbortSignal => {
    controller.current?.abort();
    controller.current = new AbortController();
    return controller.current.signal;
  }, []);
  // leaving the screen stops the request, and with it the model
  useEffect(() => () => controller.current?.abort(), []);
  const cancel = useCallback(() => {
    controller.current?.abort();
    controller.current = null;
  }, []);
  const stop = useCallback(() => {
    if (!controller.current) return;
    controller.current.abort();
    controller.current = null;
    showToast(AI_STOPPED_TEXT, 'info');
  }, []);
  return useMemo(() => ({ start, cancel, stop }), [start, cancel, stop]); // stable, so it can be a hook dependency
}
