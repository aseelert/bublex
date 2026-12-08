import { useQuery } from '@tanstack/react-query';
import { getIndexHealth, type IndexHealth } from '../../services/api/index-health.api';
import { queryKeys } from '../../lib/query/queryKeys';
import { pollInterval } from '../../lib/query/pollInterval';

export const INDEX_HEALTH_MAX_BACKOFF_MS = 60_000;

/**
 * Vector index health, polled by the poll policy: `intervalFor(data)` gives the base delay (or
 * false for "do not poll"), failures slow it down, a hidden tab pauses it.
 */
export function useIndexHealthQuery(options: {
  timeoutMs?: number;
  intervalFor: (health: IndexHealth | undefined) => number | false;
}) {
  const { timeoutMs, intervalFor } = options;
  return useQuery<IndexHealth>({
    queryKey: queryKeys.indexHealth.detail(),
    queryFn: () => getIndexHealth(timeoutMs),
    staleTime: 0,
    refetchInterval: (query) =>
      pollInterval(intervalFor(query.state.data), query.state.fetchFailureCount, INDEX_HEALTH_MAX_BACKOFF_MS),
  });
}
