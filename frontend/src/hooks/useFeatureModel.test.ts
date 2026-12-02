import { renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const getFeatureModels = vi.fn();
const getAISettings = vi.fn();
vi.mock('../services/api/ai-settings.api', () => ({
  getFeatureModels: (...a: unknown[]) => getFeatureModels(...a),
  getAISettings: (...a: unknown[]) => getAISettings(...a),
}));

import { useFeatureModel, resetFeatureModelCache } from './useFeatureModel';

const response = {
  enabled: true,
  features: [{ id: 'summary', label: 'Summary', description: '', provider_id: 'claude', model: 'sonnet' }],
  providers: [
    { id: 'ollama', label: 'Ollama', kind: 'ollama', models: ['gemma4'] },
    { id: 'claude', label: 'Claude', kind: 'anthropic', models: ['sonnet'] },
  ],
};

beforeEach(() => { resetFeatureModelCache(); vi.clearAllMocks(); });

describe('useFeatureModel', () => {
  it('returns the routed provider and model, one request for many hooks', async () => {
    getFeatureModels.mockResolvedValue(response);
    const a = renderHook(() => useFeatureModel('summary'));
    const b = renderHook(() => useFeatureModel('summary'));
    await waitFor(() => expect(a.result.current.ready).toBe(true));
    expect(a.result.current).toMatchObject({ provider: 'Claude', model: 'sonnet', external: true });
    expect(b.result.current.provider).toBe('Claude');
    expect(getFeatureModels).toHaveBeenCalledTimes(1);
  });

  it('shows the local model when the endpoint is missing', async () => {
    getFeatureModels.mockRejectedValue(new Error('404'));
    getAISettings.mockResolvedValue({ chat_model: 'gemma4' });
    const { result } = renderHook(() => useFeatureModel('summary'));
    await waitFor(() => expect(result.current.model).toBe('gemma4'));
    expect(result.current).toMatchObject({ provider: 'Ollama', external: false });
  });

  it('ignores external routes while the flag is off', async () => {
    getFeatureModels.mockResolvedValue({ ...response, enabled: false });
    const { result } = renderHook(() => useFeatureModel('summary'));
    await waitFor(() => expect(result.current.ready).toBe(true));
    expect(result.current.external).toBe(false);
  });
});
