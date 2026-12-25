import { useEffect, useState } from 'react';
import { getFeatureFlags } from '../services/api/admin.api';

/**
 * Admin feature flags (Settings → Admin → Features). Fetched once and shared;
 * until the first response — or if the request fails — every feature counts as
 * enabled so the UI never loses functionality because of a flaky request.
 * Settings dispatches `feature-flags-changed` after a toggle to refresh.
 */
let cache: Record<string, boolean> | null = null;
let inflight: Promise<void> | null = null;
const listeners = new Set<(flags: Record<string, boolean>) => void>();

function load(force = false): Promise<void> {
  if (inflight && !force) return inflight;
  inflight = getFeatureFlags()
    .then(flags => {
      cache = Object.fromEntries(flags.map(f => [f.key, f.enabled]));
      listeners.forEach(l => l(cache!));
    })
    .catch(() => { /* keep defaults */ })
    .finally(() => { inflight = null; });
  return inflight;
}

if (typeof window !== 'undefined') {
  window.addEventListener('feature-flags-changed', () => { load(true); });
}

function useFlags(): Record<string, boolean> {
  const [flags, setFlags] = useState<Record<string, boolean>>(cache ?? {});
  useEffect(() => {
    listeners.add(setFlags);
    if (cache) setFlags(cache); else load();
    return () => { listeners.delete(setFlags); };
  }, []);
  return flags;
}

export function useFeatureFlags(): (key: string) => boolean {
  const flags = useFlags();
  return key => flags[key] ?? true;
}

/** For connections to other tools: off until the server says it is on, so a switched-off button never flashes up. */
export function useOptInFeature(key: string): boolean {
  return useFlags()[key] ?? false;
}
