import { describe, expect, it, vi, beforeEach } from 'vitest';
import type { AxiosAdapter } from 'axios';

vi.mock('../../components/common/Toast', () => ({ showToast: vi.fn() }));
import { showToast } from '../../components/common/Toast';
import { apiClient, NETWORK_ERROR_EVENT } from './client';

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
