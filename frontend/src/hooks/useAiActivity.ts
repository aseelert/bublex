import { useSyncExternalStore } from 'react';
import { getAiActivity, type AiActivity } from '../services/api/index-health.api';
import { nextPollDelay } from '../utils/health/aiActivity';
import { isTabVisible } from '../utils/health/pollPolicy';

/**
 * One shared poller for "what is the AI doing" (BL-022). Every component that calls
 * `useAiActivity` reads the same snapshot, so the header chip and the Settings card cost a single
 * request stream. Polling starts with the first subscriber and stops with the last, runs every
 * 3 s only while something is busy (30 s otherwise), pauses while the tab is hidden and backs
 * off when the backend does not answer.
 */
const REQUEST_TIMEOUT_MS = 5_000;

let snapshot: AiActivity | null = null;
let failures = 0;
let timer: ReturnType<typeof setTimeout> | null = null;
let subscribers = 0;
let inFlight = false;
let askAgain = false; // a refresh was asked for while a request ran: its answer may be older
const listeners = new Set<() => void>();

const emit = () => listeners.forEach(listener => listener());

function schedule() {
  if (timer) clearTimeout(timer);
  timer = null;
  if (subscribers === 0) return;
  timer = setTimeout(poll, nextPollDelay(Boolean(snapshot?.busy), failures));
}

async function poll() {
  if (subscribers === 0 || inFlight) return;
  if (typeof document !== 'undefined' && !isTabVisible(document.visibilityState)) {
    // Hidden tab: do not poll; the visibility handler resumes immediately.
    timer = null;
    return;
  }
  inFlight = true;
  try {
    snapshot = await getAiActivity(REQUEST_TIMEOUT_MS);
    failures = 0;
  } catch {
    failures += 1;
  } finally {
    inFlight = false;
    emit();
    if (askAgain) { askAgain = false; void poll(); } else schedule();
  }
}

function onVisibility() {
  if (typeof document !== 'undefined' && document.visibilityState === 'visible' && subscribers > 0) {
    if (timer) clearTimeout(timer);
    void poll();
  }
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  subscribers += 1;
  if (subscribers === 1) {
    document.addEventListener('visibilitychange', onVisibility);
    void poll();
  }
  return () => {
    listeners.delete(listener);
    subscribers -= 1;
    if (subscribers === 0) {
      document.removeEventListener('visibilitychange', onVisibility);
      if (timer) clearTimeout(timer);
      timer = null;
    }
  };
}

export function useAiActivity(): AiActivity | null {
  return useSyncExternalStore(subscribe, () => snapshot, () => null);
}

/** Poll now (after an AI request failed or the user pressed Retry) instead of waiting for the next tick. */
export function refreshAiActivity(): void {
  if (subscribers === 0) return;
  if (inFlight) { askAgain = true; return; }
  if (timer) clearTimeout(timer);
  void poll();
}
