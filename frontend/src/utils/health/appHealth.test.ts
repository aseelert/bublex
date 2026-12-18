// @vitest-environment node
import { describe, expect, it } from 'vitest';
import {
  BACKEND_FAILURES_BEFORE_DOWN,
  connectivityMessage,
  deriveConnectivity,
  issuesSignature,
  summarizeServiceHealth,
  worstLevel,
} from './appHealth';
import type { IndexHealth } from '../../services/api/index-health.api';

const healthy: IndexHealth = {
  total_notes: 10,
  indexed: 10,
  pending: 0,
  failed: 0,
  unindexed: 0,
  embedding_model_configured: 'm',
  embedding_models_stored: ['m'],
  embedding_model_mismatch: false,
  vector_search_paused: false,
  vector_filters_ready: true,
  stale_model_notes: 0,
  worker: { worker_running: true, queued: 0, retrying: 0, active_note_id: null },
  recent_errors: [],
};

describe('deriveConnectivity', () => {
  it('is offline whenever the browser says so', () => {
    expect(deriveConnectivity(false, 0)).toBe('offline');
    expect(deriveConnectivity(false, 10)).toBe('offline');
  });

  it('tolerates a single failed probe, then reports the backend as down', () => {
    expect(deriveConnectivity(true, BACKEND_FAILURES_BEFORE_DOWN - 1)).toBe('online');
    expect(deriveConnectivity(true, BACKEND_FAILURES_BEFORE_DOWN)).toBe('backend-down');
  });

  it('recovers as soon as a probe succeeds', () => {
    expect(deriveConnectivity(true, 0)).toBe('online');
  });
});

describe('connectivityMessage', () => {
  it('only has text for problem states', () => {
    expect(connectivityMessage('online')).toBeNull();
    expect(connectivityMessage('offline')).toMatch(/offline/i);
    expect(connectivityMessage('backend-down')).toMatch(/backend/i);
  });
});

describe('summarizeServiceHealth', () => {
  it('reports nothing for a healthy system and for unknown answers', () => {
    expect(summarizeServiceHealth({ ollama: { connected: true }, index: healthy })).toEqual([]);
    expect(summarizeServiceHealth({ ollama: null, index: null })).toEqual([]);
    expect(summarizeServiceHealth({})).toEqual([]);
  });

  it('never flags Ollama while AI is switched off', () => {
    expect(summarizeServiceHealth({ ollama: { connected: false, error: 'connection refused' }, index: healthy, aiOn: false })).toEqual([]);
  });

  it('flags Ollama only when it answered "not connected"', () => {
    const issues = summarizeServiceHealth({ ollama: { connected: false, error: 'connection refused' }, index: healthy });
    expect(issues).toHaveLength(1);
    expect(issues[0]).toMatchObject({ key: 'ollama', level: 'error' });
    expect(issues[0].detail).toContain('connection refused');
  });

  it('does not treat normal indexing progress or never-indexed notes as a problem', () => {
    const busy = { ...healthy, pending: 3, unindexed: 4, worker: { ...healthy.worker, queued: 3, active_note_id: 7 } };
    expect(summarizeServiceHealth({ index: busy })).toEqual([]);
  });

  it('flags a stopped worker with waiting notes', () => {
    const stopped = { ...healthy, pending: 2, worker: { ...healthy.worker, worker_running: false } };
    expect(summarizeServiceHealth({ index: stopped }).map(i => i.key)).toEqual(['index-worker']);
    const idle = { ...healthy, worker: { ...healthy.worker, worker_running: false } };
    expect(summarizeServiceHealth({ index: idle })).toEqual([]);
  });

  it('flags failed notes with the latest error and singular/plural wording', () => {
    const one = { ...healthy, failed: 1, recent_errors: [{ note_id: 1, title: 't', error: 'milvus unavailable' }] };
    const [issue] = summarizeServiceHealth({ index: one });
    expect(issue.label).toBe('1 note could not be indexed');
    expect(issue.detail).toContain('milvus unavailable');
    expect(summarizeServiceHealth({ index: { ...healthy, failed: 3 } })[0].label).toBe('3 notes could not be indexed');
  });

  it('flags an embedding model change as a warning', () => {
    const [issue] = summarizeServiceHealth({ index: { ...healthy, embedding_model_mismatch: true, stale_model_notes: 5 } });
    expect(issue).toMatchObject({ key: 'index-model', level: 'warning' });
  });
});

describe('worstLevel and issuesSignature', () => {
  const warn = summarizeServiceHealth({ index: { ...healthy, embedding_model_mismatch: true, stale_model_notes: 1 } });
  const err = summarizeServiceHealth({ ollama: { connected: false } });

  it('ranks errors above warnings', () => {
    expect(worstLevel([])).toBeNull();
    expect(worstLevel(warn)).toBe('warning');
    expect(worstLevel([...warn, ...err])).toBe('error');
  });

  it('gives the same signature regardless of order and a new one when the problem set changes', () => {
    expect(issuesSignature([...warn, ...err])).toBe(issuesSignature([...err, ...warn]));
    expect(issuesSignature(warn)).not.toBe(issuesSignature([...warn, ...err]));
    expect(issuesSignature([])).toBe('');
  });
});
