import { useEffect, useState } from 'react';
import { getFeatureFlags } from '../../services/api/admin.api';

export const PERSONAL_SOURCES_FLAG = 'personal_sources';
export const PRESALES_LOOP_FLAG = 'personal_sources_presales_loop';
export const NEWS_FLAG = 'personal_sources_news';

// One request for every card on the page; Settings fires 'feature-flags-changed' after a toggle.
let pending: Promise<boolean> | null = null;

export function loadPersonalSourcesEnabled(): Promise<boolean> {
  pending ??= getFeatureFlags()
    .then((flags) => !!flags.find((f) => f.key === PERSONAL_SOURCES_FLAG)?.enabled)
    .catch(() => {
      pending = null; // a failed request is retried by the next caller
      return false;
    });
  return pending;
}

export function resetPersonalSourcesEnabled(): void {
  pending = null;
}

if (typeof window !== 'undefined') {
  window.addEventListener('feature-flags-changed', resetPersonalSourcesEnabled);
}

/**
 * Is the feature flag personal_sources on (Settings > Admin > Features)? null while unknown.
 * Off by default, so a missing flag or a failed request counts as off and the UI stays hidden.
 */
export function usePersonalSourcesEnabled(): boolean | null {
  const [enabled, setEnabled] = useState<boolean | null>(null);

  useEffect(() => {
    let cancelled = false;
    const load = () => {
      void loadPersonalSourcesEnabled().then((on) => {
        if (!cancelled) setEnabled(on);
      });
    };
    load();
    // Registered after the module listener above, so the cache is already cleared when this runs.
    window.addEventListener('feature-flags-changed', load);
    return () => {
      cancelled = true;
      window.removeEventListener('feature-flags-changed', load);
    };
  }, []);

  return enabled;
}

/** Is a part of personal sources on? Both flags must be on: personal_sources and the part's own. null while unknown. */
function usePartEnabled(flag: string, byDefault: boolean): boolean | null {
  const [enabled, setEnabled] = useState<boolean | null>(null);

  useEffect(() => {
    let cancelled = false;
    const load = () => {
      void getFeatureFlags()
        .then((flags) => {
          const on = (key: string, fallback: boolean) => flags.find((f) => f.key === key)?.enabled ?? fallback;
          if (!cancelled) setEnabled(on(PERSONAL_SOURCES_FLAG, false) && on(flag, byDefault));
        })
        .catch(() => {
          if (!cancelled) setEnabled(false);
        });
    };
    load();
    window.addEventListener('feature-flags-changed', load);
    return () => {
      cancelled = true;
      window.removeEventListener('feature-flags-changed', load);
    };
  }, [flag, byDefault]);

  return enabled;
}

/** Off hides the PreSales Loop page and its link in the navigation. */
export const usePresalesLoopEnabled = (): boolean | null => usePartEnabled(PRESALES_LOOP_FLAG, true);

/** Off hides the News page and its link in the navigation; nothing is downloaded. */
export const useNewsEnabled = (): boolean | null => usePartEnabled(NEWS_FLAG, false);
