// @vitest-environment node
import { describe, expect, it } from 'vitest';
import type { IndexHealth } from '../../services/api/index-health.api';
import { summarizeIndexHealth, vectorStoreOff, vectorStoreOffText } from './indexHealth';
import { wordsOnlyText, AI_OFF_SEARCH_TEXT } from '../search/searchEmpty';
import { emptyText, suggestionReason } from '../notes/relatedDismissed';
import { vectorStoreEnabled, VECTOR_STORE_FLAG } from '../../hooks/useVectorStore';
import { summarizeServiceHealth } from '../health/appHealth';

const base: IndexHealth = {
  total_notes: 10,
  indexed: 0,
  pending: 4,
  failed: 2,
  unindexed: 4,
  embedding_model_configured: 'mxbai-embed-large',
  embedding_models_stored: [],
  embedding_model_mismatch: false,
  vector_search_paused: false,
  vector_filters_ready: true,
  stale_model_notes: 0,
  worker: { worker_running: false, queued: 0, retrying: 0, active_note_id: null },
  recent_errors: [],
};

describe('search by meaning off (#114)', () => {
  it('says "off" instead of counting waiting or failed notes', () => {
    const off = { ...base, vector_store: { enabled: false, reason: 'vector_store_off', message: 'off' } };
    expect(vectorStoreOff(off)).toBe(true);
    expect(summarizeIndexHealth(off)).toEqual({ level: 'off', label: 'Off', busy: false });
    expect(vectorStoreOffText(off)).toMatch(/switched off/);
  });

  it('treats an older backend without the field as on', () => {
    expect(vectorStoreOff(base)).toBe(false);
    expect(vectorStoreOffText(base)).toBeNull();
    expect(summarizeIndexHealth(base).level).toBe('error');
  });

  it('names the reason: AI off, or a store that could not be opened', () => {
    const ai = { ...base, vector_store: { enabled: false, reason: 'ai_off', message: null } };
    expect(vectorStoreOffText(ai)).toMatch(/AI is switched off/);
    const broken = { ...base, vector_store: { enabled: false, reason: 'vector_store_unavailable', message: null, detail: 'OSError: no lite' } };
    expect(vectorStoreOffText(broken)).toContain('OSError: no lite');
  });

  it('shows the words-only line once per search, with the reason', () => {
    expect(wordsOnlyText(null)).toBeNull();
    expect(wordsOnlyText('ai_off')).toBe(AI_OFF_SEARCH_TEXT);
    expect(wordsOnlyText('vector_store_off')).toMatch(/^Words only: search by meaning is switched off/);
    expect(wordsOnlyText('vector_store_unavailable')).toMatch(/could not be opened/);
  });

  it('labels related notes found by words, and says why a list is empty', () => {
    const s = { score: 0.6, account_id: 1, account_name: 'Acme Retail' };
    expect(suggestionReason(s, 1, 'words')).toBe('Shares tags or words');
    expect(suggestionReason(s, 2, 'words')).toBe('Acme Retail · shares tags or words');
    expect(suggestionReason(s, 1)).toMatch(/match$/);
    expect(emptyText('vector_store_off', false)).toMatch(/Search by meaning is off/);
    expect(emptyText('vector_store_unavailable', false)).toMatch(/not available/);
  });

  it('raises no index alarm (failed, stopped) while it is off', () => {
    const off = { ...base, vector_store: { enabled: false, reason: 'vector_store_off', message: 'off' } };
    expect(summarizeServiceHealth({ ollama: { connected: true }, index: off })).toEqual([]);
    expect(summarizeServiceHealth({ ollama: { connected: true }, index: base }).map(i => i.key)).toContain('index-failed');
  });

  it('is on only when AI, the switch and the backend all say so', () => {
    expect(VECTOR_STORE_FLAG).toBe('vector_store');
    expect(vectorStoreEnabled(true, true, undefined)).toBe(true);
    expect(vectorStoreEnabled(true, true, true)).toBe(true);
    expect(vectorStoreEnabled(false, true, true)).toBe(false);
    expect(vectorStoreEnabled(true, false, true)).toBe(false);
    expect(vectorStoreEnabled(true, true, false)).toBe(false);
  });
});
