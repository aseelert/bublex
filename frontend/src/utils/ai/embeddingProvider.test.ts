import { describe, expect, it } from 'vitest';
import type { EmbeddingProviderStatus } from '../../services/api/ai-settings.api';
import { OUTSIDE_WARNING, embeddingSummary, hostOf, reindexHint } from './embeddingProvider';

const local: EmbeddingProviderStatus = {
  provider: 'ollama', outside: false, base_url: '', model: '', dimensions: 1024, request_dimensions: false,
  has_key: false, key_stored_in: 'private file', model_id: 'mxbai-embed-large', collection: 'notes_embeddings_v2',
  stale_notes: 0, reindex_needed: false,
};

describe('search index model', () => {
  it('says plainly that local stays local and outside receives note text', () => {
    expect(embeddingSummary(local)).toContain('Nothing leaves this computer');
    const outside = { ...local, provider: 'openai' as const, outside: true, base_url: 'https://api.example.com/v1', model: 'text-embedding-3-small', dimensions: 1536 };
    expect(embeddingSummary(outside)).toContain('api.example.com');
    expect(embeddingSummary(outside)).toContain('Note text is sent');
    expect(OUTSIDE_WARNING).toContain('sensitive notes never');
  });
  it('guides the re-index after a switch', () => {
    expect(reindexHint(local)).toBeNull();
    expect(reindexHint({ ...local, reindex_needed: true, stale_notes: 1 })).toContain('1 note was');
    expect(reindexHint({ ...local, reindex_needed: true, stale_notes: 12 })).toContain('words only');
  });
  it('reads the host of an address', () => {
    expect(hostOf('https://api.example.com/v1')).toBe('api.example.com');
    expect(hostOf('not a url')).toBe('not a url');
  });
});
