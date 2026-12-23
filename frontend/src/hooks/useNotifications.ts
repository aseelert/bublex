import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  dismissAllNotifications,
  dismissNotifications,
  getNotifications,
  restoreNotifications,
  snoozeNotifications,
  type NotificationFeed,
} from '../services/api/notifications.api';
import { showUndoToast } from '../components/common/UndoToast';
import { getActionItem, updateActionItem } from '../services/api/action-items.api';
import { parseEditConflict, withExpectedUpdatedAt } from '../utils/editConflict';
import { dropPersonalRows, useHidePersonalAccounts } from '../utils/account/personalAccounts';
import { withoutKeys } from '../utils/notifications/notifications';
import { backoffDelay, isTabVisible } from '../utils/health/pollPolicy';

/**
 * One shared notification feed for the bell and the Today page (BL-009).
 *
 * - one request every 5 minutes, shared by every component that uses the hook
 * - polling pauses while the tab is hidden and catches up when it becomes visible again
 * - dismiss / snooze update the list at once and are stored on the server; a failed call reloads the feed
 * - `lastAction` holds the keys of the last dismiss / snooze so the UI can offer Undo
 */
const POLL_MS = 5 * 60 * 1000;
const POLL_MAX_BACKOFF_MS = 30 * 60 * 1000;

export interface LastAction {
  keys: string[];
  label: string;
}

interface Snapshot {
  feed: NotificationFeed | null;
  loading: boolean;
  error: string | null;
  lastAction: LastAction | null;
}

let snapshot: Snapshot = { feed: null, loading: false, error: null, lastAction: null };
let subscribers = 0;
let timer: ReturnType<typeof setTimeout> | null = null;
let failures = 0;
let lastFetched = 0;
let inflight: Promise<void> | null = null;
const listeners = new Set<(s: Snapshot) => void>();

function publish(next: Partial<Snapshot>) {
  snapshot = { ...snapshot, ...next };
  listeners.forEach((l) => l(snapshot));
}

export function refreshNotifications(): Promise<void> {
  if (inflight) return inflight;
  publish({ loading: snapshot.feed === null });
  inflight = getNotifications()
    .then((feed) => {
      lastFetched = Date.now();
      failures = 0;
      publish({ feed, loading: false, error: null });
    })
    .catch((err) => {
      console.error('Failed to load notifications:', err);
      failures += 1;
      publish({ loading: false, error: 'Could not load notifications.' });
    })
    .finally(() => {
      inflight = null;
    });
  return inflight;
}

const visible = () => typeof document === 'undefined' || isTabVisible(document.visibilityState);

function startPolling() {
  if (timer || !visible()) return;
  // a timeout chain (not an interval) so a failing backend is asked less and less often
  timer = setTimeout(async () => {
    timer = null;
    await refreshNotifications();
    if (subscribers > 0) startPolling();
  }, backoffDelay(POLL_MS, failures, POLL_MAX_BACKOFF_MS));
}

function stopPolling() {
  if (timer) clearTimeout(timer);
  timer = null;
}

function onVisibility() {
  if (subscribers === 0) return;
  if (visible()) {
    if (Date.now() - lastFetched >= POLL_MS) void refreshNotifications();
    startPolling();
  } else {
    stopPolling();
  }
}

async function runAction(
  keys: string[],
  into: 'dismissed' | 'snoozed',
  label: string,
  call: () => Promise<unknown>,
): Promise<void> {
  if (snapshot.feed) publish({ feed: withoutKeys(snapshot.feed, keys, into), lastAction: { keys, label } });
  try {
    await call();
  } catch (err) {
    console.error('Notification action failed:', err);
    publish({ error: 'That did not work. The list was reloaded.', lastAction: null });
    await refreshNotifications();
  }
}

export const notificationActions = {
  refresh: refreshNotifications,
  dismiss: (keys: string[]) => runAction(keys, 'dismissed', keys.length === 1 ? 'Dismissed' : `Dismissed ${keys.length}`, () => dismissNotifications(keys)),
  snooze: (keys: string[], days: number) =>
    runAction(keys, 'snoozed', days >= 3650 ? 'Hidden until you undo it' : `Snoozed for ${days === 1 ? '1 day' : days === 7 ? '1 week' : days === 30 ? '1 month' : `${days} days`}`, () => snoozeNotifications(keys, days)),
  /** Dismisses every active notification the server knows (not only the ones loaded), then offers Undo in a toast. */
  async dismissAll() {
    try {
      const { keys } = await dismissAllNotifications();
      publish({ lastAction: null });
      if (keys.length) {
        showUndoToast({
          message: `Dismissed ${keys.length} notification${keys.length === 1 ? '' : 's'}`,
          duration: 10000,
          onUndo: async () => {
            try {
              await restoreNotifications(keys);
            } catch (err) {
              console.error('Undo of Dismiss all failed:', err);
              publish({ error: 'Could not undo.' });
            }
            await refreshNotifications();
          },
        });
      }
    } catch (err) {
      console.error('Dismiss all failed:', err);
      publish({ error: 'That did not work. The list was reloaded.' });
    }
    await refreshNotifications();
  },
  async undo() {
    const action = snapshot.lastAction;
    if (!action) return;
    publish({ lastAction: null });
    try {
      await restoreNotifications(action.keys);
    } catch (err) {
      console.error('Undo failed:', err);
      publish({ error: 'Could not undo.' });
    }
    await refreshNotifications();
  },
  /** Restore single keys (from the "dismissed and snoozed" list). */
  async restore(keys: string[]) {
    try {
      await restoreNotifications(keys);
    } catch (err) {
      console.error('Restore failed:', err);
      publish({ error: 'Could not restore.' });
    }
    await refreshNotifications();
  },
  /** Mark an activity done from the Today page, offer Undo, then reload the feed. */
  async completeActivity(activityId: number) {
    try {
      const before = await getActionItem(activityId);
      const done = await updateActionItem(activityId, { status: 'completed' });
      showUndoToast({
        message: 'Activity marked as done', // no title: it may be masked on the page
        onUndo: async () => {
          try {
            await updateActionItem(activityId, withExpectedUpdatedAt({ status: before.status }, done.updated_at));
          } catch (err) {
            console.error('Undo of Done failed:', err);
            publish({ error: parseEditConflict(err) ? 'Not undone: the activity was changed in the meantime.' : 'Could not undo.' });
          }
          await refreshNotifications();
        },
      });
    } catch (err) {
      console.error('Could not complete the activity:', err);
      publish({ error: 'Could not mark the activity as done.' });
    }
    await refreshNotifications();
  },
  clearLastAction: () => publish({ lastAction: null }),
};

/** Subscribe to the shared feed. With `enabled` false the hook does nothing (feature switched off). */
export function useNotifications(enabled = true) {
  const [state, setState] = useState<Snapshot>(snapshot);

  useEffect(() => {
    if (!enabled) return undefined;
    listeners.add(setState);
    setState(snapshot);
    subscribers += 1;
    if (subscribers === 1) document.addEventListener('visibilitychange', onVisibility);
    if (!snapshot.feed || Date.now() - lastFetched >= POLL_MS) void refreshNotifications();
    startPolling();
    return () => {
      listeners.delete(setState);
      subscribers -= 1;
      if (subscribers === 0) {
        stopPolling();
        document.removeEventListener('visibilitychange', onVisibility);
      }
    };
  }, [enabled]);

  const refresh = useCallback(() => refreshNotifications(), []);
  // "Hide personal accounts": their rows are gone from Today, the bell and the Home numbers
  const hidePersonal = useHidePersonalAccounts();
  const feed = useMemo(() => (hidePersonal && state.feed ? dropPersonalRows(state.feed) : state.feed), [hidePersonal, state.feed]);
  return { ...state, feed, refresh, actions: notificationActions };
}
