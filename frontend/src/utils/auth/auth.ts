/**
 * Pure rules of the login: which screen to show, how to read the answers of /api/auth, and the small
 * texts built from them. No network, no React, no storage (passwords and codes are never kept anywhere).
 */
import type { AuthStatus } from '../../types';

/** Window event: an API call was refused because a login is required (see services/api/client.ts). */
export const LOGIN_REQUIRED_EVENT = 'bublex:login-required';

export const RECOVERY_CODE_TOTAL = 8;
export const RECOVERY_CODES_FILE_NAME = 'bublex-recovery-codes.txt';

export type AuthScreen = 'app' | 'login' | 'setup';

/**
 * What to render for a status answer. Without an answer (the backend did not reply) the app is shown
 * as before, so its own connection handling applies and nobody is locked out by a broken screen.
 */
export function screenFor(status: AuthStatus | null | undefined): AuthScreen {
  if (!status || !status.login_required || status.authenticated) return 'app';
  return status.setup_needed ? 'setup' : 'login';
}

/** A real status answer (not, say, a web page a proxy sent instead). */
export function isAuthStatus(value: unknown): value is AuthStatus {
  return !!value && typeof value === 'object'
    && typeof (value as AuthStatus).login_required === 'boolean'
    && typeof (value as AuthStatus).authenticated === 'boolean';
}

/** The backend's "log in first" answer: 401 with code "login_required". */
export function isLoginRequired(status: number | undefined, data: unknown): boolean {
  return status === 401 && !!data && typeof data === 'object' && (data as { code?: unknown }).code === 'login_required';
}

/** The login routes themselves: their 401 means "wrong password", never "show the login screen". */
export function isAuthUrl(url: string | undefined): boolean {
  if (!url) return false;
  let path = url;
  try {
    if (/^https?:\/\//i.test(url)) path = new URL(url).pathname;
  } catch { /* keep the text as it is */ }
  path = path.split('?')[0];
  return /^\/?(api\/)?auth(\/|$)/.test(path);
}

interface ErrorLike {
  response?: { status?: number; data?: unknown; headers?: unknown };
}

/** The `detail` text of an error answer; `fallback` when the server sent none (or never answered). */
export function errorDetail(error: unknown, fallback: string): string {
  const response = (error as ErrorLike | null | undefined)?.response;
  if (!response) return 'Bublex did not answer. Check that it is running, then try again.';
  const detail = (response.data as { detail?: unknown } | null | undefined)?.detail;
  if (typeof detail === 'string' && detail.trim()) return detail;
  // FastAPI validation answers: a list of {msg}
  if (Array.isArray(detail)) {
    const first = detail.find((d) => d && typeof d.msg === 'string');
    if (first) return String(first.msg);
  }
  return fallback;
}

/** Seconds to wait after "too many wrong tries" (429): the Retry-After header, else the number in the text. 0 = no wait. */
export function retryAfterSeconds(error: unknown): number {
  const response = (error as ErrorLike | null | undefined)?.response;
  if (!response || response.status !== 429) return 0;
  const headers = response.headers as { get?: (name: string) => unknown; [key: string]: unknown } | undefined;
  const raw = typeof headers?.get === 'function' ? headers.get('retry-after') : headers?.['retry-after'];
  const fromHeader = Number(raw);
  if (Number.isFinite(fromHeader) && fromHeader > 0) return Math.ceil(fromHeader);
  const detail = (response.data as { detail?: unknown } | null | undefined)?.detail;
  const m = typeof detail === 'string' ? /(\d+)\s*seconds?/.exec(detail) : null;
  return m ? Number(m[1]) : 0;
}

/**
 * The login ticket of a "password right, now the code" answer (401 with `code: "second_factor_required"`),
 * or null for any other answer.
 */
export function secondFactorTicket(error: unknown): string | null {
  const response = (error as ErrorLike | null | undefined)?.response;
  if (!response || response.status !== 401) return null;
  const data = response.data as { code?: unknown; login_ticket?: unknown } | null | undefined;
  if (!data || data.code !== 'second_factor_required' || typeof data.login_ticket !== 'string' || !data.login_ticket) return null;
  return data.login_ticket;
}

/** The code step ended (too slow, five wrong codes, or another address): the password must be entered again. */
export function loginTicketEnded(error: unknown): boolean {
  const response = (error as ErrorLike | null | undefined)?.response;
  if (!response || response.status !== 401) return false;
  return (response.data as { code?: unknown } | null | undefined)?.code === 'login_ticket_expired';
}

/** Only the digits of a typed code ("123 456" -> "123456"), at most 6. */
export function cleanTotpCode(value: string): string {
  return value.replace(/\D/g, '').slice(0, 6);
}

/** The key of the authenticator app in groups of four, easier to type by hand. */
export function groupSecret(secret: string): string {
  return secret.replace(/\s/g, '').replace(/(.{4})(?=.)/g, '$1 ');
}

/** Why a new password cannot be sent yet, in the user's words; null when it is fine. */
export function passwordProblem(password: string, repeat: string, minLength: number): string | null {
  if (password.length < minLength) return `The password needs at least ${minLength} characters.`;
  if (password !== repeat) return 'The two passwords are not the same.';
  return null;
}

/** "Chrome on Mac", "Bublex app on Mac", "Safari on iPhone", "curl": a simple guess from the user agent. */
export function userAgentLabel(userAgent?: string | null): string {
  const ua = (userAgent ?? '').trim();
  if (!ua) return 'Unknown browser';
  const os = /iPhone|iPod/.test(ua) ? 'iPhone'
    : /iPad/.test(ua) ? 'iPad'
    : /Android/.test(ua) ? 'Android'
    : /Macintosh|Mac OS X/.test(ua) ? 'Mac'
    : /Windows/.test(ua) ? 'Windows'
    : /CrOS/.test(ua) ? 'ChromeOS'
    : /Linux|X11/.test(ua) ? 'Linux'
    : '';
  let app: string;
  if (/BublexApp\//.test(ua)) app = 'Bublex app';
  else if (/Edg(e|A|iOS)?\//.test(ua)) app = 'Edge';
  else if (/OPR\/|Opera/.test(ua)) app = 'Opera';
  else if (/Firefox\/|FxiOS\//.test(ua)) app = 'Firefox';
  else if (/Chrome\/|CriOS\/|Chromium\//.test(ua)) app = 'Chrome';
  else if (/Safari\//.test(ua)) app = 'Safari';
  else if (/^curl\//i.test(ua)) app = 'curl';
  else if (/^python|aiohttp|httpx/i.test(ua)) app = 'Python script';
  else if (/^Mozilla\//.test(ua)) app = 'Browser';
  else app = ua.split(/[\s/]/)[0].slice(0, 30) || 'Unknown browser';
  return os ? `${app} on ${os}` : app;
}

/** A time from the login API (Unix seconds) as the settings pages show dates; "never" when empty. */
export function formatAuthTime(seconds: number | null | undefined, locale?: string): string {
  if (seconds === null || seconds === undefined || !Number.isFinite(seconds) || seconds <= 0) return 'never';
  return new Date(seconds * 1000).toLocaleString(locale);
}

const pad = (n: number) => String(n).padStart(2, '0');

/** The text file offered by "Download" next to the recovery codes. */
export function recoveryCodesText(codes: readonly string[], created: Date = new Date()): string {
  const day = `${pad(created.getDate())}.${pad(created.getMonth() + 1)}.${created.getFullYear()}`;
  const time = `${pad(created.getHours())}:${pad(created.getMinutes())}`;
  return [
    'Bublex recovery codes',
    `Created ${day} ${time}`,
    '',
    'Each code works once. If you forget the password, choose "Forgot your password?" on the',
    'login page and enter one of these codes to set a new password.',
    'Keep this file somewhere safe, not on the computer Bublex runs on.',
    '',
    ...codes.map((code, i) => `${String(i + 1).padStart(2, ' ')}. ${code}`),
    '',
  ].join('\n');
}

/** "3 of 8 left". */
export function recoveryCodesLeftLabel(left: number | null | undefined): string {
  if (left === null || left === undefined) return 'No recovery codes yet';
  return `${left} of ${RECOVERY_CODE_TOTAL} left`;
}
