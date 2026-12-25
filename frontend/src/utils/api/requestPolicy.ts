/**
 * Pure rules behind the shared API client (see services/api/client.ts): which failed requests are
 * retried, how long to wait, and which failures deserve a global error toast. No network, no React.
 */

export const MAX_GET_RETRIES = 2;
const BACKOFF_BASE_MS = 400;

/** Health probes poll on their own schedule: never retry them and never toast about them. */
// The update progress polls through the restart, when failures are expected (Update now).
// The login check runs before the app renders: when the backend is down it must fail at once, so the app can show its own state.
const QUIET_PATHS = ['/admin/version', '/ai-settings/ollama-status', '/index/health', '/admin/update/status', '/auth/status'];

export function isQuietUrl(url: string | undefined): boolean {
  if (!url) return false;
  // the Goals review writes with the AI and shows its own, clearer message when that fails
  if (/\/goal(s|-achievements)\/\d+\/draft/.test(url)) return true;
  return QUIET_PATHS.some((p) => url.includes(p));
}

export interface FailureLike {
  method?: string;
  url?: string;
  /** HTTP status, or undefined when the server never answered (network error, timeout). */
  status?: number;
  canceled?: boolean;
}

export function isNetworkFailure(f: FailureLike): boolean {
  return !f.canceled && f.status === undefined;
}

/** Only idempotent GETs are retried, and only for connection problems and 502/503/504. */
export function shouldRetry(f: FailureLike, attempt: number): boolean {
  if (f.canceled || attempt >= MAX_GET_RETRIES) return false;
  if ((f.method ?? 'get').toLowerCase() !== 'get') return false;
  if (isQuietUrl(f.url)) return false;
  if (f.status === undefined) return true;
  return f.status === 502 || f.status === 503 || f.status === 504;
}

/** A saved change to activities (an AI summary of one changes no number). */
export function changesActivities(f: FailureLike): boolean {
  return (f.method ?? 'get').toLowerCase() !== 'get' && /^\/(recurring-)?action-items\b(?!.*\/summarize)/.test(f.url ?? '');
}

export function backoffMs(attempt: number): number {
  return BACKOFF_BASE_MS * 2 ** attempt;
}

export function isServerError(status: number | undefined): boolean {
  return status !== undefined && status >= 500 && status <= 599;
}

const TOAST_COOLDOWN_MS = 10_000;

/** One toast per cooldown window, so a failing page does not stack ten identical toasts. */
export function shouldToast(lastToastAt: number, now: number): boolean {
  return now - lastToastAt >= TOAST_COOLDOWN_MS;
}
