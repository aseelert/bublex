import { useCallback, useEffect, useState } from 'react';
import { getAccountNews, type AccountNews } from '../../../services/api';
import { useAccountGuard } from './useAccountGuard';

/** Headlines from the public feeds matched to the account; reload() downloads the feeds again. */
export function useAccountNews(accountId: number, enabled: boolean | null) {
  const [news, setNews] = useState<AccountNews | null>(null);
  const [busy, setBusy] = useState(false);
  const isCurrent = useAccountGuard(accountId);

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    setNews(null);
    getAccountNews(accountId)
      .then((n) => { if (!cancelled) setNews(n); })
      .catch(() => { if (!cancelled) setNews(null); });
    return () => { cancelled = true; };
  }, [enabled, accountId]);

  const reload = useCallback(async () => {
    setBusy(true);
    try {
      const n = await getAccountNews(accountId, true);
      if (isCurrent(accountId)) setNews(n);
    } catch {
      /* keep the old list */
    } finally {
      if (isCurrent(accountId)) setBusy(false);
    }
  }, [accountId, isCurrent]);

  return { news, busy, reload };
}
