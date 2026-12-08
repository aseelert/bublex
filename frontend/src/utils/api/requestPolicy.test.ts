import { describe, expect, it } from 'vitest';
import { backoffMs, isNetworkFailure, isServerError, shouldRetry, shouldToast } from './requestPolicy';

describe('requestPolicy', () => {
  it('retries idempotent GETs on network errors and 502/503/504 only', () => {
    expect(shouldRetry({ method: 'get', url: '/notes' }, 0)).toBe(true);
    expect(shouldRetry({ method: 'get', url: '/notes', status: 503 }, 1)).toBe(true);
    expect(shouldRetry({ method: 'get', url: '/notes', status: 500 }, 0)).toBe(false);
    expect(shouldRetry({ method: 'get', url: '/notes', status: 404 }, 0)).toBe(false);
  });
  it('never retries writes, probes, cancels or past the limit', () => {
    expect(shouldRetry({ method: 'post', url: '/notes' }, 0)).toBe(false);
    expect(shouldRetry({ method: 'delete', url: '/notes/1', status: 503 }, 0)).toBe(false);
    expect(shouldRetry({ method: 'get', url: '/admin/version' }, 0)).toBe(false);
    expect(shouldRetry({ method: 'get', url: '/notes', canceled: true }, 0)).toBe(false);
    expect(shouldRetry({ method: 'get', url: '/notes' }, 2)).toBe(false);
  });
  it('backs off exponentially', () => {
    expect(backoffMs(1)).toBe(backoffMs(0) * 2);
  });
  it('classifies failures', () => {
    expect(isNetworkFailure({})).toBe(true);
    expect(isNetworkFailure({ status: 500 })).toBe(false);
    expect(isNetworkFailure({ canceled: true })).toBe(false);
    expect(isServerError(500)).toBe(true);
    expect(isServerError(404)).toBe(false);
    expect(isServerError(undefined)).toBe(false);
  });
  it('limits toasts to one per cooldown', () => {
    expect(shouldToast(0, 20_000)).toBe(true);
    expect(shouldToast(15_000, 20_000)).toBe(false);
  });
});
