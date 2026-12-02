import { useEffect, useState } from 'react';
import { getFeatureFlags } from '../../services/api/admin.api';

export const ACCOUNT_EXPORT_FLAG = 'account_export_import';

/**
 * Is the feature flag account_export_import on (Settings > Admin > Features)?
 * null while unknown. Unlike the other flags this one is off by default, so a missing flag or a failed
 * request counts as off and the UI stays hidden.
 */
export function useAccountExportEnabled(): boolean | null {
  const [enabled, setEnabled] = useState<boolean | null>(null);

  useEffect(() => {
    let cancelled = false;
    const load = () => {
      getFeatureFlags()
        .then((flags) => {
          if (!cancelled) setEnabled(!!flags.find((f) => f.key === ACCOUNT_EXPORT_FLAG)?.enabled);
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
  }, []);

  return enabled;
}
