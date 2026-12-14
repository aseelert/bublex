/**
 * A fresh profile (no saved filters, no open-page memory, never visited) lands on Home, not on a note.
 * The marker is written once the app has started, so only the very first start counts as fresh.
 */
import { appStorage } from '../storage';
export const VISITED_KEY = 'bublex.visited';
const HISTORY_KEYS = ['accountFilters', 'globalFilters', 'notesSortOrder', 'bublex.starter.dismissed', 'bublex.onboarding'];
/** The open-page list lives in sessionStorage (utils/tabs/pageTabs.ts), not in the registered app storage. */
const PAGE_TABS_KEY = 'bxPageTabs';

function sessionStore(): Pick<Storage, 'getItem'> | null {
  try { return typeof sessionStorage === 'undefined' ? null : sessionStorage; } catch { return null; }
}

export function isFreshProfile(
  storage: Pick<Storage, 'getItem'> = appStorage,
  session: Pick<Storage, 'getItem'> | null = sessionStore(),
): boolean {
  try {
    if (storage.getItem(VISITED_KEY)) return false;
    if (session?.getItem(PAGE_TABS_KEY)) return false;
    return !HISTORY_KEYS.some((k) => storage.getItem(k) !== null);
  } catch {
    return false;
  }
}

let startedFresh: boolean | null = null;
/** Decided once per page load, so marking the profile as visited does not flip the answer mid-session. */
export function startedAsFreshProfile(): boolean {
  if (startedFresh === null) startedFresh = isFreshProfile();
  return startedFresh;
}

export function markVisited(storage: Pick<Storage, 'setItem'> = appStorage): void {
  try { storage.setItem(VISITED_KEY, '1'); } catch { /* private window */ }
}

/** Test helper. */
export function resetFreshProfileForTests(): void { startedFresh = null; }
