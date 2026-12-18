/**
 * Login API
 * The owner password, the "Require login" switch, recovery codes, sessions and script tokens.
 *
 * The session is an HttpOnly cookie the backend sets; nothing here stores a password, code or token,
 * and they travel in the request body only (never in the address).
 */
import { apiClient } from './client';
import type { AuthScriptToken, AuthSession, AuthStatus, AuthStatusWithCodes, TotpSetup } from '../../types';

/** What to show: the login screen, the first setup, or the app. Asked before the app renders, so it gives up after 5 s. */
export const getAuthStatus = async (): Promise<AuthStatus> => {
  const response = await apiClient.get('/auth/status', { timeout: 5000, headers: { 'Cache-Control': 'no-cache' } });
  return response.data;
};

/** First password, with the setup code from the Bublex log. The answer carries the recovery codes once. */
export const setupFirstPassword = async (setupCode: string, password: string): Promise<AuthStatusWithCodes> => {
  const response = await apiClient.post('/auth/setup', { setup_code: setupCode, password });
  return response.data;
};

/**
 * The password. With the second factor on, the answer is a 401 with `code: "second_factor_required"` and a
 * login ticket (see `secondFactorTicket`); the code then goes to `logInWithCode`.
 */
export const logIn = async (password: string): Promise<AuthStatus> => {
  const response = await apiClient.post('/auth/login', { password });
  return response.data;
};

/** The second step of the login: the ticket from `logIn` and the 6-digit code from the authenticator app. */
export const logInWithCode = async (loginTicket: string, code: string): Promise<AuthStatus> => {
  const response = await apiClient.post('/auth/login/code', { login_ticket: loginTicket, code });
  return response.data;
};

/** Forgot the password: one recovery code sets a new one and logs in. */
export const recoverPassword = async (recoveryCode: string, password: string): Promise<AuthStatus> => {
  const response = await apiClient.post('/auth/recover', { recovery_code: recoveryCode, password });
  return response.data;
};

export const logOut = async (): Promise<void> => {
  await apiClient.post('/auth/logout');
};

/** Set the first password (the answer then carries the recovery codes once) or change it (needs the current one). */
export const setOwnerPassword = async (password: string, currentPassword?: string): Promise<AuthStatusWithCodes> => {
  const response = await apiClient.post('/auth/password', { password, current_password: currentPassword || null });
  return response.data;
};

/** The switch "Require login"; the password confirms it. */
export const setRequireLogin = async (enabled: boolean, password: string): Promise<AuthStatus> => {
  const response = await apiClient.put('/auth/require-login', { enabled, password });
  return response.data;
};

/** New recovery codes; the old ones stop working. */
export const createRecoveryCodes = async (password: string): Promise<string[]> => {
  const response = await apiClient.post('/auth/recovery-codes', { password });
  return response.data.recovery_codes;
};

export const getAuthSessions = async (): Promise<AuthSession[]> => {
  const response = await apiClient.get('/auth/sessions');
  return response.data.sessions;
};

export const endAuthSession = async (id: number): Promise<void> => {
  await apiClient.delete(`/auth/sessions/${id}`);
};

export const endOtherAuthSessions = async (): Promise<number> => {
  const response = await apiClient.post('/auth/sessions/end-others');
  return response.data.ended;
};

export const getScriptTokens = async (): Promise<AuthScriptToken[]> => {
  const response = await apiClient.get('/auth/tokens');
  return response.data.tokens;
};

/** A token for scripts. The value is in this answer only; it cannot be read again. */
export const createScriptToken = async (name: string, password: string): Promise<{ token: string; name: string }> => {
  const response = await apiClient.post('/auth/tokens', { name, password });
  return response.data;
};

export const deleteScriptToken = async (id: number): Promise<void> => {
  await apiClient.delete(`/auth/tokens/${id}`);
};

/** A new token for the calendar subscription address; calendars subscribed with the old address stop updating. */
export const renewFeedToken = async (password: string): Promise<void> => {
  await apiClient.post('/auth/feed-token', { password });
};

/** Second factor, step 1: a new secret as QR code. The login does not change until `confirmTotp`. */
export const startTotp = async (password: string): Promise<TotpSetup> => {
  const response = await apiClient.post('/auth/totp/start', { password });
  return response.data;
};

/** Second factor, step 2: one code from the authenticator app switches it on. */
export const confirmTotp = async (code: string): Promise<AuthStatus> => {
  const response = await apiClient.post('/auth/totp/confirm', { code });
  return response.data;
};

/** Switch the second factor off; the password confirms it. */
export const disableTotp = async (password: string): Promise<AuthStatus> => {
  const response = await apiClient.post('/auth/totp/disable', { password });
  return response.data;
};
