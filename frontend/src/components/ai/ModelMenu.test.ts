import { describe, expect, it } from 'vitest';
import { cannotChat } from './ModelMenu';

describe('cannotChat', () => {
  it('marks embedding models only', () => {
    expect(cannotChat({ value: 'l|mxbai', label: 'Local · mxbai', external: false, hint: 'Embedding model, cannot chat' })).toBe(true);
    expect(cannotChat({ value: 'l|gemma3', label: 'Local · gemma3', external: false, hint: 'May not support tools' })).toBe(false);
    expect(cannotChat({ value: 'c|sonnet', label: 'Claude', external: true, hint: null })).toBe(false);
  });
});
