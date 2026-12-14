import { describe, expect, it } from 'vitest';
import { singular } from '../../hooks/useListHotkeys';

describe('singular', () => {
  it('turns list labels into one item', () => {
    expect(singular('activities')).toBe('activity');
    expect(singular('notes')).toBe('note');
  });
});
