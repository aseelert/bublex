/**
 * Base Axios Client
 * Shared HTTP client instance for all API calls.
 *
 * Failure handling (rules in utils/api/requestPolicy.ts):
 * - idempotent GETs are retried twice with a short backoff on connection problems and 502/503/504;
 * - a request that never reaches the server tells the connection banner to re-check at once
 *   (window event `bublex:network-error`);
 * - 5xx answers show one error toast (at most one per 10 s). Health probes stay silent.
 * - 401 with code "login_required" (the session ended, or a login was switched on) tells the login gate
 *   to show the login screen (window event `bublex:login-required`). Not for the /auth calls themselves:
 *   there a 401 means "wrong password" and the form shows it.
 */
import axios, { type InternalAxiosRequestConfig } from 'axios';
import { showToast } from '../../components/common/Toast';
import {
  backoffMs,
  changesActivities,
  isNetworkFailure,
  isQuietUrl,
  isServerError,
  shouldRetry,
  shouldToast,
} from '../../utils/api/requestPolicy';
import { isAuthUrl, isLoginRequired } from '../../utils/auth/auth';
import { rejectedFields } from '../../utils/errorHandler';
import { announceLoginRequired } from '../../utils/auth/loginRequired';

export const NETWORK_ERROR_EVENT = 'bublex:network-error';
/** An activity was created, changed or deleted: the numbers in the dock load again (components/common/TopNav.tsx). */
export const ACTIVITIES_CHANGED_EVENT = 'bublex:activities-changed';

export const apiClient = axios.create({
  baseURL: '/api',
  headers: {
    'Content-Type': 'application/json',
  },
});

type RetryConfig = InternalAxiosRequestConfig & { __retryCount?: number };

let lastToastAt = 0;

/** The window that moves the data (MoveDataCard) says itself that the database pauses: no error bubbles there. */
export const databasePause = { expected: false };

apiClient.interceptors.response.use(
  (response) => {
    if (changesActivities(response.config) && typeof window !== 'undefined') window.dispatchEvent(new Event(ACTIVITIES_CHANGED_EVENT));
    return response;
  },
  async (error) => {
    const config = error?.config as RetryConfig | undefined;
    const status: number | undefined = error?.response?.status;
    const failure = {
      method: config?.method,
      url: config?.url,
      status,
      canceled: axios.isCancel(error),
    };

    if (isNetworkFailure(failure) && !isQuietUrl(config?.url) && typeof window !== 'undefined') {
      window.dispatchEvent(new Event(NETWORK_ERROR_EVENT));
    }

    if (isLoginRequired(status, error?.response?.data) && !isAuthUrl(config?.url)) {
      announceLoginRequired();
    }

    if (config) {
      const attempt = config.__retryCount ?? 0;
      if (shouldRetry(failure, attempt)) {
        config.__retryCount = attempt + 1;
        await new Promise((resolve) => setTimeout(resolve, backoffMs(attempt)));
        return apiClient.request(config);
      }
    }

    // The free note limit: one dialog for every way of creating a note (components/common/NoteLimitDialog.tsx)
    const body = error?.response?.data;
    // Windows show `detail` as text; a rejected field answers with a list, which React cannot show
    if (Array.isArray(body?.detail) && !isAuthUrl(config?.url)) body.detail = rejectedFields(body.detail);
    if (status === 402 && body?.error === 'note_limit' && typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('bublex:note-limit', { detail: { detail: String(body.detail ?? ''), count: Number(body.count), limit: Number(body.limit) } }));
    }

    // The first-start window already says that the data folder is missing (components/common/FirstStartSetup.tsx)
    const paused = body?.error === 'database_paused';
    if (isServerError(status) && body?.error !== 'data_folder_missing' && !(paused && databasePause.expected) && !isQuietUrl(config?.url)) {
      const now = Date.now();
      if (shouldToast(lastToastAt, now)) {
        lastToastAt = now;
        // 502 = the AI or another server failed, and `detail` says why
        showToast(paused || (status === 502 && typeof body?.detail === 'string') ? String(body.detail) : `The server hit a problem (error ${status}). Please try again; if it keeps failing, check the server logs.`, 'error');
      }
    }
    return Promise.reject(error);
  },
);
