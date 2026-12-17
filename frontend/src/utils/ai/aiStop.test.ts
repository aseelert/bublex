import { describe, expect, it } from 'vitest';
import {
  AI_REQUEST_HEADER, dockStopAction, isAbortedRequest, isAiStopped, isStoppedAnswer, newAiRequestId, stopTargets, stoppedToast,
} from './aiStop';
import type { AiActivity } from '../../services/api/index-health.api';

const activity = (extra: Partial<AiActivity>): AiActivity => ({
  busy: true,
  ai: { reachable: true, reason: null, message: null, checked_at: 0 },
  ollama: { busy: true, active: [], last_finished_at: null },
  index: { worker_running: true, queued: 0, retrying: 0, active_note_id: null, backlog: 0, embedding_model: 'mxbai-embed-large' },
  reembed_job: { status: 'idle', processed: 0, total: null },
  ...extra,
} as AiActivity);

describe('recognising a stopped AI request', () => {
  it('knows a request aborted in the browser (axios and fetch)', () => {
    expect(isAbortedRequest({ code: 'ERR_CANCELED' })).toBe(true);
    expect(isAbortedRequest({ name: 'CanceledError' })).toBe(true);
    expect(isAbortedRequest({ name: 'AbortError' })).toBe(true);
    expect(isAbortedRequest({ code: 'ERR_NETWORK' })).toBe(false);
    expect(isAbortedRequest(null)).toBe(false);
  });

  it('knows the answer of the backend after a stop from the AI indicator', () => {
    expect(isStoppedAnswer({ response: { status: 499, data: { error: 'ai_stopped' } } })).toBe(true);
    // a streamed answer carries the status on the error itself
    expect(isStoppedAnswer({ status: 499, response: { data: { error: 'ai_stopped' } } })).toBe(true);
    expect(isStoppedAnswer({ response: { status: 499, data: { error: 'other' } } })).toBe(false);
    expect(isStoppedAnswer({ response: { status: 503, data: { error: 'ai_unavailable' } } })).toBe(false);
    expect(isStoppedAnswer(new Error('boom'))).toBe(false);
  });

  it('treats both as "stopped by the user", and nothing else', () => {
    expect(isAiStopped({ name: 'AbortError' })).toBe(true);
    expect(isAiStopped({ response: { status: 499, data: { error: 'ai_stopped' } } })).toBe(true);
    expect(isAiStopped({ response: { status: 500, data: null } })).toBe(false);
    expect(isAiStopped(undefined)).toBe(false);
  });
});

describe('naming a request', () => {
  it('gives every request its own id for the X-AI-Request-Id header', () => {
    expect(AI_REQUEST_HEADER).toBe('X-AI-Request-Id');
    expect(newAiRequestId(() => 'abc')).toBe('ui-abc');
    expect(newAiRequestId()).not.toBe(newAiRequestId());
    expect(newAiRequestId()).toMatch(/^ui-[\w-]{8,}$/);
  });
});

describe('what the X on the AI button stops', () => {
  const summary = { id: 'call:7', title: 'Note summary · Ollama', kind: 'generate' };
  const review = { id: 'job:goal_review', title: 'Goals: year review', kind: 'job' };

  it('has no X when nothing can be stopped', () => {
    expect(stopTargets(null)).toEqual([]);
    expect(dockStopAction(stopTargets(activity({ tasks: [] })))).toBe('none');
  });

  it('stops the only task at once', () => {
    const targets = stopTargets(activity({ tasks: [summary] }));
    expect(targets).toEqual([{ id: 'call:7', title: 'Note summary · Ollama' }]);
    expect(dockStopAction(targets)).toBe('stop');
  });

  it('lets the user choose when several run', () => {
    const targets = stopTargets(activity({ tasks: [summary, review] }));
    expect(targets.map(t => t.id)).toEqual(['call:7', 'job:goal_review']);
    expect(dockStopAction(targets)).toBe('choose');
  });

  it('still works with an older backend that only names the jobs', () => {
    const targets = stopTargets(activity({ stoppable: ['Goals: year review'] }));
    expect(targets).toEqual([{ title: 'Goals: year review' }]);
    expect(dockStopAction(targets)).toBe('stop');
  });

  it('says what was stopped', () => {
    expect(stoppedToast(['Note summary · Ollama'])).toBe('Stopped: Note summary · Ollama. Nothing was saved.');
    expect(stoppedToast(['A', 'B'])).toBe('Stopped: A, B. Nothing was saved.');
    expect(stoppedToast([])).toBe('There was nothing left to stop.');
  });
});
