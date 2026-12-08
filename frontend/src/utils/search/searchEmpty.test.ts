import { describe, expect, it } from 'vitest';
import { clampQuery, emptyKind, MAX_QUERY_LENGTH } from './searchEmpty';

describe('clampQuery', () => {
  it('keeps short text and cuts at 200 characters', () => {
    expect(clampQuery('renewal')).toBe('renewal');
    expect(clampQuery('a'.repeat(300))).toHaveLength(MAX_QUERY_LENGTH);
  });
});

describe('emptyKind', () => {
  it('is none when there are results', () => {
    expect(emptyKind(3, true, false)).toBe('none');
  });
  it('offers the closest notes when the server says so', () => {
    expect(emptyKind(0, true, false)).toBe('closest');
  });
  it('is plain when relaxed already ran or nothing more is available', () => {
    expect(emptyKind(0, true, true)).toBe('plain');
    expect(emptyKind(0, false, false)).toBe('plain');
  });
});
