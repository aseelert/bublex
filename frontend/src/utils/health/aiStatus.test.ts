import { describe, expect, it } from 'vitest';
import type { AiActivity } from '../../services/api/index-health.api';
import { describeAiError, isAiUnavailableError, summarizeAiStatus } from './aiStatus';

const base: AiActivity = {
  busy: false,
  ollama: { busy: false, active: [], last_finished_at: null },
  index: { worker_running: true, queued: 0, retrying: 0, active_note_id: null, backlog: 0 },
  reembed_job: { status: 'idle', processed: 0, total: null },
};

describe('summarizeAiStatus', () => {
  it('is unknown before the first answer and on an older backend', () => {
    expect(summarizeAiStatus(null).state).toBe('unknown');
    expect(summarizeAiStatus(base).state).toBe('unknown');
  });
  it('is ok when reachable', () => {
    const s = summarizeAiStatus({ ...base, ai: { reachable: true, reason: null, message: null, checked_at: 1 } });
    expect(s.state).toBe('ok');
    expect(s.label).toBe('AI ready');
  });
  it('names the model that is missing instead of saying ready', () => {
    const s = summarizeAiStatus({ ...base, ai: { reachable: true, reason: null, message: null, checked_at: 1, missing_model: 'llama3.2' } });
    expect(s.state).toBe('no-model');
    expect(s.label).toBe('AI model missing');
    expect(s.detail).toContain('llama3.2');
  });
  it('is down with the reason when not reachable', () => {
    const s = summarizeAiStatus({ ...base, ai: { reachable: false, reason: 'ai_unavailable', message: 'Ollama is not reachable', checked_at: 1 } });
    expect(s.state).toBe('down');
    expect(s.detail).toContain('Ollama is not reachable');
  });
});

describe('AI switched off (feature flag ai)', () => {
  it('shows AI off, not an alarm, while the switch is off', () => {
    const s = summarizeAiStatus({ ...base, ai: { reachable: false, reason: 'ai_off', message: 'AI is switched off', checked_at: 1 } });
    expect(s.state).toBe('off');
    expect(s.label).toBe('AI off');
  });
  it('turns the 503 ai_off answer into one clear sentence', () => {
    const err = { response: { status: 503, data: { error: 'ai_off', detail: 'AI is switched off' } } };
    const info = describeAiError(err, 'summarize this note');
    expect(info.kind).toBe('off');
    expect(info.message).toContain('AI is switched off');
    expect(info.message).toContain('summarize this note');
    expect(isAiUnavailableError(err)).toBe(false);
  });
});

describe('describeAiError', () => {
  it('recognises the 503 ai_unavailable shape', () => {
    const err = { response: { status: 503, data: { error: 'ai_unavailable', detail: 'Ollama is not reachable' } } };
    expect(isAiUnavailableError(err)).toBe(true);
    expect(describeAiError(err, 'summarize this note').message).toContain('summarize this note');
  });
  it('keeps provider messages of a 502 and hides raw 500 text', () => {
    expect(describeAiError({ response: { status: 502, data: { detail: 'Claude rejected the key' } } }, 'x').message).toBe('Claude rejected the key');
    const raw = describeAiError({ response: { status: 500, data: { detail: 'Traceback boom' } } }, 'summarize the note');
    expect(raw.kind).toBe('failed');
    expect(raw.message).not.toContain('Traceback');
  });
  it('says plainly that a stop by the user is not a failure', () => {
    const stopped = describeAiError({ response: { status: 499, data: { error: 'ai_stopped', detail: 'Stopped by you. Nothing was saved.' } } }, 'summarize this note');
    expect(stopped).toEqual({ kind: 'stopped', message: 'Stopped. Nothing was saved.' });
  });
  it('handles errors without a response', () => {
    expect(describeAiError(new Error('Network Error'), 'summarize the note').kind).toBe('failed');
  });
});
