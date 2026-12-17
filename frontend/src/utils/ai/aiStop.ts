/**
 * Pure logic for stopping AI work: recognising a stopped request, the id a request is stopped by, and which task
 * the X of the AI indicator stops. No React, no network (see services/api/ai-stop.api.ts for the calls).
 */
import type { AiActivity } from '../../services/api/index-health.api';

/** The header that names a request to the backend, so a Stop button can stop exactly this request. */
export const AI_REQUEST_HEADER = 'X-AI-Request-Id';
/** What the user reads after a stop. */
export const AI_STOPPED_TEXT = 'Stopped. Nothing was saved.';
export const AI_STOPPED_STATUS = 499;
export const AI_STOPPED_CODE = 'ai_stopped';

/** A random id for one AI request (only has to be unique among the requests that run right now). */
export function newAiRequestId(random: () => string = defaultRandom): string {
  return `ui-${random()}`;
}

function defaultRandom(): string {
  const c = typeof crypto !== 'undefined' ? crypto : undefined;
  if (c && typeof c.randomUUID === 'function') return c.randomUUID();
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
}

interface ErrorShape {
  code?: string;
  name?: string;
  status?: number;
  response?: { status?: number; data?: { error?: string } | null };
}

/** The request was aborted in the browser (Stop button, leaving the screen, a newer request). */
export function isAbortedRequest(error: unknown): boolean {
  const e = error as ErrorShape | null;
  return !!e && (e.code === 'ERR_CANCELED' || e.name === 'CanceledError' || e.name === 'AbortError');
}

/** The backend says the AI call was stopped (the X on the AI indicator, or a stop from another window). */
export function isStoppedAnswer(error: unknown): boolean {
  const e = error as ErrorShape | null;
  if (!e) return false;
  const status = e.response?.status ?? e.status;
  return status === AI_STOPPED_STATUS && e.response?.data?.error === AI_STOPPED_CODE;
}

/**
 * True when an AI request ended because the user stopped it, wherever the stop came from. The caller then puts
 * the screen back to what it showed before the action; it is not a failure and gets no error message.
 */
export function isAiStopped(error: unknown): boolean {
  return isAbortedRequest(error) || isStoppedAnswer(error);
}

export interface AiStopTarget {
  /** `call:<n>` or `job:<name>`; undefined for an older backend, where only "stop everything" exists. */
  id?: string;
  title: string;
}

/** Everything that can be stopped right now, each once. An older backend only names the jobs (no ids). */
export function stopTargets(activity: AiActivity | null | undefined): AiStopTarget[] {
  if (!activity) return [];
  if (activity.tasks) return activity.tasks.map(task => ({ id: task.id, title: task.title }));
  return (activity.stoppable ?? []).map(title => ({ title }));
}

/**
 * What the X on the round AI button does: nothing to stop -> no X; one task -> stop it at once; several ->
 * open the list, where each task has its own X.
 */
export function dockStopAction(targets: AiStopTarget[]): 'none' | 'stop' | 'choose' {
  if (targets.length === 0) return 'none';
  return targets.length === 1 ? 'stop' : 'choose';
}

/** The text of the toast after the X of the indicator was used. */
export function stoppedToast(stopped: string[]): string {
  if (stopped.length === 0) return 'There was nothing left to stop.';
  return `Stopped: ${stopped.join(', ')}. Nothing was saved.`;
}
