import { describe, expect, it } from 'vitest';
import { accountsWithFeed, feedAddressHint, googleNewsFeedFor, googleNewsUrl, newGoogleFeeds, searchTermFor } from './googleNews';

describe('searchTermFor', () => {
  it('drops legal forms and tidies capitals', () => {
    expect(searchTermFor('SUMMIT GRUPPE')).toBe('Summit');
    expect(searchTermFor('OLYMPIA GROUP')).toBe('Olympia');
    expect(searchTermFor('HARTWELL GMBH & CO')).toBe('Hartwell');
    expect(searchTermFor('LINDEN GROUP')).toBe('Linden');
  });
  it('keeps short names and names with a dot or ampersand together in quotes', () => {
    expect(searchTermFor('NPW')).toBe('NPW');
    expect(searchTermFor('N.OVA')).toBe('"N.OVA"');
    expect(searchTermFor('B & D SERVICES GMBH')).toBe('"B & D"');
    expect(searchTermFor('CEDAR BAY')).toBe('"Cedar Bay"');
  });
  it('never returns an empty term', () => {
    expect(searchTermFor('GROUP').length).toBeGreaterThan(0);
  });
});

describe('googleNewsUrl', () => {
  it('builds the RSS search address', () => {
    expect(googleNewsUrl('Northwind')).toBe('https://news.google.com/rss/search?q=Northwind&hl=de&gl=DE&ceid=DE%3Ade');
    expect(googleNewsUrl('"Cedar Bay"', { language: 'en', country: 'US' })).toBe('https://news.google.com/rss/search?q=%22Cedar%20Bay%22&hl=en&gl=US&ceid=US%3Aen'.replace('%20', '+'));
  });
  it('makes a feed assigned to exactly that account', () => {
    const f = googleNewsFeedFor('VANTAGE GROUP');
    expect(f).toEqual({ name: 'VANTAGE GROUP – Google News', url: 'https://news.google.com/rss/search?q=Vantage&hl=de&gl=DE&ceid=DE%3Ade', accounts: ['VANTAGE GROUP'] });
  });
});

describe('newGoogleFeeds', () => {
  const existing = [
    { name: 'Harbor Insurance', url: 'https://x.example/h', accounts: ['HARBOR INSURANCE'] },
    { name: 'General', url: 'https://x.example/g', accounts: ['*'] },
  ];
  it('skips accounts that already have their own feed and repeats nothing', () => {
    const r = newGoogleFeeds(['HARBOR INSURANCE', 'NORTHWIND', 'NORTHWIND', 'GRANITE'], existing);
    expect(r.skipped).toEqual(['HARBOR INSURANCE']);
    expect(r.add.map((f) => f.accounts?.[0])).toEqual(['NORTHWIND', 'GRANITE']);
  });
  it('a general feed does not count as an account feed', () => {
    expect([...accountsWithFeed(existing)]).toEqual(['HARBOR INSURANCE']);
  });
});

describe('feedAddressHint', () => {
  it('warns about non-https addresses and obvious web pages', () => {
    expect(feedAddressHint('')).toBeNull();
    expect(feedAddressHint('http://a.example/rss')).toMatch(/https/);
    expect(feedAddressHint('https://a.example/news.html')).toMatch(/web page/);
    expect(feedAddressHint('https://a.example/feed/')).toBeNull();
    expect(feedAddressHint('https://a.example/rss/news.html')).toBeNull();
  });
});
