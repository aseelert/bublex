import { beforeEach, describe, expect, it } from 'vitest';
import { _resetMemoryForTests } from '../storage';
import {
  clearDismissed, dismissSuggestion, emptyText, getDismissed, matchStrength, scorePercent, suggestionReason, visibleSuggestions,
} from './relatedDismissed';

describe('relatedDismissed', () => {
  beforeEach(() => _resetMemoryForTests());

  it('remembers dismissals per note', () => {
    expect(getDismissed(1)).toEqual([]);
    dismissSuggestion(1, 7);
    dismissSuggestion(1, 7);
    dismissSuggestion(1, 8);
    expect(getDismissed(1)).toEqual([7, 8]);
    expect(getDismissed(2)).toEqual([]);
    clearDismissed(1);
    expect(getDismissed(1)).toEqual([]);
  });

  it('filters dismissed suggestions out', () => {
    const items = [{ note_id: 7 }, { note_id: 9 }];
    expect(visibleSuggestions(items, [7])).toEqual([{ note_id: 9 }]);
  });

  it('shows the score as a percent and in words', () => {
    expect(scorePercent(0.8732)).toBe(87);
    expect(scorePercent(1.4)).toBe(100);
    expect(scorePercent(Number.NaN)).toBe(0);
    expect(matchStrength(0.9)).toBe('Very close');
    expect(matchStrength(0.8)).toBe('Close');
    expect(matchStrength(0.6)).toBe('Similar');
  });

  it('names another account in the reason', () => {
    expect(suggestionReason({ score: 0.9, account_id: 1, account_name: 'Acme Retail' }, 1)).toBe('Very close match');
    expect(suggestionReason({ score: 0.7, account_id: 2, account_name: 'Bluefield Energy' }, 1)).toBe('Bluefield Energy · similar match');
  });

  it('explains an empty list', () => {
    expect(emptyText('not_indexed', false)).toMatch(/not indexed/);
    expect(emptyText('index_unavailable', false)).toMatch(/not ready/);
    expect(emptyText('ai_off', false)).toMatch(/AI is switched off/);
    expect(emptyText(null, true)).toMatch(/hid/);
    expect(emptyText(null, false)).toBe('No similar notes found.');
  });
});
