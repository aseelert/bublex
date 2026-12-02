/**
 * Pure helpers for the note editor's "Suggestions" panel (BL-018).
 *
 * The backend returns everything it found in the text; the editor shows only what is still
 * open: not yet on the note and not dismissed by the user. Accepting a suggestion adds it to
 * the note state, so it drops out of the list on the next call.
 */
import type { EntitySuggestion, MetadataSuggestions, TagSuggestion } from '../../services/api/notes.api';

export interface SuggestionSelection {
  tags: string[];
  personIds: number[];
  customerIds: number[];
}

/** Keys of dismissed suggestions: `tag:<lowercase tag>`, `person:<id>`, `customer:<id>`. */
export type DismissedSet = ReadonlySet<string>;

export const tagKey = (tag: string): string => `tag:${tag.trim().toLowerCase()}`;
export const personKey = (id: number): string => `person:${id}`;
export const customerKey = (id: number): string => `customer:${id}`;

export function openSuggestions(
  suggestions: MetadataSuggestions | null,
  selected: SuggestionSelection,
  dismissed: DismissedSet,
): MetadataSuggestions {
  if (!suggestions) return { tags: [], people: [], customers: [] };
  const haveTags = new Set(selected.tags.map((t) => t.trim().toLowerCase()));
  const havePeople = new Set(selected.personIds);
  const haveCustomers = new Set(selected.customerIds);
  return {
    tags: suggestions.tags.filter((s: TagSuggestion) => !haveTags.has(s.tag.trim().toLowerCase()) && !dismissed.has(tagKey(s.tag))),
    people: suggestions.people.filter((s: EntitySuggestion) => !havePeople.has(s.id) && !dismissed.has(personKey(s.id))),
    customers: suggestions.customers.filter((s: EntitySuggestion) => !haveCustomers.has(s.id) && !dismissed.has(customerKey(s.id))),
  };
}

export function countOpenSuggestions(open: MetadataSuggestions): number {
  return open.tags.length + open.people.length + open.customers.length;
}

const SOURCE_LABELS: Record<TagSuggestion['source'], string> = {
  product: 'Product',
  competitor: 'Competitor',
  existing_tag: 'Used on other notes',
  keyword: 'Keyword',
};

export const tagSourceLabel = (source: TagSuggestion['source']): string => SOURCE_LABELS[source];

export const entityMatchLabel = (match: EntitySuggestion['match']): string =>
  match === 'name' ? 'Full name found in the text' : 'First name found in the text';
