// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { SECTION_TABS, SETTINGS_CARDS, cardTab, searchCards } from './settingsSearch';
import { searchSettingsOrder } from './settingsNav';
import { SETTINGS_NAV_GROUPS } from './sectionData';

// The source text of every section file, to check that each card entry has a heading with its id.
const files = (import.meta as unknown as { glob: (p: string, o: object) => unknown }).glob('./sections/**/*.tsx', { query: '?raw', import: 'default', eager: true }) as Record<string, string>;
const source = Object.values(files).join('\n');

describe('Find a setting: cards inside sections', () => {
  it.each([
    ['monday', 'my-sources'],
    ['news feeds', 'my-sources'],
    ['whisper', 'voice-notes'],
    ['passphrase', 'backup'],
  ])('finds "%s" in section %s', (q, section) => {
    expect(searchCards(q).some((c) => c.section === section)).toBe(true);
  });

  it('returns the card with its anchor id for "monday"', () => {
    const hit = searchCards('monday')[0];
    expect(hit.id).toBe('sc-monday');
    expect(hit.title).toBe('monday.com');
  });

  it('is case-insensitive and finds nothing for an empty or unknown query', () => {
    expect(searchCards('WHISPER').length).toBeGreaterThan(0);
    expect(searchCards('')).toEqual([]);
    expect(searchCards('zzzz-nothing')).toEqual([]);
  });

  it('hides cards of sections that are switched off', () => {
    expect(searchCards('outreach templates', { linkedInEnabled: true }).some((c) => c.section === 'linkedin')).toBe(true);
    expect(searchCards('outreach templates', { linkedInEnabled: false })).toEqual([]);
  });

  it('every card id exists in a section source file, once per list entry', () => {
    const ids = SETTINGS_CARDS.map((c) => c.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of ids) expect(source.includes(`id="${id}"`) || source.includes(`'${id}'`)).toBe(true);
  });

  it('every card belongs to a section of the navigation', () => {
    const all = new Set(SETTINGS_NAV_GROUPS.flatMap((g) => [...g.ids]) as string[]);
    for (const c of SETTINGS_CARDS) expect(all.has(c.section)).toBe(true);
  });
});

describe('Enter: which result opens first', () => {
  it('a section whose name matches wins', () => {
    expect(searchSettingsOrder('backup', true)).toEqual({ kind: 'section', section: 'backup' });
  });
  it('a card wins over a section that matches only by its hint', () => {
    const r = searchSettingsOrder('encryption', true);
    expect(r?.kind).toBe('card');
  });
  it('nothing matches', () => {
    expect(searchSettingsOrder('zzzz-nothing', true)).toBeNull();
  });
});

describe('card → tab map', () => {
  it('every card of a section with tabs names one of its tabs, and only those cards name a tab', () => {
    for (const c of SETTINGS_CARDS) {
      const tabs = SECTION_TABS[c.section];
      if (tabs) expect(tabs, c.id).toContain(c.tab);
      else expect(c.tab, c.id).toBeUndefined();
    }
  });
  it('knows where the Admin cards live', () => {
    expect(cardTab('sc-feature-switches')).toEqual({ section: 'admin', tab: 'features' });
    expect(cardTab('sc-migrations')).toEqual({ section: 'admin', tab: 'migrations' });
    expect(cardTab('sc-doctor')).toEqual({ section: 'admin', tab: 'status' });
    expect(cardTab('sc-updates')).toEqual({ section: 'admin', tab: 'status' });
    expect(cardTab('sc-data-storage')).toEqual({ section: 'admin', tab: 'status' });
    expect(cardTab('sc-backup-now')).toBeNull(); // a section without tabs
    expect(cardTab('nope')).toBeNull();
  });
  it('knows where the My sources cards live', () => {
    expect(cardTab('sc-monday')).toEqual({ section: 'my-sources', tab: 'trackers' });
    expect(cardTab('sc-markdown-wiki')).toEqual({ section: 'my-sources', tab: 'wiki' });
    expect(cardTab('sc-news-feeds')).toEqual({ section: 'my-sources', tab: 'news' });
    expect(cardTab('sc-account-matches')).toEqual({ section: 'my-sources', tab: 'accounts' });
    expect(cardTab('sc-sources-schedule')).toEqual({ section: 'my-sources', tab: 'sync' });
    expect(cardTab('sc-sources-features')).toEqual({ section: 'my-sources', tab: 'overview' });
  });
});
