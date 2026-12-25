import { act, renderHook } from '@testing-library/react';
import { expect, it, vi } from 'vitest';

const api = vi.hoisted(() => ({ ask: vi.fn() }));
vi.mock('../services/api/index-health.api', () => ({ getAiActivity: api.ask }));

import { refreshAiActivity, useAiActivity } from './useAiActivity';

it('asks again when a refresh comes while an older request runs (#270)', async () => {
  const answers: Array<(value: unknown) => void> = [];
  api.ask.mockImplementation(() => new Promise((resolve) => { answers.push(resolve); }));
  const { result, unmount } = renderHook(() => useAiActivity());
  refreshAiActivity();
  expect(api.ask).toHaveBeenCalledTimes(1);
  await act(async () => { answers[0]({ busy: true, ai: { reachable: true, missing_model: 'phi4' } }); });
  expect(api.ask).toHaveBeenCalledTimes(2);
  await act(async () => { answers[1]({ busy: true, ai: { reachable: true, missing_model: null } }); });
  expect(result.current?.ai?.missing_model).toBeNull();
  unmount();
});
