import { act, renderHook, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { mergePatches, useAutosave } from './useAutosave';

type Cfg = { a?: number; b?: number };

describe('useAutosave', () => {
  it('sends the change and reports Saved, then goes back to idle', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const send = vi.fn().mockResolvedValue(undefined);
    const { result } = renderHook(() => useAutosave<Cfg>(send));
    act(() => result.current.save({ a: 1 }));
    await waitFor(() => expect(result.current.state).toBe('saved'));
    expect(send).toHaveBeenCalledWith({ a: 1 });
    await act(async () => { await vi.advanceTimersByTimeAsync(2100); });
    expect(result.current.state).toBe('idle');
    vi.useRealTimers();
  });

  it('runs one request at a time, in order, and the newest value of a key wins', async () => {
    const order: string[] = [];
    let release: () => void = () => {};
    const send = vi.fn((patch: Cfg) => new Promise<void>((resolve) => {
      order.push(JSON.stringify(patch));
      if (order.length === 1) release = resolve; else resolve();
    }));
    const { result } = renderHook(() => useAutosave<Cfg>(send));
    act(() => result.current.save({ a: 1 }));
    act(() => result.current.save({ a: 2 }));
    act(() => result.current.save({ a: 3, b: 9 }));
    expect(send).toHaveBeenCalledTimes(1);                       // the others wait for the first request
    await act(async () => { release(); });
    await waitFor(() => expect(send).toHaveBeenCalledTimes(2));
    expect(order).toEqual(['{"a":1}', '{"a":3,"b":9}']);
  });

  it('reports an error and keeps going with the next change', async () => {
    const onError = vi.fn();
    const send = vi.fn().mockRejectedValueOnce(new Error('boom')).mockResolvedValue(undefined);
    const { result } = renderHook(() => useAutosave<Cfg>(send, onError));
    act(() => result.current.save({ a: 1 }));
    await waitFor(() => expect(result.current.state).toBe('error'));
    expect(onError).toHaveBeenCalledWith('boom');
    act(() => result.current.save({ a: 2 }));
    await waitFor(() => expect(result.current.state).toBe('saved'));
  });
});

describe('mergePatches', () => {
  it('merges the same section of two waiting changes and lets the newer value win', () => {
    const merged = mergePatches<{ wiki: { path?: string; extra?: string[] }; skills?: string[] }>(
      { wiki: { path: '~/a' }, skills: ['x'] },
      { wiki: { extra: ['~/b'] }, skills: ['y'] },
    );
    expect(merged).toEqual({ wiki: { path: '~/a', extra: ['~/b'] }, skills: ['y'] });
    expect(mergePatches(null, { skills: ['z'] })).toEqual({ skills: ['z'] });
  });
});
