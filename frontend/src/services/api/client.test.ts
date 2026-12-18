import { describe, expect, it, vi, beforeEach } from 'vitest';
import type { AxiosAdapter } from 'axios';

vi.mock('../../components/common/Toast', () => ({ showToast: vi.fn() }));
import { showToast } from '../../components/common/Toast';
import { apiClient, NETWORK_ERROR_EVENT } from './client';
import { LOGIN_REQUIRED_EVENT } from '../../utils/auth/auth';

function fail(config: any, status?: number) {
  const err: any = new Error(status ? `HTTP ${status}` : 'Network Error');
  err.config = config;
  err.isAxiosError = true;
  if (status) err.response = { status, data: {}, headers: {}, config };
  return Promise.reject(err);
}

describe('apiClient failure handling', () => {
  beforeEach(() => {
    vi.mocked(showToast).mockClear();
  });

  it('retries a GET after a network error and succeeds', async () => {
    let calls = 0;
    const adapter: AxiosAdapter = (config) => {
      calls += 1;
      if (calls === 1) return fail(config);
      return Promise.resolve({ data: { ok: true }, status: 200, statusText: 'OK', headers: {}, config });
    };
    const events = vi.fn();
    window.addEventListener(NETWORK_ERROR_EVENT, events);
    const res = await apiClient.get('/notes', { adapter });
    window.removeEventListener(NETWORK_ERROR_EVENT, events);
    expect(res.data).toEqual({ ok: true });
    expect(calls).toBe(2);
    expect(events).toHaveBeenCalled();
  });

  it('does not retry a POST and toasts on 500', async () => {
    let calls = 0;
    const adapter: AxiosAdapter = (config) => { calls += 1; return fail(config, 500); };
    await expect(apiClient.post('/notes', {}, { adapter })).rejects.toBeTruthy();
    expect(calls).toBe(1);
    expect(showToast).toHaveBeenCalledTimes(1);
  });
});

describe('apiClient and a required login', () => {
  const answer = (config: any, status: number, data: unknown) => {
    const err: any = new Error(`HTTP ${status}`);
    err.config = config;
    err.isAxiosError = true;
    err.response = { status, data, headers: {}, config };
    return Promise.reject(err);
  };
  const loginRequired = { detail: 'Login required.', code: 'login_required' };

  it('tells the login gate when a call is refused with "login required"', async () => {
    const seen = vi.fn();
    window.addEventListener(LOGIN_REQUIRED_EVENT, seen);
    const adapter: AxiosAdapter = (config) => answer(config, 401, loginRequired);
    await expect(apiClient.get('/notes', { adapter })).rejects.toBeTruthy();
    await expect(apiClient.post('/notes', {}, { adapter })).rejects.toBeTruthy();
    window.removeEventListener(LOGIN_REQUIRED_EVENT, seen);
    expect(seen).toHaveBeenCalledTimes(2);
  });

  it('stays quiet for the login calls themselves and for other 401 answers', async () => {
    const seen = vi.fn();
    window.addEventListener(LOGIN_REQUIRED_EVENT, seen);
    await expect(apiClient.post('/auth/login', { password: 'x' }, { adapter: (config) => answer(config, 401, { detail: 'Wrong password.' }) })).rejects.toBeTruthy();
    await expect(apiClient.get('/auth/sessions', { adapter: (config) => answer(config, 401, loginRequired) })).rejects.toBeTruthy();
    await expect(apiClient.get('/notes', { adapter: (config) => answer(config, 401, { detail: 'Token missing.' }) })).rejects.toBeTruthy();
    window.removeEventListener(LOGIN_REQUIRED_EVENT, seen);
    expect(seen).not.toHaveBeenCalled();
  });

  it('asks the login status once, without retrying, when the backend is down', async () => {
    let calls = 0;
    const adapter: AxiosAdapter = (config) => { calls += 1; return fail(config); };
    await expect(apiClient.get('/auth/status', { adapter })).rejects.toBeTruthy();
    expect(calls).toBe(1);
  });
});
