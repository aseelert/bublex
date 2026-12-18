/**
 * Tells the login gate (components/auth/AuthGate.tsx) that the server refused a call because a login
 * is required. The axios client does it for every API module; `fetchApi` does it for the few places
 * that call `fetch` directly (streams, the database browsers).
 */
import { isAuthUrl, isLoginRequired, LOGIN_REQUIRED_EVENT } from './auth';

export function announceLoginRequired(): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new Event(LOGIN_REQUIRED_EVENT));
}

/** `fetch` that reports a "login required" answer. The response is returned unchanged. */
export async function fetchApi(input: string, init?: RequestInit): Promise<Response> {
  const response = await fetch(input, init);
  if (response.status === 401 && !isAuthUrl(input)) {
    try {
      const data: unknown = await response.clone().json();
      if (isLoginRequired(response.status, data)) announceLoginRequired();
    } catch { /* not JSON: some other 401 */ }
  }
  return response;
}
