import { describe, expect, it } from 'vitest';
import { classifyPage, countByKind, extractToc, filterByKind, parseChecklist, parsePlay, stripLeadingTitle } from './wikiIndex';

const p = (slug: string, title: string, type: string) => ({ slug, title, type });

describe('wiki index', () => {
  it('classifies pages by type, slug and title', () => {
    expect(classifyPage(p('acme', 'Acme Retail', 'account'))).toBe('account');
    expect(classifyPage(p('acct-bluefield', 'Bluefield', 'page'))).toBe('account');
    expect(classifyPage(p('kim', 'Kim Buyer', 'person'))).toBe('person');
    expect(classifyPage(p('person-kim', 'Kim', 'page'))).toBe('person');
    expect(classifyPage(p('Next actions', 'Next actions', 'page'))).toBe('actions');
    expect(classifyPage(p('data-platform', 'Data platform', 'play'))).toBe('play');
    expect(classifyPage(p('misc', 'Misc', 'theme'))).toBe('other');
  });

  it('counts and filters, titles sorted', () => {
    const pages = [p('b', 'Beta', 'account'), p('a', 'Alpha', 'account'), p('k', 'Kim', 'person')];
    expect(countByKind(pages)).toEqual({ account: 2, person: 1, play: 0, actions: 0, other: 0 });
    expect(filterByKind(pages, 'account').map((x) => x.title)).toEqual(['Alpha', 'Beta']);
    expect(filterByKind(pages, null)).toHaveLength(3);
  });

  it('extracts headings outside code fences', () => {
    const md = '# Title\n## Goals\ntext\n```\n## not a heading\n```\n### Risks ###\n#### [Link](/x) **bold**';
    expect(extractToc(md)).toEqual([
      { level: 2, text: 'Goals' }, { level: 3, text: 'Risks' }, { level: 4, text: 'Link bold' },
    ]);
  });

  it('parses a play into groups, people and action checklist', () => {
    const md = 'Modernise the data platform.\n\n## Group A\n- [Kim Buyer](/wiki/kim)\n- Action: Send the recap\n- **Action:** Book a workshop\n\n## Group B\n- Lee Sponsor';
    const play = parsePlay(md);
    expect(play.intro).toBe('Modernise the data platform.');
    expect(play.groups[0]).toMatchObject({ title: 'Group A', people: ['Kim Buyer'], actions: ['Send the recap', 'Book a workshop'] });
    expect(play.groups[1].people).toEqual(['Lee Sponsor']);
  });

  it('reads numbered next actions', () => {
    expect(parseChecklist('# Next actions\n1. Send the [recap](/wiki/x).\n2. Call Kim')).toEqual(['Send the recap.', 'Call Kim']);
  });

  it('drops a first heading that repeats the page title', () => {
    expect(stripLeadingTitle('# Acme Retail\n\nText', 'Acme Retail')).toBe('Text');
    expect(stripLeadingTitle('# Other\n\nText', 'Acme Retail')).toBe('# Other\n\nText');
    expect(stripLeadingTitle('Text only', 'Acme')).toBe('Text only');
  });
});

describe('order of the pages', () => {
  const pages = [
    { slug: 'b', title: 'Bluefield', type: 'account', modified: '2026-12-01T10:00:00+00:00' },
    { slug: 'a', title: 'Acme', type: 'account', modified: '2026-11-01T10:00:00+00:00' },
    { slug: 'h', title: 'Harbor', type: 'account', modified: null },
    { slug: 'c', title: 'Kim Lee', type: 'person', modified: '2026-12-20T10:00:00+00:00' },
  ];
  const slugs = (sort?: 'title' | 'recent' | 'given') => filterByKind(pages, 'account', sort).map((p) => p.slug);
  it('is by title, by the last change, or the order of a search', () => {
    expect(slugs()).toEqual(['a', 'b', 'h']);
    expect(slugs('recent')).toEqual(['b', 'a', 'h']);
    expect(slugs('given')).toEqual(['b', 'a', 'h']);
    expect(filterByKind(pages, null, 'recent')[0].slug).toBe('c');
  });
});
