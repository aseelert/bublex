import { useCallback, useEffect, useRef, useState } from 'react';
import { useIsActiveTab } from '../../../contexts/PageTabsContext';
import { getAccountNews, type AccountNews } from '../../../services/api';

/** Headlines shown in the News tab. */
export const headlineCount = (news: AccountNews | null) => (news?.customer?.length ?? 0) + (news?.ibm_and_partners?.length ?? 0);

/**
 * Headlines from the public feeds matched to the account; reload() downloads the feeds again.
 * The account page stays open in the background while the user is in Settings, so the answer is asked for again when a
 * feature switch changes, and when the page comes back without headlines (a feed may have been added meanwhile).
 */
export function useAccountNews(accountId: number, enabled: boolean | null) {
  const [news, setNews] = useState<AccountNews | null>(null);
  const [busy, setBusy] = useState(false);
  const seq = useRef(0); // only the latest request may answer
  const active = useIsActiveTab();
  const wasActive = useRef(active);

  const load = useCallback(async (refresh: boolean) => {
    const mine = ++seq.current;
    setBusy(true);
    try {
      const n = await getAccountNews(accountId, refresh);
      if (mine === seq.current) setNews(n);
    } catch {
      /* keep the old list */
    } finally {
      if (mine === seq.current) setBusy(false);
    }
  }, [accountId]);

  useEffect(() => {
    if (!enabled) return;
    const again = () => { void load(false); };
    setNews(null);
    again();
    window.addEventListener('feature-flags-changed', again);
    return () => {
      seq.current += 1;
      window.removeEventListener('feature-flags-changed', again);
    };
  }, [enabled, load]);

  const empty = headlineCount(news) === 0;
  useEffect(() => {
    const cameBack = active && !wasActive.current;
    wasActive.current = active;
    if (cameBack && enabled && empty) void load(false);
  }, [active, enabled, empty, load]);

  const reload = useCallback(() => load(true), [load]);
  return { news, busy, reload };
}
