import { useEffect, useState } from 'react';
import { getOpportunitiesSummary } from '../services/api/opportunities.api';
import { DEFAULT_STALE_DAYS } from '../utils/opportunity/pipeline';

const REFRESH_MS = 5 * 60 * 1000;

/**
 * Number of open opportunities not checked within `staleDays` (dock badge).
 * One cheap summary request on mount, on every route change and every 5 minutes
 * (paused while the tab is hidden). Failures keep the last value.
 */
export function useStaleOpportunities(pathname: string, staleDays: number = DEFAULT_STALE_DAYS, enabled = true): number {
  const [stale, setStale] = useState(0);

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    const load = () => {
      getOpportunitiesSummary({ stale_days: staleDays })
        .then((s) => { if (!cancelled) setStale(s.stale ?? 0); })
        .catch(() => { /* keep the last value */ });
    };
    load();
    const timer = setInterval(() => { if (!document.hidden) load(); }, REFRESH_MS);
    return () => { cancelled = true; clearInterval(timer); };
  }, [pathname, staleDays, enabled]);

  return stale;
}
