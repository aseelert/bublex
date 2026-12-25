/**
 * Find a setting: the cards inside the sections.
 * =============================================
 * A hand-kept list, one entry per card. `id` is the `id` of the card's heading in the section
 * (`<h3 id="sc-...">`); a test fails when an entry has no heading. Only fixed titles and keywords are
 * searched, never user data. Add an entry here when a card is added to a section.
 *
 * Card → tab map: a card that lives in a tab of its section names that tab (`tab`, the id of the tab in
 * the section's `SettingsTabs` bar). `scrollToCard` asks the bar to show the tab first, so a card in a
 * hidden tab is found too. `SECTION_TABS` lists the tab ids of every section that has a tab bar; a test
 * fails when a card of such a section has no tab, or names one the section does not have.
 */
import type { SettingsSection } from './useSettingsPage';
import { requestSettingsTab } from '../../utils/settings/settingsTabs';
import { getBackupSettings } from '../../services/api/backup.api';
import { AI_TAB_IDS } from '../../utils/settings/aiSettingsTabs';
import { SOURCES_TAB_IDS } from '../../utils/settings/sourcesTabs';

export interface SettingsCard {
  id: string;
  section: SettingsSection;
  title: string;
  keywords: string;
  /** The tab of the section that holds the card (only in sections with a tab bar, see SECTION_TABS). */
  tab?: string;
  /** Feature switches without which the card is not shown. */
  needs?: readonly string[];
  /** The card is shown although a feature of `needs` is off (asked when it is). */
  shownAnyway?: () => Promise<boolean>;
  /** Why the card can be missing although its features are on. */
  absent?: string;
}

/** The tab ids of the sections that are split into tabs (the `?tab=` values of their SettingsTabs bar). */
export const SECTION_TABS: Partial<Record<SettingsSection, readonly string[]>> = {
  admin: ['status', 'features', 'migrations'],
  ai: AI_TAB_IDS,
  mcp: ['connect', 'tools'],
  'my-sources': SOURCES_TAB_IDS,
};

const PASSWORD_FIRST = 'Set a password first, then it is shown here.';

export const SETTINGS_CARDS: SettingsCard[] = [
  { id: 'sc-ai-switches', section: 'ai', tab: 'models', title: "AI on or off", keywords: 'switch off disable ollama vector store search by meaning external models claude openai' },
  { id: 'sc-prompt-library', section: 'ai', tab: 'prompts', title: "Prompt library", keywords: 'prompts rewrite summary templates custom system overwritten' },
  { id: 'sc-ai-models', section: 'ai', tab: 'models', title: "Models", keywords: 'ollama chat model embedding model' },
  { id: 'sc-installed-models', section: 'ai', tab: 'models', title: "Installed models", keywords: 'ollama delete model' },
  { id: 'sc-download-models', section: 'ai', tab: 'models', title: "Download models", keywords: 'ollama pull recommended' },
  { id: 'sc-external-providers', section: 'ai', tab: 'providers', title: "External AI providers", keywords: 'claude openai compatible api key bob shell' },
  { id: 'sc-models-per-feature', section: 'ai', tab: 'features', title: "Models per feature", keywords: 'default provider route' },
  { id: 'sc-embedding-model', section: 'ai', tab: 'index', title: "Search index model", keywords: 'embeddings vectors outside server' },
  { id: 'sc-search-index', section: 'ai', tab: 'index', title: "Search index", keywords: 'milvus reindex health vectors' },
  { id: 'sc-note-tiles', section: 'appearance', title: "Tiles next to a note", keywords: 'ai summary hide show context tiles note panel right side action items people tags attachments' },
  { id: 'sc-auto-archive', section: 'activities', title: "Auto-archive", keywords: 'archive finished completed activities' },
  { id: 'sc-auto-archive-last-run', section: 'activities', title: "Last run", keywords: 'auto-archive undo' },
  { id: 'sc-today-notifications', section: 'activities', title: "Today & notifications", keywords: 'reminders overdue' },
  { id: 'sc-desktop-notifications', section: 'activities', title: "Desktop notifications", keywords: 'alerts mac' },
  { id: 'sc-doctor', section: 'admin', tab: 'status', title: "Doctor", keywords: 'health check problems' },
  { id: 'sc-data-storage', section: 'admin', tab: 'status', title: "Data storage", keywords: 'disk size folder' },
  { id: 'sc-move-data', section: 'admin', tab: 'status', title: "Move to another folder", keywords: 'move relocate database backups data folder location drive disk' },
  { id: 'sc-feature-switches', section: 'admin', tab: 'features', title: "Features", keywords: 'flags switches on off' },
  { id: 'sc-migrations', section: 'admin', tab: 'migrations', title: "Database migrations", keywords: 'upgrade schema' },
  { id: 'sc-updates', section: 'admin', tab: 'status', title: "Updates", keywords: 'version release update now git pull' },
  { id: 'sc-backup-schedule', section: 'backup', title: "Schedule", keywords: 'daily automatic folder retention' },
  { id: 'sc-backup-now', section: 'backup', title: "Back up now", keywords: 'manual copy' },
  { id: 'sc-available-backups', section: 'backup', title: "Available backups", keywords: 'restore list' },
  { id: 'sc-safety-copies', section: 'backup', title: "Safety copies", keywords: 'undo a restore', absent: 'There is no safety copy yet; a restore makes one.' },
  { id: 'sc-about-backups', section: 'backup', title: "About backups", keywords: 'what is in a backup' },
  { id: 'sc-backup-encryption', section: 'backup', title: "Encrypt backups", keywords: 'passphrase password aes encryption key', needs: ['backup_encryption'],
    shownAnyway: async () => !!(await getBackupSettings()).encrypt_backups },
  { id: 'sc-attachment-storage', section: 'backup', title: "Attachment storage", keywords: 'files images folder' },
  { id: 'sc-calendar-feed', section: 'calendar', title: "Calendar feed", keywords: 'ics outlook subscribe url' },
  { id: 'sc-import-event', section: 'calendar', title: "Import an event", keywords: 'ics meeting' },
  { id: 'sc-import-email', section: 'email-capture', title: "Import an e-mail", keywords: 'eml msg paste' },
  { id: 'sc-folder-watcher', section: 'email-capture', title: "Folder watcher", keywords: 'inbox drop folder' },
  { id: 'sc-recent-emails', section: 'email-capture', title: "Recent e-mails", keywords: 'history', absent: 'No e-mail was captured yet.' },
  { id: 'sc-import-account-file', section: 'import-export', title: "Import an account file", keywords: 'account import', needs: ['account_export_import'] },
  { id: 'sc-export-account', section: 'import-export', title: "Export an account", keywords: 'account export passphrase encrypted file', needs: ['account_export_import'] },
  { id: 'sc-share-export', section: 'import-export', title: "Share with a colleague", keywords: 'export share groups clusters accounts people customers contacts everything 1:1 full file' },
  { id: 'sc-share-import', section: 'import-export', title: "Import from a colleague", keywords: 'import share groups clusters accounts people customers contacts assign file' },
  { id: 'sc-merge-duplicates', section: 'import-export', title: "Merge duplicates", keywords: 'duplicate accounts people' },
  { id: 'sc-import-markdown', section: 'import-export', title: "Import notes from Markdown files", keywords: 'markdown md obsidian notion folder zip vault' },
  { id: 'sc-import-csv', section: 'import-export', title: "Import accounts and people from CSV", keywords: 'csv spreadsheet' },
  { id: 'sc-export-notes', section: 'import-export', title: "Export notes or accounts", keywords: 'csv json markdown' },
  { id: 'sc-mcp-server', section: 'mcp', tab: 'connect', title: "Server", keywords: 'url endpoint port' },
  { id: 'sc-mcp-token', section: 'mcp', tab: 'connect', title: "Access token", keywords: 'bearer secret' },
  { id: 'sc-mcp-connect', section: 'mcp', tab: 'connect', title: "Connect a client", keywords: 'claude code cursor snippet toolset' },
  { id: 'sc-mcp-try-asking', section: 'mcp', tab: 'connect', title: "Try asking", keywords: 'examples prompts' },
  { id: 'sc-mcp-tools', section: 'mcp', tab: 'tools', title: "Available tools", keywords: 'tool list usage calls tokens topics search choose select turn off on checkbox reset' },
  { id: 'sc-sources-overview', section: 'my-sources', tab: 'overview', title: "Sources at a glance", keywords: 'status found pages entries tasks overview', needs: ['personal_sources'] },
  { id: 'sc-sources-features', section: 'my-sources', tab: 'overview', title: "Features", keywords: 'sources switches' },
  { id: 'sc-sources-schedule', section: 'my-sources', tab: 'sync', title: "Schedule", keywords: 'sync interval', needs: ['personal_sources'] },
  { id: 'sc-markdown-wiki', section: 'my-sources', tab: 'wiki', title: "Markdown wiki", keywords: 'obsidian folder notes', needs: ['personal_sources'] },
  { id: 'sc-document-folders', section: 'my-sources', tab: 'documents', title: "Document folders", keywords: 'pdf docx files reference', needs: ['personal_sources'] },
  { id: 'sc-presales-loop', section: 'my-sources', tab: 'trackers', title: "PreSales Loop", keywords: 'loop export', needs: ['personal_sources', 'personal_sources_presales_loop'] },
  { id: 'sc-bob-shell', section: 'my-sources', tab: 'trackers', title: "Bob Shell", keywords: 'tasks agent command line', needs: ['personal_sources'] },
  { id: 'sc-playbooks', section: 'my-sources', tab: 'playbooks', title: "Playbooks (skills)", keywords: 'skills prompts', needs: ['personal_sources'] },
  { id: 'sc-monday', section: 'my-sources', tab: 'trackers', title: "monday.com", keywords: 'boards api token', needs: ['personal_sources', 'personal_sources_monday'] },
  { id: 'sc-news-feeds', section: 'my-sources', tab: 'news', title: "News feeds", keywords: 'rss atom headlines', needs: ['personal_sources', 'personal_sources_news'] },
  { id: 'sc-sources-sync', section: 'my-sources', tab: 'sync', title: "Sync", keywords: 'refresh now', needs: ['personal_sources'] },
  { id: 'sc-account-matches', section: 'my-sources', tab: 'accounts', title: "Account matches", keywords: 'aliases names mapping', needs: ['personal_sources'] },
  { id: 'sc-password', section: 'security', title: "Password", keywords: 'change set login' },
  { id: 'sc-require-login', section: 'security', title: "Require login", keywords: 'sign in' },
  { id: 'sc-recovery-codes', section: 'security', title: "Recovery codes", keywords: 'forgot lost', absent: PASSWORD_FIRST },
  { id: 'sc-authenticator', section: 'security', title: "Code from an authenticator app", keywords: 'totp two-factor 2fa', absent: PASSWORD_FIRST },
  { id: 'sc-sessions', section: 'security', title: "Sessions", keywords: 'log out devices', absent: PASSWORD_FIRST },
  { id: 'sc-script-tokens', section: 'security', title: "Script tokens", keywords: 'api bearer bbx', absent: PASSWORD_FIRST },
  { id: 'sc-security-calendar-feed', section: 'security', title: "Calendar feed", keywords: 'feed token renew', absent: PASSWORD_FIRST },
  { id: 'sc-forgot-password', section: 'security', title: "Forgot the password?", keywords: 'reset' },
  { id: 'sc-your-plan', section: 'sponsorship', title: "Your plan", keywords: 'free note limit 150' },
  { id: 'sc-sponsor-token', section: 'sponsorship', title: "Sponsor token", keywords: 'licence key' },
  { id: 'sc-token-refresh', section: 'sponsorship', title: "Keeping the token current", keywords: 'refresh' },
  { id: 'sc-recording', section: 'voice-notes', title: "Recording", keywords: 'microphone dictation' },
  { id: 'sc-local-transcription', section: 'voice-notes', title: "Local transcription", keywords: 'whisper faster-whisper model speech' },
  { id: 'sc-new-webhook', section: 'webhooks', title: "New webhook", keywords: 'url event note activity opportunity', needs: ['webhooks'] },
  { id: 'sc-contacts-import', section: 'connections', title: "Contacts", keywords: 'import vcard vcf apple contacts customers address book' },
  { id: 'sc-task-sync', section: 'connections', title: 'Tasks', keywords: 'todoist microsoft to do reminders sync activities' },
  { id: 'sc-chat-capture', section: 'connections', title: 'Chats (Slack, Teams)', keywords: 'slack teams chat message thread capture note' },
  { id: 'sc-company-search', section: 'connections', title: 'Company search', keywords: 'confluence sharepoint onedrive atlassian pages search' },
  { id: 'sc-notebook-export', section: 'connections', title: 'NotebookLM', keywords: 'notebooklm gemini notebook google sources markdown export' },
  { id: 'sc-shortcuts', section: 'connections', title: "Shortcuts and Siri", keywords: 'apple shortcuts siri spotlight iphone voice' },
  { id: 'sc-archived-accounts', section: 'archive', title: "Archived accounts", keywords: 'restore delete' },
  { id: 'sc-archived-notes', section: 'archive', title: "Archived notes", keywords: 'restore delete' },
  { id: 'sc-recently-deleted', section: 'archive', title: "Recently deleted", keywords: 'trash bin restore undelete deleted notes', needs: ['recently_deleted'] },
  { id: 'sc-archived-activities', section: 'archive', title: "Archived activities", keywords: 'restore delete' },
  { id: 'sc-new-account', section: 'accounts', title: "Create new account", keywords: 'add' },
  { id: 'sc-new-cluster', section: 'clusters', title: "Create new cluster", keywords: 'add group' },
  { id: 'sc-new-customer', section: 'customers', title: "New customer", keywords: 'add contact' },
  { id: 'sc-new-person', section: 'persons', title: "New person", keywords: 'add colleague' },
  { id: 'sc-new-product-name', section: 'product-highlights', title: "Add new product name", keywords: 'pill highlight' },
  { id: 'sc-new-role', section: 'roles', title: "Create new role", keywords: 'add job' },
  { id: 'sc-linkedin-prompts', section: 'linkedin', title: 'Prompts', keywords: 'linkedin outreach drafts messages' },
  { id: 'sc-linkedin-templates', section: 'linkedin', title: 'Templates', keywords: 'linkedin outreach message templates' },
  { id: 'sc-linkedin-product-tags', section: 'linkedin', title: 'Product tags', keywords: 'linkedin outreach products' },
];

/** Cards that match every word of the query (title, keywords, id). Sections switched off are left out. */
export function searchCards(query: string, opts: { linkedInEnabled?: boolean } = {}): SettingsCard[] {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  return SETTINGS_CARDS.filter((c) => {
    if (c.section === 'linkedin' && opts.linkedInEnabled === false) return false;
    const hay = `${c.title} ${c.keywords}`.toLowerCase();
    return words.every((w) => hay.includes(w));
  });
}

/** Where a card lives: its section and, in a section with tabs, its tab. */
export function cardTab(id: string): { section: SettingsSection; tab: string } | null {
  const card = SETTINGS_CARDS.find((c) => c.id === id);
  return card?.tab ? { section: card.section, tab: card.tab } : null;
}

const FLASH_CLASS = 'bx-card-flash';

/**
 * Scroll to a card and flash it. A card in a tab first asks the section's tab bar to show that tab
 * (card → tab map above). The section may still be loading (lazy), so wait up to 4 seconds
 * for the heading to appear; a form that is still closed is opened with its button (`data-opens`).
 * `onMissing` runs when it never appears. Returns a function that stops waiting.
 */
export function scrollToCard(id: string, onMissing?: () => void): () => void {
  const where = cardTab(id);
  if (where) requestSettingsTab(where.section, where.tab);
  let tries = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const attempt = () => {
    const el = document.getElementById(id);
    if (el) {
      const card = (el.closest('.bz-card, .rounded-xl') as HTMLElement | null) ?? el.parentElement ?? el;
      // the whole card, with its top edge and flash ring in view (scroll-margin-top in pages-settings.css)
      card.scrollIntoView({ block: 'start', behavior: 'smooth' });
      card.classList.remove(FLASH_CLASS);
      void card.offsetWidth; // restart the animation
      card.classList.add(FLASH_CLASS);
      setTimeout(() => card.classList.remove(FLASH_CLASS), 2200);
      return;
    }
    document.querySelector<HTMLElement>(`[data-opens="${id}"]`)?.click();
    if (++tries < 40) timer = setTimeout(attempt, 100);
    else onMissing?.();
  };
  timer = setTimeout(attempt, 50);
  return () => { if (timer) clearTimeout(timer); };
}
