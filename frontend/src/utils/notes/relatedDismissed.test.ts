import { beforeEach, describe, expect, it } from 'vitest';
import { _resetMemoryForTests } from '../storage';
import { dismissSuggestion, getDismissed, visibleSuggestions } from './relatedDismissed';

describe('relatedDismissed', () => {
  beforeEach(() => _resetMemoryForTests());

  it('remembers dismissals per note', () => {
    expect(getDismissed(1)).toEqual([]);
    dismissSuggestion(1, 7);
    dismissSuggestion(1, 7);
    dismissSuggestion(1, 8);
    expect(getDismissed(1)).toEqual([7, 8]);
    expect(getDismissed(2)).toEqual([]);
  });

  it('filters dismissed suggestions out', () => {
    const items = [{ note_id: 7 }, { note_id: 9 }];
    expect(visibleSuggestions(items, [7])).toEqual([{ note_id: 9 }]);
  });
});
