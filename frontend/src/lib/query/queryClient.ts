/**
 * The one shared TanStack Query client (see docs/contributing.md, "Server data with React Query").
 *
 * Defaults, and why:
 * - `retry: false`: the axios client already retries idempotent GETs (rules in
 *   utils/api/requestPolicy.ts), so retrying here too would multiply the requests.
 * - `refetchOnWindowFocus: false`: no request storm when the user switches windows; polling
 *   queries use `refetchInterval` and pause while the tab is hidden (utils/health/pollPolicy.ts).
 * - `staleTime` 30 s: a list opened twice in a row is not fetched twice.
 */
import { QueryClient } from '@tanstack/react-query';

export const QUERY_STALE_MS = 30_000;

export function createQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: {
        retry: false,
        refetchOnWindowFocus: false,
        refetchIntervalInBackground: false,
        staleTime: QUERY_STALE_MS,
        gcTime: 5 * 60_000,
      },
    },
  });
}

/** App-wide instance; API mutation functions use it to invalidate the keys they change. */
export const queryClient = createQueryClient();
