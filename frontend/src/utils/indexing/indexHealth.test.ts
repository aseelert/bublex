// @vitest-environment node
import { describe, expect, it } from 'vitest';
import type { IndexHealth } from '../../services/api/index-health.api';
import { noteIndexLabel, summarizeIndexHealth, vectorPauseNotice } from './indexHealth';

const base: IndexHealth = {
  total_notes: 10,
  indexed: 10,
  pending: 0,
  failed: 0,
  unindexed: 0,
  embedding_model_configured: 'mxbai-embed-large',
  embedding_models_stored: ['mxbai-embed-large'],
  embedding_model_mismatch: false,
  vector_search_paused: false,
  vector_filters_ready: true,
  stale_model_notes: 0,
  worker: { worker_running: true, queued: 0, retrying: 0, active_note_id: null },
  recent_errors: [],
};

describe('summarizeIndexHealth', () => {
  it('is ok and idle when everything is indexed', () => {
    expect(summarizeIndexHealth(base)).toEqual({ level: 'ok', label: 'All notes indexed', busy: false });
  });

  it('shows progress and keeps polling while notes are pending', () => {
    const s = summarizeIndexHealth({ ...base, indexed: 8, pending: 2, worker: { ...base.worker, queued: 2 } });
    expect(s).toMatchObject({ level: 'working', label: 'Indexing 2 notes…', busy: true });
    expect(summarizeIndexHealth({ ...base, pending: 1 }).label).toBe('Indexing 1 note…');
  });

  it('reports failures, noting scheduled retries', () => {
    const s = summarizeIndexHealth({ ...base, indexed: 9, failed: 1, worker: { ...base.worker, retrying: 1 } });
    expect(s).toMatchObject({ level: 'error', label: '1 failed · retrying' });
  });

  it('warns about a model mismatch and about untracked notes', () => {
    expect(summarizeIndexHealth({ ...base, embedding_model_mismatch: true, stale_model_notes: 3 }).level).toBe('warning');
    expect(summarizeIndexHealth({ ...base, unindexed: 4 })).toMatchObject({ level: 'warning', label: '4 not indexed' });
  });
});

describe('noteIndexLabel', () => {
  it('maps the per-note status', () => {
    expect(noteIndexLabel('pending')).toBe('Indexing…');
    expect(noteIndexLabel('failed')).toBe('Indexing failed');
    expect(noteIndexLabel('indexed')).toBe('Indexed');
    expect(noteIndexLabel(null, true)).toBe('Indexed');
    expect(noteIndexLabel(undefined, false)).toBe('Pending');
  });
});

describe('vectorPauseNotice', () => {
  it('is null when vectors match the configured model', () => {
    expect(vectorPauseNotice(base)).toBeNull();
    expect(vectorPauseNotice(null)).toBeNull();
  });
  it('names the model and the number of old notes while search is keyword-only', () => {
    const text = vectorPauseNotice({ ...base, vector_search_paused: true, stale_model_notes: 1, embedding_model_configured: 'nomic-embed-text' });
    expect(text).toContain('nomic-embed-text');
    expect(text).toContain('1 note is');
    expect(text).toContain('keywords only');
  });
});
