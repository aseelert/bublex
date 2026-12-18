/**
 * Settings → My sources, tab Overview and the tab bar: what each source has, in a few words.
 * =========================================================================================
 * Pure functions (no React), so the tiles and the counts on the tabs can be tested on their own.
 *   - `sourceTiles`: one tile per source (Wiki, Documents, PreSales Loop, Bob Shell, monday.com, News, Playbooks)
 *     with its state: `on` (found / working), `warn` (set, but something is missing) or `off` (not set up).
 *   - `sourcesTabBadges`: the small chip on each tab (how much is set up, or what needs a look).
 */
import type { PersonalSources, PersonalSourcesConfig } from '../../services/api';
import type { SourcesTab } from '../../utils/settings/sourcesTabs';
import { missingFolders } from './documentFolders';

export type SourceTone = 'on' | 'warn' | 'off';

export interface SourceTile {
  id: 'wiki' | 'documents' | 'loop' | 'bob' | 'monday' | 'news' | 'playbooks';
  label: string;
  /** The tab that sets this source up. */
  tab: SourcesTab;
  tone: SourceTone;
  /** The main figure or state, e.g. "42 pages" or "Not set". */
  value: string;
  /** One line under it. */
  detail: string;
}

export interface SourcesContext {
  data: PersonalSources;
  cfg: PersonalSourcesConfig;
  /** Skills found below the skill folders (null while not loaded). */
  skills: number | null;
  /** The feature switch "News feeds for accounts". */
  newsOn: boolean;
}

const n = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;

export function sourceTiles({ data, cfg, skills, newsOn }: SourcesContext): SourceTile[] {
  const st = data.status;
  const tiles: SourceTile[] = [];

  // Wiki
  const wikiPath = cfg.wiki?.path ?? '';
  const extra = (cfg.wiki?.extra_paths ?? []).filter(Boolean).length;
  if (!wikiPath) tiles.push({ id: 'wiki', label: 'Wiki', tab: 'wiki', tone: 'off', value: 'Not set', detail: 'Choose a folder of markdown files' });
  else if (st && !st.wiki.found) tiles.push({ id: 'wiki', label: 'Wiki', tab: 'wiki', tone: 'warn', value: 'Not found', detail: 'The wiki folder cannot be read' });
  else {
    const pages = st?.wiki.pages ?? null;
    tiles.push({
      id: 'wiki', label: 'Wiki', tab: 'wiki', tone: 'on',
      value: pages != null ? n(pages, 'page') : 'Found',
      detail: [st ? n(st.wiki.account_pages, 'account page') : '', extra ? `+${n(extra, 'more folder')}` : ''].filter(Boolean).join(' · ') || 'Read-only',
    });
  }

  // Documents
  const folders = cfg.documents?.folders ?? [];
  const missing = missingFolders(folders, st?.documents?.found).length;
  if (folders.length === 0) tiles.push({ id: 'documents', label: 'Documents', tab: 'documents', tone: 'off', value: 'Not set', detail: 'PDF, Word, PowerPoint, Excel' });
  else tiles.push({
    id: 'documents', label: 'Documents', tab: 'documents', tone: missing ? 'warn' : 'on',
    value: n(folders.length, 'folder'),
    detail: missing ? `${n(missing, 'folder')} not found` : `${n(st?.documents?.indexed ?? 0, 'file')} read`,
  });

  // PreSales Loop
  const loopPath = cfg.presales_loop?.path ?? '';
  if (!loopPath) tiles.push({ id: 'loop', label: 'PreSales Loop', tab: 'trackers', tone: 'off', value: 'Not set', detail: 'Ledger and review pages' });
  else if (st && !st.presales_loop.found) tiles.push({ id: 'loop', label: 'PreSales Loop', tab: 'trackers', tone: 'warn', value: 'Not found', detail: 'No data/ledger.json in the folder' });
  else tiles.push({
    id: 'loop', label: 'PreSales Loop', tab: 'trackers', tone: 'on',
    value: st ? n(st.presales_loop.entries, 'entry', 'entries') : 'Set',
    detail: st ? `${n(st.presales_loop.todos, 'to-do')} · ${st.presales_loop.planned} planned` : 'Read-only',
  });

  // Bob Shell
  if (!cfg.bob?.enabled) tiles.push({ id: 'bob', label: 'Bob Shell', tab: 'trackers', tone: 'off', value: 'Off', detail: 'Open tasks as activities' });
  else tiles.push({
    id: 'bob', label: 'Bob Shell', tab: 'trackers', tone: st && !st.bob.found ? 'warn' : 'on',
    value: st ? n(st.bob.open_tasks, 'open task') : 'On',
    detail: st && !st.bob.found ? 'No open tasks found' : 'Synced as activities',
  });

  // monday.com
  const boards = (cfg.monday?.boards ?? []).length;
  const token = !!st?.monday?.token_set;
  if (!boards && !token) tiles.push({ id: 'monday', label: 'monday.com', tab: 'trackers', tone: 'off', value: 'Not set', detail: 'Boards for accounts' });
  else tiles.push({
    id: 'monday', label: 'monday.com', tab: 'trackers', tone: boards && token ? 'on' : 'warn',
    value: n(boards, 'board'),
    detail: token ? 'Token saved' : 'No token yet',
  });

  // News
  const feeds = (cfg.news?.feeds ?? []).length;
  if (!feeds) tiles.push({ id: 'news', label: 'News feeds', tab: 'news', tone: 'off', value: 'None', detail: newsOn ? 'Add public feeds' : 'Switched off' });
  else tiles.push({
    id: 'news', label: 'News feeds', tab: 'news', tone: newsOn ? 'on' : 'warn',
    value: n(feeds, 'feed'),
    detail: newsOn ? 'Matched on this computer' : 'Switch "News feeds" is off',
  });

  // Playbooks
  const skillFolders = (cfg.skills_folders ?? []).filter(Boolean).length;
  const chosen = (cfg.playbook_skills ?? []).length;
  if (!skillFolders && skills) tiles.push({ id: 'playbooks', label: 'Playbooks', tab: 'playbooks', tone: 'on', value: n(skills, 'playbook'), detail: 'Built in; skill folders add more' });
  else if (!skillFolders) tiles.push({ id: 'playbooks', label: 'Playbooks', tab: 'playbooks', tone: 'off', value: 'Not set', detail: 'Skill folders with SKILL.md' });
  else tiles.push({
    id: 'playbooks', label: 'Playbooks', tab: 'playbooks', tone: skills === 0 ? 'warn' : 'on',
    value: skills == null ? n(skillFolders, 'folder') : n(skills, 'skill'),
    detail: skills === 0 ? 'No SKILL.md found' : chosen ? `${chosen} shown as playbooks` : 'All shown as playbooks',
  });

  return tiles;
}

export interface TabBadge {
  count?: string;
  tone?: 'warn';
  title?: string;
}

/** The chip on each tab: what is set up there, or "check" when a source in it needs a look. */
export function sourcesTabBadges(tiles: SourceTile[], opts: { dirty: boolean; scheduleOn: boolean }): Partial<Record<SourcesTab, TabBadge>> {
  const byTab = (tab: SourcesTab) => tiles.filter((t) => t.tab === tab);
  const badge = (tab: SourcesTab, onText: (on: SourceTile[]) => string | undefined): TabBadge | undefined => {
    const list = byTab(tab);
    const warn = list.filter((t) => t.tone === 'warn');
    if (warn.length) return { count: 'check', tone: 'warn', title: warn.map((t) => `${t.label}: ${t.detail}`).join(' · ') };
    const on = list.filter((t) => t.tone === 'on');
    return on.length ? { count: onText(on), title: on.map((t) => `${t.label}: ${t.value}`).join(' · ') } : undefined;
  };
  const out: Partial<Record<SourcesTab, TabBadge>> = {};
  const set = (tab: SourcesTab, b: TabBadge | undefined) => { if (b?.count) out[tab] = b; };
  set('wiki', badge('wiki', (on) => on[0].value.replace(/ pages?$/, '')));
  set('documents', badge('documents', (on) => on[0].value.replace(/ folders?$/, '')));
  set('trackers', badge('trackers', (on) => `${on.length} of 3`));
  set('playbooks', badge('playbooks', (on) => on[0].value.replace(/ (skills?|folders?|playbooks?)$/, '')));
  set('news', badge('news', (on) => on[0].value.replace(/ feeds?$/, '')));
  if (opts.dirty) out.sync = { count: 'unsaved', tone: 'warn', title: 'Changes in this section wait for Save' };
  else if (opts.scheduleOn) out.sync = { count: 'auto', title: 'Sync runs on a schedule' };
  return out;
}
