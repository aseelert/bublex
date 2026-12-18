import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { aiRequestHeaders, stoppable } from './ai-stop.api';
import { AI_REQUEST_HEADER } from '../../utils/ai/aiStop';

describe('an AI call the user can stop', () => {
  const fetchMock = vi.fn();
  beforeEach(() => {
    fetchMock.mockReset();
    fetchMock.mockResolvedValue({ ok: true });
    vi.stubGlobal('fetch', fetchMock);
  });
  afterEach(() => vi.unstubAllGlobals());

  it('changes nothing without a signal', () => {
    expect(stoppable(undefined, { timeout: 5 })).toEqual({ timeout: 5 });
    expect(aiRequestHeaders()).toEqual({});
  });

  it('names the request and keeps the caller\'s config', () => {
    const controller = new AbortController();
    const config = stoppable(controller.signal, { timeout: 600000, params: { refresh: 1 }, headers: { 'X-Other': '1' } });
    expect(config.signal).toBe(controller.signal);
    expect(config.timeout).toBe(600000);
    expect(config.params).toEqual({ refresh: 1 });
    const headers = config.headers as Record<string, string>;
    expect(headers['X-Other']).toBe('1');
    expect(headers[AI_REQUEST_HEADER]).toMatch(/^ui-/);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('tells the backend to stop exactly this request when the signal is aborted, once', () => {
    const controller = new AbortController();
    const id = aiRequestHeaders(controller.signal)[AI_REQUEST_HEADER];
    controller.abort();
    controller.abort();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('/api/index/activity/stop');
    expect(init.method).toBe('POST');
    expect(init.keepalive).toBe(true);
    expect(JSON.parse(init.body)).toEqual({ request_id: id });
  });

  it('does not report a stop for a request that was never sent', () => {
    const controller = new AbortController();
    controller.abort();
    expect(aiRequestHeaders(controller.signal)[AI_REQUEST_HEADER]).toMatch(/^ui-/);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
