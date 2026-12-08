import { backoffDelay, isTabVisible } from '../../utils/health/pollPolicy';

/**
 * `refetchInterval` value for a polling query, following the shared poll policy: nothing while the
 * tab is hidden, `baseMs` while all is well, doubling (capped at `maxMs`) while the query keeps
 * failing. Pass `false` as `baseMs` to stop polling.
 */
export function pollInterval(
  baseMs: number | false,
  consecutiveFailures: number,
  maxMs: number,
  visibility: DocumentVisibilityState | undefined = typeof document === 'undefined' ? undefined : document.visibilityState,
): number | false {
  if (baseMs === false || !isTabVisible(visibility)) return false;
  return backoffDelay(baseMs, consecutiveFailures, maxMs);
}
