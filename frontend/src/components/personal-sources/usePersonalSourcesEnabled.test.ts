import { renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { resetPersonalSourcesEnabled, usePersonalSourcesEnabled, usePresalesLoopEnabled } from './usePersonalSourcesEnabled';

const getFeatureFlags = vi.fn();
vi.mock('../../services/api/admin.api', () => ({ getFeatureFlags: () => getFeatureFlags() }));

describe('usePersonalSourcesEnabled', () => {
  beforeEach(() => {
    getFeatureFlags.mockReset();
    resetPersonalSourcesEnabled();
  });

  it('shares one request between every card on the page', async () => {
    getFeatureFlags.mockResolvedValue([{ key: 'personal_sources', enabled: true }]);
    const a = renderHook(() => usePersonalSourcesEnabled());
    const b = renderHook(() => usePersonalSourcesEnabled());
    const c = renderHook(() => usePersonalSourcesEnabled());
    await waitFor(() => expect(c.result.current).toBe(true));
    expect(a.result.current).toBe(true);
    expect(b.result.current).toBe(true);
    expect(getFeatureFlags).toHaveBeenCalledTimes(1);
  });

  it('asks again after the flags changed in Settings', async () => {
    getFeatureFlags.mockResolvedValueOnce([{ key: 'personal_sources', enabled: true }]).mockResolvedValueOnce([]);
    const { result } = renderHook(() => usePersonalSourcesEnabled());
    await waitFor(() => expect(result.current).toBe(true));
    window.dispatchEvent(new Event('feature-flags-changed'));
    await waitFor(() => expect(result.current).toBe(false));
    expect(getFeatureFlags).toHaveBeenCalledTimes(2);
  });

  it('counts a failed request as off', async () => {
    getFeatureFlags.mockRejectedValue(new Error('offline'));
    const { result } = renderHook(() => usePersonalSourcesEnabled());
    await waitFor(() => expect(result.current).toBe(false));
  });
});

describe('usePresalesLoopEnabled', () => {
  beforeEach(() => {
    getFeatureFlags.mockReset();
  });

  it('is on only when personal sources and the PreSales Loop flag are on', async () => {
    getFeatureFlags.mockResolvedValue([
      { key: 'personal_sources', enabled: true },
      { key: 'personal_sources_presales_loop', enabled: true },
    ]);
    const { result } = renderHook(() => usePresalesLoopEnabled());
    await waitFor(() => expect(result.current).toBe(true));
  });

  it('is off when the PreSales Loop flag is switched off', async () => {
    getFeatureFlags.mockResolvedValue([
      { key: 'personal_sources', enabled: true },
      { key: 'personal_sources_presales_loop', enabled: false },
    ]);
    const { result } = renderHook(() => usePresalesLoopEnabled());
    await waitFor(() => expect(result.current).toBe(false));
  });

  it('is off when personal sources is off, and counts a failed request as off', async () => {
    getFeatureFlags.mockResolvedValueOnce([{ key: 'personal_sources', enabled: false }, { key: 'personal_sources_presales_loop', enabled: true }]);
    const a = renderHook(() => usePresalesLoopEnabled());
    await waitFor(() => expect(a.result.current).toBe(false));
    getFeatureFlags.mockRejectedValueOnce(new Error('offline'));
    const b = renderHook(() => usePresalesLoopEnabled());
    await waitFor(() => expect(b.result.current).toBe(false));
  });
});
