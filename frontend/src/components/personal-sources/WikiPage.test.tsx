import { describe, expect, it } from 'vitest';
import { groupPages, homeSlug, wikiLinkTarget } from './WikiPage';

const p = (slug: string, title: string, type: string) => ({ slug, title, type });
const click = (patch: Partial<{ button: number; metaKey: boolean; ctrlKey: boolean; shiftKey: boolean; altKey: boolean }> = {}) =>
  ({ button: 0, metaKey: false, ctrlKey: false, shiftKey: false, altKey: false, ...patch });

describe('Wiki page helpers', () => {
  it('groups pages by type in sidebar order, unknown types last, titles sorted', () => {
    const groups = groupPages([p('t1', 'Zeta', 'theme'), p('x', 'Odd', 'custom'), p('a2', 'Beta', 'account'), p('a1', 'Alpha', 'account')]);
    expect(groups.map((g) => g.label)).toEqual(['Accounts', 'Themes', 'Custom']);
    expect(groups[0].pages.map((x) => x.title)).toEqual(['Alpha', 'Beta']);
  });

  it('opens the index first, then the analysis, then any page', () => {
    expect(homeSlug([p('a', 'A', 'account'), p('index', 'Index', 'page')])).toBe('index');
    expect(homeSlug([p('a', 'A', 'account'), p('analysis', 'Analysis', 'analysis')])).toBe('analysis');
    expect(homeSlug([p('a', 'A', 'account')])).toBe('a');
    expect(homeSlug([])).toBeNull();
  });

  it('opens wiki links in the app only on a plain left click', () => {
    expect(wikiLinkTarget('/wiki/acct-acme', click())).toBe('/wiki/acct-acme');
    expect(wikiLinkTarget('/wiki/acct-acme', click({ metaKey: true }))).toBeNull();
    expect(wikiLinkTarget('/wiki/acct-acme', click({ ctrlKey: true }))).toBeNull();
    expect(wikiLinkTarget('/wiki/acct-acme', click({ shiftKey: true }))).toBeNull();
    expect(wikiLinkTarget('/wiki/acct-acme', click({ altKey: true }))).toBeNull();
    expect(wikiLinkTarget('/wiki/acct-acme', click({ button: 1 }))).toBeNull();
  });

  it('leaves other links to the browser', () => {
    expect(wikiLinkTarget('https://example.com', click())).toBeNull();
    expect(wikiLinkTarget(null, click())).toBeNull();
    expect(wikiLinkTarget(undefined, click())).toBeNull();
  });
});
