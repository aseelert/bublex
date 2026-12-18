import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { isRequestCanceled, useCancelableRequest } from './useCancelableRequest';

const showToast = vi.fn();
vi.mock('../components/common/Toast', () => ({ showToast: (...args: unknown[]) => showToast(...args) }));

describe('isRequestCanceled', () => {
  it('recognises aborted axios and fetch requests', () => {
    expect(isRequestCanceled({ code: 'ERR_CANCELED' })).toBe(true);
    expect(isRequestCanceled({ name: 'CanceledError' })).toBe(true);
    expect(isRequestCanceled({ name: 'AbortError' })).toBe(true);
  });
  it('does not hide real failures', () => {
    expect(isRequestCanceled({ code: 'ERR_NETWORK' })).toBe(false);
    expect(isRequestCanceled(new Error('boom'))).toBe(false);
    expect(isRequestCanceled(null)).toBe(false);
  });
});

describe('useCancelableRequest', () => {
  beforeEach(() => showToast.mockReset());

  it('stop() aborts the running request and says that nothing was saved', () => {
    const { result } = renderHook(() => useCancelableRequest());
    const signal = result.current.start();
    act(() => result.current.stop());
    expect(signal.aborted).toBe(true);
    expect(showToast).toHaveBeenCalledWith('Stopped. Nothing was saved.', 'info');
  });

  it('stop() without a running request does nothing', () => {
    const { result } = renderHook(() => useCancelableRequest());
    act(() => result.current.stop());
    const signal = result.current.start();
    act(() => { result.current.stop(); result.current.stop(); });
    expect(signal.aborted).toBe(true);
    expect(showToast).toHaveBeenCalledTimes(1);
  });

  it('cancel() and a newer request abort silently', () => {
    const { result } = renderHook(() => useCancelableRequest());
    const first = result.current.start();
    const second = result.current.start();
    expect(first.aborted).toBe(true);
    expect(second.aborted).toBe(false);
    act(() => result.current.cancel());
    expect(second.aborted).toBe(true);
    expect(showToast).not.toHaveBeenCalled();
  });

  it('leaving the screen stops the request, and the hook result is stable between renders', () => {
    const { result, rerender, unmount } = renderHook(() => useCancelableRequest());
    const before = result.current;
    rerender();
    expect(result.current).toBe(before);
    const signal = result.current.start();
    unmount();
    expect(signal.aborted).toBe(true);
    expect(showToast).not.toHaveBeenCalled();
  });
});
