import { describe, expect, it } from 'vitest';
import { isKeptFor, lastUrlFor, tabSpecFor, visitTab, type PageTab } from './pageTabs';

const spec = (p: string) => tabSpecFor(p)!;

describe('tabSpecFor', () => {
  it('maps pages to tabs', () => {
    expect(spec('/manager-report').title).toBe('Manager report');
    expect(spec('/').keepAlive).toBe(false);
    expect(spec('/wiki/some-page').key).toBe('/wiki');
    expect(spec('/accounts/12')).toMatchObject({ key: '/accounts/12', dynamic: true });
    expect(spec('/opportunities/7').icon).toBe('opportunity');
    expect(spec('/opportunities/').key).toBe('/opportunities');
  });
  it('has no tab for unknown pages', () => {
    expect(tabSpecFor('/nope')).toBeNull();
  });
});

describe('visitTab / closeTab', () => {
  it('adds, updates and caps', () => {
    let tabs: PageTab[] = [];
    tabs = visitTab(tabs, spec('/'), '/?account=1', 1);
    tabs = visitTab(tabs, spec('/search'), '/search', 2);
    tabs = visitTab(tabs, spec('/'), '/?account=2&note=5', 3);
    expect(tabs.map((t) => t.key)).toEqual(['/', '/search']);
    expect(tabs[0].url).toBe('/?account=2&note=5');
    tabs = visitTab(tabs, spec('/today'), '/today', 4, 2);
    expect(tabs.map((t) => t.key)).toEqual(['/', '/today']); // /search was used least recently
  });
  it('finds the last address for a navigation link', () => {
    let tabs: PageTab[] = [];
    tabs = visitTab(tabs, spec('/settings'), '/settings?section=admin', 1);
    tabs = visitTab(tabs, spec('/opportunities'), '/opportunities?stale=1', 2);
    tabs = visitTab(tabs, spec('/opportunities/7'), '/opportunities/7', 3);
    expect(lastUrlFor(tabs, '/settings')).toBe('/settings?section=admin');
    expect(lastUrlFor(tabs, '/opportunities')).toBe('/opportunities/7');
    expect(lastUrlFor(tabs, '/search')).toBe('/search');
    expect(lastUrlFor(tabs, '/')).toBe('/');
    expect(isKeptFor(tabs, '/settings', '/opportunities/7')).toBe(true);
    expect(isKeptFor(tabs, '/opportunities', '/opportunities/7')).toBe(true);
    expect(isKeptFor(tabs, '/search', null)).toBe(false);
  });
});
