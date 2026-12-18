import { useEffect } from 'react';
import { useAiEnabled } from './useAiEnabled';
import { useFeatureFlags } from './useFeatureFlags';
import { useIndexHealthQuery } from './queries/useIndexHealthQuery';
import { vectorStoreOff } from '../utils/indexing/indexHealth';

/**
 * Search by meaning (the vector store) on or off, #114. Off when AI is off, when the feature flag `vector_store`
 * is off (Settings → Admin → Features), or when the backend could not open the store at start (`GET /api/index/health`
 * → `vector_store.enabled`). While it is off the UI hides the vector controls (`<html data-vectors="off">`).
 */
export const VECTOR_STORE_FLAG = 'vector_store';

/** Pure, for tests: is search by meaning on, from the two switches and the backend's state (undefined = not known yet). */
export function vectorStoreEnabled(aiOn: boolean, flagOn: boolean, backendOn: boolean | undefined): boolean {
  return aiOn && flagOn && backendOn !== false;
}

export function useVectorStoreEnabled(): boolean {
  const aiOn = useAiEnabled();
  const flags = useFeatureFlags();
  // loaded once (and again when Settings changes a switch); no polling of its own
  const { data, refetch } = useIndexHealthQuery({ timeoutMs: 8000, intervalFor: () => false });
  useEffect(() => {
    const again = () => { void refetch(); };
    window.addEventListener('feature-flags-changed', again);
    return () => window.removeEventListener('feature-flags-changed', again);
  }, [refetch]);
  return vectorStoreEnabled(aiOn, flags(VECTOR_STORE_FLAG), data ? !vectorStoreOff(data) : undefined);
}

/** Keeps `<html data-vectors="on|off">` in step, so CSS hides the index markers and buttons of the notes at once. */
export function useVectorStoreAttribute(): boolean {
  const enabled = useVectorStoreEnabled();
  useEffect(() => {
    document.documentElement.dataset.vectors = enabled ? 'on' : 'off';
  }, [enabled]);
  return enabled;
}
