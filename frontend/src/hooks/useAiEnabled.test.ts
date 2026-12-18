import { describe, expect, it } from 'vitest';
import { AI_FLAG, aiAttribute } from './useAiEnabled';
import { AI_OFF_SEARCH_TEXT } from '../utils/search/searchEmpty';

describe('one switch for all AI', () => {
  it('uses the flag "ai" and marks the page on or off', () => {
    expect(AI_FLAG).toBe('ai');
    expect(aiAttribute(true)).toBe('on');
    expect(aiAttribute(false)).toBe('off');
  });
  it('tells the search page that only words are searched', () => {
    expect(AI_OFF_SEARCH_TEXT).toContain('words only');
  });
});
