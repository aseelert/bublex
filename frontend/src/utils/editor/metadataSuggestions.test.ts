import { describe, expect, it } from 'vitest';
import type { MetadataSuggestions } from '../../services/api/notes.api';
import {
  countOpenSuggestions,
  customerKey,
  openSuggestions,
  personKey,
  tagKey,
  tagSourceLabel,
} from './metadataSuggestions';

const suggestions: MetadataSuggestions = {
  tags: [
    { tag: 'nimbus.data', source: 'product' },
    { tag: 'Kafka', source: 'existing_tag' },
  ],
  people: [{ id: 1, name: 'Anna Beck', match: 'name' }],
  customers: [{ id: 7, name: 'Jamie Chen', match: 'first_name' }],
};
const none = { tags: [], personIds: [], customerIds: [] };

describe('openSuggestions', () => {
  it('returns an empty list without suggestions', () => {
    expect(countOpenSuggestions(openSuggestions(null, none, new Set()))).toBe(0);
  });

  it('keeps everything that is neither selected nor dismissed', () => {
    expect(countOpenSuggestions(openSuggestions(suggestions, none, new Set()))).toBe(4);
  });

  it('hides accepted items, ignoring tag case', () => {
    const open = openSuggestions(suggestions, { tags: ['Nimbus.Data'], personIds: [1], customerIds: [] }, new Set());
    expect(open.tags.map((t) => t.tag)).toEqual(['Kafka']);
    expect(open.people).toEqual([]);
    expect(open.customers).toHaveLength(1);
  });

  it('hides dismissed items', () => {
    const dismissed = new Set([tagKey('Kafka'), customerKey(7)]);
    const open = openSuggestions(suggestions, none, dismissed);
    expect(open.tags.map((t) => t.tag)).toEqual(['nimbus.data']);
    expect(open.customers).toEqual([]);
    expect(open.people).toHaveLength(1);
    expect(personKey(1)).toBe('person:1');
  });
});

describe('labels', () => {
  it('describes where a tag suggestion came from', () => {
    expect(tagSourceLabel('competitor')).toBe('Competitor');
  });
});
