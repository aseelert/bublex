import { describe, expect, it } from 'vitest';
import { planNoteOpportunities } from './noteOpportunities';

const LINK = 'https://crm.example.com/deal';
const a = { id: 1, title: 'DealA', link: LINK, note_ids: [] as number[] };
const b = { id: 2, title: 'DealB', link: LINK, note_ids: [7], amount: 5000 };
const none = new Set<number>();
const nothing = { update: [], create: [] };

describe('planNoteOpportunities', () => {
  it('changes nothing when a note is saved unchanged, also with two entries of one link (#183)', () => {
    expect(planNoteOpportunities([a, b], [b], null, none, 7)).toEqual(nothing);
    expect(planNoteOpportunities([a, b], [], null, none, 9)).toEqual(nothing);
  });
  it('links and unlinks exactly the chosen entry', () => {
    expect(planNoteOpportunities([a, b], [a, b], null, none, 7)).toEqual({ update: [{ id: 1, note_ids: [7] }], create: [] });
    expect(planNoteOpportunities([a, b], [], null, new Set([2]), 7)).toEqual({ update: [{ id: 2, note_ids: [] }], create: [] });
  });
  it('keeps a link to the note that was added elsewhere while the editor was open', () => {
    expect(planNoteOpportunities([a, b], [], null, none, 7)).toEqual(nothing);
  });
  it('does not bring back an entry that was deleted elsewhere', () => {
    expect(planNoteOpportunities([a], [b], null, none, 7)).toEqual(nothing);
  });
  it('creates a typed entry once, also with the link of another entry', () => {
    const typed = { title: 'crm.example.com', link: LINK, note_ids: [] };
    expect(planNoteOpportunities([a], [typed], null, none, 7)).toEqual({ update: [], create: [{ title: typed.title, link: LINK, note_ids: [7] }] });
    // the next (automatic) save finds it on the account
    expect(planNoteOpportunities([a, { ...typed, id: 3, note_ids: [7] }], [typed], null, none, 7)).toEqual(nothing);
    // typed again although an entry with this link is on the note
    expect(planNoteOpportunities([a, b], [b, typed], null, none, 7)).toEqual(nothing);
  });
  it('takes a link that was typed but not added, without a second entry for the same link', () => {
    const draft = { title: 'crm.example.com', link: LINK };
    expect(planNoteOpportunities([], [], draft, none, 7).create).toEqual([{ ...draft, note_ids: [7] }]);
    expect(planNoteOpportunities([a, b], [], draft, none, 7)).toEqual({ update: [{ id: 1, note_ids: [7] }], create: [] });
    expect(planNoteOpportunities([a, b], [b], draft, none, 7)).toEqual(nothing);
  });
});
