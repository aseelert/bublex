import { describe, expect, it } from 'vitest';
import type { AiActivity } from '../../services/api/index-health.api';
import { nextPollDelay, POLL_BUSY_MS, POLL_IDLE_MS, POLL_MAX_BACKOFF_MS, summarizeAiActivity } from './aiActivity';

const idle: AiActivity = {
  busy: false,
  ollama: { busy: false, active: [], last_finished_at: null },
  index: { worker_running: true, queued: 0, retrying: 0, active_note_id: null, backlog: 0 },
  reembed_job: { status: 'idle', processed: 0, total: null },
};

describe('summarizeAiActivity', () => {
  it('is quiet when nothing runs', () => {
    expect(summarizeAiActivity(null).busy).toBe(false);
    const s = summarizeAiActivity(idle);
    expect(s.busy).toBe(false);
    expect(s.label).toBe('');
  });

  it('names what Ollama is doing and how long', () => {
    const s = summarizeAiActivity({ ...idle, busy: true, ollama: { busy: true, active: [{ kind: 'generate', label: 'writing', seconds: 12.4 }], last_finished_at: null } });
    expect(s.label).toBe('AI working');
    expect(s.detail).toBe('Ollama is writing, 12s so far.');
  });

  it('omits the elapsed time for a fresh request', () => {
    const s = summarizeAiActivity({ ...idle, busy: true, ollama: { busy: true, active: [{ kind: 'embed', label: 'indexing', seconds: 0.8 }], last_finished_at: null } });
    expect(s.detail).toBe('Ollama is indexing.');
  });

  it('shows the index backlog with retries', () => {
    const s = summarizeAiActivity({ ...idle, busy: true, index: { worker_running: true, queued: 2, retrying: 1, active_note_id: 4, backlog: 4 } });
    expect(s.label).toBe('Indexing 4 notes');
    expect(s.detail).toBe('4 notes waiting to be indexed (1 waiting to retry).');
  });

  it('combines Ollama work and backlog in the label', () => {
    const s = summarizeAiActivity({
      ...idle,
      busy: true,
      ollama: { busy: true, active: [{ kind: 'generate', label: 'writing', seconds: 1 }], last_finished_at: null },
      index: { worker_running: true, queued: 1, retrying: 0, active_note_id: null, backlog: 1 },
    });
    expect(s.label).toBe('AI working · 1 note queued');
  });

  it('reports a full re-embed with progress', () => {
    const s = summarizeAiActivity({ ...idle, busy: true, reembed_job: { status: 'running', processed: 12, total: 40 } });
    expect(s.label).toBe('Re-embedding');
    expect(s.detail).toBe('re-embedding 12 of 40 notes.');
  });
});

describe('nextPollDelay', () => {
  it('polls quickly when busy and slowly when idle', () => {
    expect(nextPollDelay(true, 0)).toBe(POLL_BUSY_MS);
    expect(nextPollDelay(false, 0)).toBe(POLL_IDLE_MS);
  });

  it('backs off while the backend does not answer, up to a cap', () => {
    expect(nextPollDelay(true, 1)).toBe(POLL_IDLE_MS);
    expect(nextPollDelay(true, 2)).toBe(POLL_IDLE_MS * 2);
    expect(nextPollDelay(true, 10)).toBe(POLL_MAX_BACKOFF_MS);
  });
});

describe('dock label', () => {
  const base = { busy: true, ollama: { busy: false, active: [], last_finished_at: null }, index: { worker_running: true, queued: 0, retrying: 0, active_note_id: null, backlog: 0 }, reembed_job: { status: 'idle', processed: 0, total: null } };
  it('says what is ongoing in two short lines', () => {
    expect(summarizeAiActivity({ ...base, index: { ...base.index, queued: 11, backlog: 12 } }).dock).toEqual(['Indexing', '12 notes']);
    expect(summarizeAiActivity({ ...base, reembed_job: { status: 'running', processed: 3, total: 40 } }).dock).toEqual(['Re-embed', '3/40']);
    expect(summarizeAiActivity({ ...base, ollama: { busy: true, active: [{ kind: 'generate', label: 'writing', seconds: 2 }], last_finished_at: null } }).dock).toEqual(['AI', 'working']);
    expect(summarizeAiActivity(null).dock).toBeUndefined();
  });
});
