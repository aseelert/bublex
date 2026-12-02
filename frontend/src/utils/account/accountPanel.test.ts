// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { accountSectionCounts, isAccountSection, splitAccountLinks } from './accountPanel';

const sf = { title: 'Renewal', link: 'https://acme.lightning.force.com/lightning/r/Opportunity/006/view' };
const box = { title: 'Folder', link: 'https://acme.ent.box.com/folder/1' };
const mural = { title: 'Board', link: 'https://app.mural.co/t/x/m/y' };

describe('splitAccountLinks', () => {
  it('puts Salesforce links in opportunities and keeps the rest as links, in order', () => {
    const { opportunities, links } = splitAccountLinks([box, sf, mural]);
    expect(opportunities).toEqual([sf]);
    expect(links).toEqual([box, mural]);
  });
  it('handles missing input', () => {
    expect(splitAccountLinks(undefined)).toEqual({ opportunities: [], links: [] });
  });
});

describe('accountSectionCounts', () => {
  it('counts people, opportunities and links separately', () => {
    const counts = accountSectionCounts({
      assigned_persons: [{ id: 1 }, { id: 2 }] as never,
      assigned_customers: [{ id: 3 }] as never,
      salesforce_opportunities: [sf, box, mural],
      open_action_items_count: 4,
    });
    expect(counts).toEqual({ people: 3, opportunities: 1, activities: 4, pictures: null, links: 2 });
  });
  it('prefers loaded numbers over the account summary', () => {
    const counts = accountSectionCounts({ open_action_items_count: 4 }, { activities: 2, pictures: 9 });
    expect(counts.activities).toBe(2);
    expect(counts.pictures).toBe(9);
    expect(counts.people).toBe(0);
  });
});

describe('isAccountSection', () => {
  it('accepts only the five keys', () => {
    expect(isAccountSection('people')).toBe(true);
    expect(isAccountSection('team')).toBe(false);
    expect(isAccountSection(null)).toBe(false);
  });
});
