// @vitest-environment node
import { describe, expect, it } from 'vitest';
import type { PersonalSources, PersonalSourcesConfig } from '../../services/api';
import { sourceTiles, sourcesTabBadges } from './sourcesOverview';
import { sourcesSettingsLink } from '../../utils/settings/sourcesTabs';

const CFG: PersonalSourcesConfig = {
  wiki: { enabled: true, path: '', plays_file: '', org_chart_file: '' },
  presales_loop: { enabled: true, path: '' },
  bob: { enabled: false, db_file: '' },
  account_map: {},
  owner_person_id: null,
};
const data = (status: PersonalSources['status'] = null): PersonalSources => ({ enabled: true, config: CFG, status, config_file: '/tmp/s.json' });
const STATUS: NonNullable<PersonalSources['status']> = {
  wiki: { found: true, pages: 42, account_pages: 5, people_pages: 3, next_actions: 2, plays: 1 },
  presales_loop: { found: false, entries: 0, todos: 0, planned: 0, review_pages: 0 },
  bob: { found: true, open_tasks: 4 },
  documents: { folders: 2, found: [true, false], indexed: 17, updated_at: null },
  monday: { token_set: true, token_stored_in: 'keychain' },
};

describe('sourceTiles', () => {
  it('says "Not set" for every source of an empty setup', () => {
    const tiles = sourceTiles({ data: data(), cfg: CFG, skills: null, newsOn: false });
    expect(tiles.map((t) => t.id)).toEqual(['wiki', 'documents', 'loop', 'bob', 'monday', 'news', 'playbooks']);
    expect(tiles.every((t) => t.tone === 'off')).toBe(true);
  });

  it('counts what is found and marks what needs a look', () => {
    const cfg: PersonalSourcesConfig = {
      ...CFG,
      wiki: { ...CFG.wiki, path: '~/wiki', extra_paths: ['~/decks'] },
      presales_loop: { enabled: true, path: '~/loop' },
      bob: { enabled: true, db_file: '~/bob.db' },
      documents: { folders: [{ path: '~/a' }, { path: '~/b' }] },
      monday: { me: 'Alex', boards: [{ id: '1', account: 'Acme' }] },
      news: { feeds: [{ name: 'Tech', url: 'https://example.org/rss', accounts: ['*'] }] },
      skills_folders: ['~/skills'],
    };
    const tiles = sourceTiles({ data: data(STATUS), cfg, skills: 3, newsOn: true });
    const by = Object.fromEntries(tiles.map((t) => [t.id, t]));
    expect(by.wiki).toMatchObject({ tone: 'on', value: '42 pages', detail: '5 account pages · +1 more folder' });
    expect(by.documents).toMatchObject({ tone: 'warn', value: '2 folders', detail: '1 folder not found' });
    expect(by.loop).toMatchObject({ tone: 'warn', value: 'Not found' });
    expect(by.bob).toMatchObject({ tone: 'on', value: '4 open tasks' });
    expect(by.monday).toMatchObject({ tone: 'on', value: '1 board', detail: 'Token saved' });
    expect(by.news).toMatchObject({ tone: 'on', value: '1 feed' });
    expect(by.playbooks).toMatchObject({ tone: 'on', value: '3 skills', detail: 'All shown as playbooks' });

    const badges = sourcesTabBadges(tiles, { dirty: false, scheduleOn: true });
    expect(badges.wiki).toMatchObject({ count: '42' });
    expect(badges.documents).toMatchObject({ count: 'check', tone: 'warn' });
    expect(badges.trackers).toMatchObject({ count: 'check', tone: 'warn' }); // the loop folder is not found
    expect(badges.news).toMatchObject({ count: '1' });
    expect(badges.playbooks).toMatchObject({ count: '3' });
    expect(badges.sync).toMatchObject({ count: 'auto' });
    expect(sourcesTabBadges(tiles, { dirty: true, scheduleOn: true }).sync).toMatchObject({ count: 'unsaved', tone: 'warn' });
  });

  it('counts the built-in playbooks when no skill folder is set', () => {
    const tile = sourceTiles({ data: data(), cfg: CFG, skills: 5, newsOn: false }).find((t) => t.id === 'playbooks');
    expect(tile).toMatchObject({ tone: 'on', value: '5 playbooks' });
    expect(sourcesTabBadges(tile ? [tile] : [], { dirty: false, scheduleOn: false }).playbooks).toMatchObject({ count: '5' });
  });

  it('marks feeds that wait for the News switch', () => {
    const cfg = { ...CFG, news: { feeds: [{ name: 'Tech', url: 'https://example.org/rss' }] } };
    const news = sourceTiles({ data: data(), cfg, skills: null, newsOn: false }).find((t) => t.id === 'news');
    expect(news).toMatchObject({ tone: 'warn', detail: 'Switch "News feeds" is off' });
  });
});

describe('sourcesSettingsLink', () => {
  it('links to a tab, the default tab without tab=', () => {
    expect(sourcesSettingsLink()).toBe('/settings?section=my-sources');
    expect(sourcesSettingsLink('news')).toBe('/settings?section=my-sources&tab=news');
  });
});
