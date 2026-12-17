/**
 * Stopping AI work.
 *
 * `stoppable(signal)` is the axios config for an AI call the user can stop: it names the request with a header and,
 * when the signal is aborted (Stop button, leaving the screen), tells the backend to stop the model call of exactly
 * this request. The backend also notices the dropped connection; the explicit call makes the stop certain through
 * every proxy. `stopAiTask` is the X on the AI indicator.
 */
import type { AxiosRequestConfig } from 'axios';
import { apiClient } from './client';
import { AI_REQUEST_HEADER, newAiRequestId } from '../../utils/ai/aiStop';

/** Stop one task (`call:<n>` / `job:<name>` from GET /index/activity) or, without an id, everything. */
export const stopAiTask = async (id?: string): Promise<{ stopped: string[] }> =>
  (await apiClient.post('/index/activity/stop', id ? { id } : undefined)).data;

/** Tell the backend to stop the model calls of one request. Fire and forget: the UI does not wait for it. */
export function stopAiRequest(requestId: string): void {
  try {
    void fetch('/api/index/activity/stop', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ request_id: requestId }),
      keepalive: true, // also sent while the page is being left
    }).catch(() => undefined);
  } catch {
    // no fetch (very old webview): the dropped connection still stops it
  }
}

/** Header for a request the user can stop; aborting `signal` stops the model on the server too. */
export function aiRequestHeaders(signal?: AbortSignal): Record<string, string> {
  if (!signal) return {};
  const id = newAiRequestId();
  if (signal.aborted) return { [AI_REQUEST_HEADER]: id };
  signal.addEventListener('abort', () => stopAiRequest(id), { once: true });
  return { [AI_REQUEST_HEADER]: id };
}

/** Axios config for an AI call the user can stop. Without a signal it changes nothing. */
export function stoppable(signal?: AbortSignal, config: AxiosRequestConfig = {}): AxiosRequestConfig {
  if (!signal) return config;
  return { ...config, signal, headers: { ...(config.headers ?? {}), ...aiRequestHeaders(signal) } };
}
