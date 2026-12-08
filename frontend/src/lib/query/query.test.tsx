import { describe, expect, it, vi, beforeEach } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';
import { QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';

const getAccounts = vi.fn();
const apiPost = vi.fn();
vi.mock('../../services/api/accounts.api', () => ({ getAccounts: (...a: unknown[]) => getAccounts(...a) }));
vi.mock('../../services/api/client', () => ({ apiClient: { post: (...a: unknown[]) => apiPost(...a), get: vi.fn() } }));

import { createQueryClient, queryClient } from './queryClient';
import { queryKeys } from './queryKeys';
import { pollInterval } from './pollInterval';
import { useAccountsQuery } from '../../hooks/queries/useAccountsQuery';
import { reindexNotes } from '../../services/api/index-health.api';

const wrap = (client = createQueryClient()) => ({ children }: { children: ReactNode }) => (
  <QueryClientProvider client={client}>{children}</QueryClientProvider>
);

describe('query client defaults', () => {
  it('does not retry, refetch on focus or poll in the background', () => {
    const d = createQueryClient().getDefaultOptions().queries!;
    expect(d.retry).toBe(false);
    expect(d.refetchOnWindowFocus).toBe(false);
    expect(d.refetchIntervalInBackground).toBe(false);
  });
});

describe('queryKeys', () => {
  it('keeps variants under their group key', () => {
    expect(queryKeys.accounts.list({ a: 1 })).toEqual(['accounts', 'list', { a: 1 }]);
    expect(queryKeys.accounts.list({}).slice(0, 1)).toEqual(queryKeys.accounts.all);
    expect(queryKeys.indexHealth.detail().slice(0, 1)).toEqual(queryKeys.indexHealth.all);
  });
});

describe('pollInterval', () => {
  it('pauses while hidden, backs off on failures, stops on false', () => {
    expect(pollInterval(3000, 0, 60000, 'visible')).toBe(3000);
    expect(pollInterval(3000, 0, 60000, 'hidden')).toBe(false);
    expect(pollInterval(3000, 2, 60000, 'visible')).toBe(12000);
    expect(pollInterval(3000, 10, 60000, 'visible')).toBe(60000);
    expect(pollInterval(false, 0, 60000, 'visible')).toBe(false);
  });
});

describe('useAccountsQuery', () => {
  beforeEach(() => {
    getAccounts.mockReset();
    queryClient.clear();
  });

  it('shares one request between components and refetches after invalidation', async () => {
    getAccounts.mockResolvedValue([{ id: 1, name: 'Acme Retail' }]);
    const client = createQueryClient();
    const a = renderHook(() => useAccountsQuery(), { wrapper: wrap(client) });
    const b = renderHook(() => useAccountsQuery(), { wrapper: wrap(client) });
    await waitFor(() => expect(a.result.current.data).toHaveLength(1));
    await waitFor(() => expect(b.result.current.data).toHaveLength(1));
    expect(getAccounts).toHaveBeenCalledTimes(1);
    await client.invalidateQueries({ queryKey: queryKeys.accounts.all });
    await waitFor(() => expect(getAccounts).toHaveBeenCalledTimes(2));
  });
});

describe('mutations invalidate', () => {
  it('reindexNotes invalidates the index health key', async () => {
    apiPost.mockResolvedValue({ data: { scope: 'all', queued: 1 } });
    const spy = vi.spyOn(queryClient, 'invalidateQueries');
    await reindexNotes('all');
    expect(spy).toHaveBeenCalledWith({ queryKey: queryKeys.indexHealth.all });
  });
});
