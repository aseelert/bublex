import { apiClient } from './client';
import { stoppable } from './ai-stop.api';

/** Personal sources (local markdown wiki, PreSales Loop, Bob Shell), flag personal_sources. */
export interface PersonalSourcesConfig {
  wiki: {
    enabled: boolean;
    path: string;
    plays_file: string;
    org_chart_file: string;
    /** Older settings only: read as the org chart account when org_chart_account is empty. */
    plays_account?: string;
    org_chart_account?: string;
    extra_paths?: string[];
  };
  presales_loop: { enabled: boolean; path: string };
  bob: { enabled: boolean; db_file: string };
  /** Source key (wiki page slug or source account name) to Bublex account id; -1 = don't sync. Sent in full, replaces the stored map. */
  account_map: Record<string, number>;
  /** Short name to the long names it stands for, e.g. {"uc": ["umbrella"]}, used by name matching. Sent in full. Missing = {}. */
  account_aliases?: Record<string, string[]>;
  /** Who Ask and the playbooks help, e.g. "You help a seller at your company". */
  ask?: { team: string; role: string };
  owner_person_id: number | null;
  skills_folders?: string[];
  playbook_skills?: string[];
  news?: { feeds: NewsFeed[]; max_age_hours?: number };
  /** The token is not part of the config: it lives in the system credential store (setMondayToken). */
  monday?: { me: string; boards: MondayBoard[] };
  schedule?: { enabled?: boolean; day?: string; time?: string };
  documents?: { folders: DocumentFolder[] };
}

export interface DocumentFolder {
  path: string;
  /** Bublex account for the whole folder; without one, each subfolder names an account. */
  account?: string;
}

export interface MondayBoard {
  id: string;
  /** Bublex account for the whole board, or */
  account?: string;
  /** a column whose value names the account per item */
  account_column?: string;
}

export interface NewsFeed {
  name: string;
  url: string;
  /** ["*"] for every account, or Bublex account names */
  accounts?: string[];
}

export interface PersonalSourcesStatus {
  wiki: { found: boolean; pages?: number; account_pages: number; people_pages: number; next_actions: number; plays: number };
  presales_loop: { found: boolean; entries: number; todos: number; planned: number; review_pages: number };
  bob: { found: boolean; open_tasks: number };
  documents?: { folders: number; found: boolean[]; indexed: number; embedded?: number; updated_at: string | null };
  monday?: { token_set: boolean; token_stored_in: string };
}

export interface DocumentsSyncReport {
  files: number;
  read: number;
  unchanged: number;
  cloud_only: number;
  too_large: number;
  unreadable: number;
  no_account: string[];
  embedded?: number;
  passages?: number;
  removed?: number;
  embed_errors?: number;
  missing_folders: string[];
}

export interface PersonalSources {
  enabled: boolean;
  config: PersonalSourcesConfig;
  status: PersonalSourcesStatus | null;
  config_file: string;
}

export interface PersonalSourcesSyncReport {
  dry_run: boolean;
  matched: Record<string, string>;
  skipped: string[];
  created: Record<string, number>;
  updated: Record<string, number>;
  documents?: DocumentsSyncReport;
}

export interface LedgerEntry {
  id: string;
  date: string;
  account: string;
  type: string;
  outcome: string;
  role: string;
  title: string;
  notes?: string;
  source?: string;
}

export interface PresalesLoopSummary {
  found: boolean;
  entries: number;
  by_type: Record<string, number>;
  by_outcome: Record<string, number>;
  by_account: Record<string, number>;
  by_role: Record<string, number>;
  by_month: Record<string, number>;
  recent: LedgerEntry[];
  todos: { key: string; label: string; account: string | null }[];
  planned: { date: string | null; account: string | null; title: string }[];
  pages: { kind: string; slug: string; title: string; markdown: string }[];
  review: PresalesReview | null;
}

export interface Ratio {
  n: number;
  d: number;
  open?: number;
  stopped?: number;
  pct: number | null;
  small_sample?: boolean;
}

/** Output of the PreSales Loop's own `loop.py review --json` (KPIs and goal checks). */
export interface PresalesReview {
  ok: boolean;
  reason?: string;
  period?: string;
  needs?: number;
  metrics?: {
    dn: Ratio; qual: Ratio; tw: Ratio; deals: Ratio; nd: Ratio;
    events: number; reg: number; att: number; eng: number;
    cust: string[];
    src: { opps: number; meet: number; held: number };
    assets: { built: number; reused: number };
    dnTrend?: { q: string; n: number; d: number }[];
  };
  goals?: {
    title: string;
    sub?: string;
    met: number;
    n: number;
    band: string;
    checks: { label: string; status: string; kind: string; a?: number | null; t?: number | null; text?: string }[];
  }[];
}

export interface WikiPerson {
  name: string;
  org: string | null;
  unit_title: string | null;
  customer_id: number | null;
}

export interface AccountWiki {
  found: boolean;
  reason?: string;
  slug?: string;
  title?: string;
  markdown?: string;
  people?: WikiPerson[];
  plays?: { play: string; label: string; why: string; people: WikiPerson[] }[];
}

export const getPersonalSources = async (): Promise<PersonalSources> => (await apiClient.get('/personal-sources')).data;

export const updatePersonalSources = async (config: Partial<PersonalSourcesConfig>): Promise<PersonalSources> =>
  (await apiClient.put('/personal-sources', config)).data;

export type AccountMatchState = 'mapped' | 'auto' | 'skipped' | 'unmatched';

/** One account found in a source, with what it is matched to. */
export interface SourceAccount {
  /** Wiki page slug or source account name: the key in account_map. */
  key: string;
  title: string;
  source: 'wiki' | 'presales_loop' | 'monday';
  /** Explicit entry in account_map: a Bublex account id, -1 = don't sync, null = none. */
  mapped: number | null;
  /** What name matching would pick without an entry. */
  auto: { id: number; name: string } | null;
  state: AccountMatchState;
}

export interface AccountMatches {
  /** Bublex accounts, sorted by name. */
  accounts: { id: number; name: string }[];
  sources: SourceAccount[];
}

export const getAccountMatches = async (): Promise<AccountMatches> =>
  (await apiClient.get('/personal-sources/account-matches')).data;

/** Stores the monday.com token in the system credential store; it is never sent back by any endpoint. */
export const setMondayToken = async (token: string): Promise<{ token_set: boolean; stored_in: string }> =>
  (await apiClient.put('/personal-sources/monday/token', { token })).data;

/** Tries one feed URL before it is saved (one request, same safety rules as the sync): reachable and readable as RSS/Atom? */
export interface FeedCheckResult {
  ok: boolean;
  items?: number;
  latest_title?: string;
  latest_date?: string | null;
  error?: string;
  /** The checked address was a web page: this is the feed it names. */
  feed_url?: string;
}
export const checkNewsFeed = async (url: string): Promise<FeedCheckResult> =>
  (await apiClient.post('/personal-sources/news/check', { url })).data;

export const testMondayToken = async (): Promise<{ ok: boolean; name?: string | null; error?: string }> =>
  (await apiClient.post('/personal-sources/monday/test')).data;

export const deleteMondayToken = async (): Promise<{ token_set: boolean }> =>
  (await apiClient.delete('/personal-sources/monday/token')).data;

export const syncPersonalSources = async (dryRun: boolean, sources?: string[]): Promise<PersonalSourcesSyncReport> =>
  (await apiClient.post('/personal-sources/sync', { dry_run: dryRun, sources })).data;

export const getPresalesLoop = async (): Promise<PresalesLoopSummary> => (await apiClient.get('/personal-sources/presales-loop')).data;

export const getAccountWiki = async (accountId: number): Promise<AccountWiki> =>
  (await apiClient.get(`/personal-sources/accounts/${accountId}/wiki`)).data;

export interface WikiPageRef {
  slug: string;
  title: string;
  type: string;
  /** When the file was last changed (ISO timestamp, UTC). */
  modified?: string | null;
}

export interface WikiPage extends WikiPageRef {
  /** Markdown; links to other wiki pages point to /wiki/<slug>. */
  markdown: string;
  backlinks: WikiPageRef[];
  account_id: number | null;
  /** The file below the wiki folder, e.g. "topics/Kafka.md". */
  path?: string;
  /** obsidian://open?path=... when the file is inside an Obsidian vault, else null. */
  obsidian_url?: string | null;
  /** The folder of that vault (it holds .obsidian), else null. */
  obsidian_vault?: string | null;
  /** Does Obsidian on this computer know the vault? false: Obsidian would answer "Vault not found"; null: unknown. */
  obsidian_vault_known?: boolean | null;
  /** The products and tags whose wiki page this is, and the notes that name them (newest first). */
  named_in?: WikiNamedIn;
}

/** A note that names the product or tag of a wiki page. A sensitive note comes with its title only. */
export interface WikiNamingNote {
  id: number;
  title: string;
  /** YYYY-MM-DD: the date of the note, else the day it was created. */
  date: string | null;
  account_id: number;
  account_name: string;
  is_sensitive: boolean;
  /** The product names and tags it was found by. */
  via: string[];
}

export interface WikiNamedIn {
  products: string[];
  tags: string[];
  notes: WikiNamingNote[];
  total: number;
}

/** A product or tag whose name matches the title of a general wiki page. */
export interface WikiTopic {
  name: string;
  slug: string;
  title: string;
  /** The page in the Wiki reader: /wiki/<slug>. */
  url: string;
  is_competitor?: boolean;
}

export interface WikiTopics {
  found: boolean;
  products: WikiTopic[];
  tags: WikiTopic[];
}

/** One wiki page found by the wiki search (Search page, My AI Bubbler). */
export interface WikiSearchHit extends WikiPageRef {
  path: string;
  /** The page in the Wiki reader: /wiki/<slug>. */
  url: string;
  /** Why it matched; absent when the pages are only listed. */
  match?: 'title' | 'words' | 'some_words' | 'meaning';
  snippet?: string;
  /** Only on the best hit: a longer passage (up to 1,500 characters) of the page. */
  passage?: string;
  /** Only on the best hit: true when `passage` is the whole page. */
  whole_page?: boolean;
  /** Similarity 0..1, for a match by meaning. */
  score?: number;
  /** The Bublex account the page is about, when it is about one. */
  account_id: number | null;
  account: string | null;
  /** True for a page about no single account. */
  every_account: boolean;
}

export interface WikiSearchParams {
  q: string;
  /** Comma-separated: the pages of these accounts and the pages about no single account. */
  account_ids?: string;
  /** Only pages that may be used for this account's answers. */
  account_id?: number;
  include_private?: boolean;
  limit?: number;
}

/** What Bublex reads in the wiki folders (the folder check in Settings → My sources). */
export interface WikiCheck {
  found: boolean;
  /** Why nothing was read (no folder chosen, no markdown files). */
  reason?: string;
  pages: number;
  /** A folder without account and people pages is a knowledge folder: all its pages are for every account. */
  folders: { name: string; pages: number; extra: boolean; kind: 'knowledge' | 'accounts' }[];
  types: { type: string; pages: number }[];
  account_pages: number;
  people_pages: number;
  for_one_account: number;
  for_every_account: number;
  meta_pages: number;
  links: { total: number; found: number; missing: number; files: number; examples: { link: string; times: number; page: string; page_title: string }[] };
  same_name: { names: number; pages: number; examples: { name: string; pages: string[] }[] };
  unread: string[];
  unread_count: number;
  without_type: number;
  properties: { name: string; pages: number; used: boolean }[];
  /** What the numbers mean, in plain sentences. */
  notes: string[];
}

export const getWikiCheck = async (): Promise<WikiCheck> => (await apiClient.get('/personal-sources/wiki/check')).data;

export const getWikiPages = async (q = ''): Promise<{ found: boolean; pages: WikiPageRef[] }> =>
  (await apiClient.get('/personal-sources/wiki/pages', { params: q ? { q } : {} })).data;

/** Wiki pages by words and by meaning, each with a passage. */
export const searchWiki = async (params: WikiSearchParams): Promise<{ found: boolean; pages: WikiSearchHit[]; total: number; meaning: boolean }> =>
  (await apiClient.get('/personal-sources/wiki/search', { params })).data;

export const getWikiPage = async (slug: string, params: { include_private?: boolean } = {}): Promise<WikiPage> =>
  (await apiClient.get(`/personal-sources/wiki/pages/${encodeURIComponent(slug)}`, { params: params.include_private ? { include_private: true } : {} })).data;

/** The products and tags that have a wiki page (a matching pill or tag opens it). */
export const getWikiTopics = async (): Promise<WikiTopics> => (await apiClient.get('/personal-sources/wiki/topics')).data;

export interface AccountOverview {
  account_id: number;
  wiki_slug: string | null;
  recent: { date: string; type: string; outcome: string; title: string }[];
  entries_90_days: number;
  open_activities: number;
  next_activities: { id: number; title: string; due_date: string | null }[];
  overdue_activities?: number;
  planned: { date: string | null; account: string | null; title: string }[];
  topics: { topic: string; mentions: number }[];
  themes: { slug: string; title: string }[];
  plays: OverviewPlay[];
  /** What is not set up for this account: wiki, wiki_page, org_chart, contacts, job_titles. */
  missing?: string[];
  initiatives?: { slug: string; title: string; pages: number }[];
  documents?: { count: number; latest: { title: string; modified: string | null; folder: string | null }[] };
  monday?: { fetched_at: string | null; groups: { board: string; group: string; items: number; open: number; owners: string[]; next: { name: string; due: string }[] }[] };
  organisation: {
    units: number;
    people: number;
    known: number;
    covered: OrgUnitRow[];
    gaps: OrgUnitRow[];
  } | null;
}

export interface OrgUnitRow {
  unit: string;
  head: { name: string; title: string } | null;
  people: number;
  known: number;
  known_names: string[];
}

export interface AccountAnswer {
  question: string;
  answer: string;
  sources: {
    people: { name: string; unit: string; title: string }[];
    play_groups: { play: string; label: string }[];
    notes: { id: number; title: string }[];
    contacts: { name: string; title: string }[];
    wiki_pages?: { slug: string; title: string }[];
    wiki_passages?: { title: string; modified: string | null }[];
    documents?: { title: string; modified: string | null }[];
  };
}

export const getAccountOverview = async (accountId: number): Promise<AccountOverview> =>
  (await apiClient.get(`/personal-sources/accounts/${accountId}/overview`)).data;

/** An earlier turn of the Ask conversation, sent back so the model can follow up on it. */
export interface AskTurn {
  question: string;
  answer: string;
}

/** `history` = earlier turns of the conversation, oldest first (the caller caps it); left out when empty. */
export const askAccount = async (accountId: number, question: string, history: AskTurn[] = [], signal?: AbortSignal): Promise<AccountAnswer> =>
  (await apiClient.post(
    `/personal-sources/accounts/${accountId}/ask`,
    history.length ? { question, history } : { question },
    stoppable(signal, { timeout: 300000 }),
  )).data;

/** A play on the account overview: the user's plays file, or a play Bublex ships (``default``), with how it
 * fits this account, computed from the account's own notes and contact job titles. */
export interface PlayStatus {
  kind: 'advanced' | 'early' | 'gap' | 'not_raised';
  label: string;
  opportunity: { id: number; title: string; stage: string | null; link: string } | null;
}

export interface OverviewPlay {
  play: string;
  groups: number;
  people: number;
  actions: string[];
  default?: boolean;
  trigger?: string | null;
  discovery?: string[];
  next_step?: string | null;
  raised?: boolean;
  mentions?: number;
  evidence?: { note_id: number; title: string; date: string | null; matched: string[] }[];
  roles?: { role: string; people: { customer_id: number; name: string; title: string | null }[] }[];
  /** Contacts linked to the notes that mention the play. */
  in_notes?: { customer_id: number; name: string; title: string | null }[];
  /** Potential against progression in one word; absent while the Play status switch is off. */
  status?: PlayStatus;
}

export interface Playbook {
  name: string;
  description: string;
  /** The input form the skill asks for (SKILL.md "bublex-form"): a meeting (default) or a pasted offering. */
  form?: 'meeting' | 'offering';
}

export interface PlaybookResult {
  skill: string;
  request: string;
  output: string;
  note_id: number | null;
  wiki_pages?: { slug: string; title: string }[];
  /** People whose unit and title were corrected from the org chart, or found in no source. */
  checked_people?: { name: string; kind: 'corrected' | 'not_found'; claimed: string; real?: string }[];
}

export const getPlaybooks = async (all = false): Promise<{ playbooks: (Playbook & { selected?: boolean })[] }> =>
  (await apiClient.get('/personal-sources/playbooks', { params: all ? { all: true } : {} })).data;

export const runPlaybook = async (accountId: number, skill: string, request: string, signal?: AbortSignal): Promise<PlaybookResult> =>
  (await apiClient.post(`/personal-sources/accounts/${accountId}/playbook`, { skill, request }, stoppable(signal, { timeout: 600000 }))).data;

export interface NewsItem {
  source: string;
  title: string;
  link: string;
  date: string | null;
  summary: string;
  matched: string[];
}

export interface AccountNews {
  /** Is the switch personal_sources_news on? */
  enabled: boolean;
  /** Feeds that apply to this account (its own and those for all accounts), also counted while the switch is off. */
  account_feeds?: number;
  reason?: string;
  fetched_at?: string | null;
  errors?: { feed: string; error: string }[];
  sources?: string[];
  plays?: Record<string, NewsItem[]>;
  customer?: NewsItem[];
  ibm_and_partners?: NewsItem[];
}

export const getAccountNews = async (accountId: number, refresh = false): Promise<AccountNews> =>
  (await apiClient.get(`/personal-sources/accounts/${accountId}/news`, { params: refresh ? { refresh: true } : {}, timeout: 120000 })).data;

/** A headline with the accounts it is about: assigned to the feed, or named in the text. */
export interface LatestNewsItem {
  source: string;
  title: string;
  link: string;
  date: string | null;
  summary: string;
  accounts: { id: number; name: string }[];
}

export interface LatestNews {
  enabled: boolean;
  /** Why there is nothing to show (switched off, no feeds). */
  reason?: string;
  fetched_at?: string | null;
  /** A refresh would download something: the last download is old, or a feed is new. */
  outdated?: boolean;
  errors?: { feed: string; error: string }[];
  sources?: string[];
  items: LatestNewsItem[];
  total: number;
}

/** The newest headlines of all feeds. Without `refresh` only what is already downloaded is read. */
export const getLatestNews = async (params: { refresh?: boolean; include_private?: boolean; limit?: number } = {}): Promise<LatestNews> =>
  (await apiClient.get('/personal-sources/news', { params, timeout: 120000 })).data;

export interface ActivityImportRow {
  date: string | null;
  account: string | null;
  matched: string | null;
  type: string | null;
  outcome: string | null;
  title: string | null;
  problems: string[];
  warnings: string[];
}

export interface ActivityImportResult {
  ok: boolean;
  error?: string;
  dry_run?: boolean;
  rows: ActivityImportRow[];
  imported?: number;
  rejected?: number;
  /** Top-level keys of the pasted JSON that were not used (e.g. "themes" of a weekly summary). */
  ignored?: string[];
  created?: Record<string, number>;
  updated?: Record<string, number>;
}

export const importActivities = async (text: string, dryRun: boolean): Promise<ActivityImportResult> =>
  (await apiClient.post('/personal-sources/activities/import', { text, dry_run: dryRun })).data;

export interface SourcesSchedule {
  schedule: { enabled?: boolean; day?: string; time?: string };
  next_run: string | null;
  pre_sync_commands: string[];
  status: {
    running?: boolean;
    last_started?: string;
    last_finished?: string;
    trigger?: string;
    last_result?: {
      ok: boolean;
      error?: string;
      commands?: { command: string; ok: boolean; seconds: number }[];
      sync?: { created?: Record<string, number>; updated?: Record<string, number>; skipped_accounts?: number };
    };
  };
}

export const getSourcesSchedule = async (): Promise<SourcesSchedule> => (await apiClient.get('/personal-sources/schedule')).data;

export const runSourcesNow = async (): Promise<{ started: boolean; reason?: string }> =>
  (await apiClient.post('/personal-sources/schedule/run')).data;
