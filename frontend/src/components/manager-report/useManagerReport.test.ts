import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useManagerReport } from './useManagerReport';

const store = vi.hoisted(() => new Map<string, string>());
vi.mock('../../utils/storage', async (original) => ({
  ...(await original<object>()),
  getString: (key: string) => store.get(key) ?? null,
  setString: (key: string, value: string) => { store.set(key, value); },
}));
vi.mock('../../services/api/manager-report.api', () => ({ generateManagerReport: vi.fn(), chatManagerReport: vi.fn(), exportManagerReport: vi.fn() }));

const visit = (day: string) => {
  vi.setSystemTime(new Date(`${day}T10:00:00`));
  return renderHook(() => useManagerReport());
};
const choose = (h: ReturnType<typeof visit>, start: string, end: string) =>
  act(() => h.result.current.setFilters({ ...h.result.current.filters, dateRange: { start, end } }));

beforeEach(() => { store.clear(); vi.useFakeTimers(); });
afterEach(() => vi.useRealTimers());

describe('the period of the manager report on a later visit', () => {
  it('is the last two weeks when nothing was chosen', () => {
    visit('2026-12-10').unmount();
    expect(visit('2026-12-23').result.current.filters.dateRange).toEqual({ start: '2026-12-09', end: '2026-12-23' });
  });

  it('is the week of that day for This week', () => {
    const first = visit('2026-12-10');
    choose(first, '2026-12-07', '2026-12-13');
    first.unmount();
    expect(visit('2026-12-23').result.current.filters.dateRange).toEqual({ start: '2026-12-21', end: '2026-12-27' });
  });

  it('stays as chosen for a custom range', () => {
    const first = visit('2026-12-10');
    choose(first, '2026-10-01', '2026-10-15');
    first.unmount();
    expect(visit('2026-12-23').result.current.filters.dateRange).toEqual({ start: '2026-10-01', end: '2026-10-15' });
  });

  it('is the default when the saved value is old or broken', () => {
    store.set('managerReportFilters', JSON.stringify({ dateRange: null, accountIds: [3] }));
    const { filters } = visit('2026-12-23').result.current;
    expect(filters.dateRange).toEqual({ start: '2026-12-09', end: '2026-12-23' });
    expect(filters.accountIds).toEqual([3]);
  });
});
