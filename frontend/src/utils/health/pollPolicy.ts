/**
 * Shared rules for the background pollers (notifications, AI activity, app health):
 * nothing is polled while the tab is hidden, and a poller that keeps failing slows down
 * (doubling, capped) instead of hammering a backend that does not answer.
 */

/** True when the tab is on screen (or when there is no document, e.g. in tests). */
export function isTabVisible(state: DocumentVisibilityState | undefined): boolean {
  return state !== 'hidden';
}

/**
 * Delay before the next poll: `baseMs` while all is well; after `failures` failed polls in a row
 * it doubles per failure, up to `maxMs`. `freeFailures` failures are tolerated at the base rate.
 */
export function backoffDelay(baseMs: number, failures: number, maxMs: number, freeFailures = 0): number {
  const over = failures - freeFailures;
  if (over <= 0) return baseMs;
  return Math.min(maxMs, baseMs * 2 ** over);
}
