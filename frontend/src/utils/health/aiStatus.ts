/**
 * Pure logic for the AI status pill and the inline AI errors: is Ollama reachable, and what to tell
 * the user when an AI request failed. No React, no network.
 */
import type { AiActivity } from '../../services/api/index-health.api';
import { AI_STOPPED_TEXT, isStoppedAnswer } from '../ai/aiStop';

export type AiState = 'ok' | 'no-model' | 'down' | 'off' | 'unknown';

export interface AiStatusSummary {
  state: AiState;
  /** Short text for the hover/focus label and the accessible name. */
  label: string;
  detail: string;
}

export const AI_DOWN_HINT = 'AI features are unavailable until Ollama runs again.';
/** The API's error code while AI is switched off (feature flag `ai`, Settings → Admin → Features). */
export const AI_OFF_CODE = 'ai_off';
export const AI_OFF_TEXT = 'AI is switched off (Settings, Admin, Features, AI). Search finds words only.';

/** `unknown` until the first answer, or when the backend predates the reachability field: never claim "down" without proof. */
export function summarizeAiStatus(activity: AiActivity | null | undefined): AiStatusSummary {
  const ai = activity?.ai;
  if (!ai) return { state: 'unknown', label: 'AI status unknown', detail: 'Checking whether Ollama is reachable.' };
  if (ai.reason === AI_OFF_CODE) return { state: 'off', label: 'AI off', detail: AI_OFF_TEXT };
  if (ai.reachable && ai.missing_model) {
    return { state: 'no-model', label: 'AI model missing', detail: `Ollama runs, but the model “${ai.missing_model}” is not installed. Install it or choose another one in Settings, AI.` };
  }
  if (ai.reachable) return { state: 'ok', label: 'AI ready', detail: 'Ollama is reachable.' };
  return { state: 'down', label: 'AI offline', detail: `${ai.message || 'Ollama is not reachable'}. ${AI_DOWN_HINT}` };
}

export interface AiErrorInfo {
  /** `stopped`: the user stopped it (from the AI indicator); it is said plainly and is not a failure. */
  kind: 'unavailable' | 'failed' | 'stopped' | 'off';
  message: string;
}

interface ApiErrorShape {
  response?: { status?: number; data?: { error?: string; detail?: unknown } };
}

/** Turn a failed AI request into text for an inline error. Never shows raw exception text. */
export function describeAiError(error: unknown, action: string): AiErrorInfo {
  const resp = (error as ApiErrorShape | null)?.response;
  if (isStoppedAnswer(error)) return { kind: 'stopped', message: AI_STOPPED_TEXT };
  if (resp?.status === 503 && resp.data?.error === AI_OFF_CODE) {
    return { kind: 'off', message: `AI is switched off (Settings, Admin, Features), so this is not possible: ${action}.` };
  }
  if (resp?.status === 503 && resp.data?.error === 'ai_unavailable') {
    return { kind: 'unavailable', message: `Ollama is not reachable, so this is not possible right now: ${action}.` };
  }
  const detail = resp?.data?.detail;
  if (resp?.status === 502 && typeof detail === 'string' && detail) {
    return { kind: 'failed', message: detail }; // provider failures are written for the user by the backend
  }
  return { kind: 'failed', message: `Could not ${action}. Try again; the server log has the details if it keeps failing.` };
}

export function isAiUnavailableError(error: unknown): boolean {
  return describeAiError(error, '').kind === 'unavailable';
}
