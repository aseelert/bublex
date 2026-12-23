import type { ChatCitation } from '../utils/ai/citations';
/**
 * TypeScript Type Definitions
 * ===========================
 * 
 * Central type definitions for the Bublex frontend.
 * 
 * These interfaces mirror the backend Pydantic schemas and SQLAlchemy models.
 * Keep in sync with:
 *   - backend/app/schemas/*.py (Pydantic schemas)
 *   - backend/app/models/*.py (SQLAlchemy models)
 * 
 * Key Types:
 *   - Account: Customer account with person assignments
 *   - Note: Meeting note with content, tags, persons
 *   - Person: Team member with role
 *   - ActionItem: Task with status and assignments
 *   - SearchResult: Semantic/fulltext search result
 * 
 * Related Files:
 *   - src/services/api.ts: API client using these types
 *   - src/components/*.tsx: UI components using these types
 */

export interface Role {
  id: number;
  name: string;
  description?: string;
  color?: string;
  icon_name?: string;
  created_at: string;
  updated_at: string;
}

export interface Person {
  id: number;
  name: string;
  role_type?: string;  // legacy free-text role, kept for compat
  role_id?: number;
  role?: Role;  // nested role object
  show_in_main_filter: boolean;
  title?: string | null;
  email?: string | null;
  phone?: string | null;
  address?: string | null;
  created_at: string;
  /** Set while the person is archived (hidden from pickers, kept on old notes). */
  archived_at?: string | null;
  accounts?: AccountSummary[];
}

export interface AccountSummary {
  id: number;
  name: string;
  regional_zuordnung?: string;
}

export interface Customer {
  id: number;
  name: string;
  title?: string;  // free-text job title (e.g. CEO, DB Engineer)
  email?: string;
  phone?: string;
  address?: string;
  created_at: string;
  archived_at?: string | null;
}

export interface CustomerWithAccounts extends Customer {
  accounts?: AccountSummary[];
}

export interface Cluster {
  id: number;
  name: string;
  description?: string;
  created_at: string;
  updated_at: string;
  archived_at?: string | null;
  accounts?: AccountSummary[];
}

export interface Account {
  id: number;
  name: string;
  regional_zuordnung?: string;
  location_city?: string;
  location_address?: string;
  salesforce_opportunities_link?: string;
  salesforce_opportunities_links?: string[];
  salesforce_opportunities?: SalesforceOpportunity[];
  icon_name?: string;
  color?: string;  // Background color
  icon_color?: string;  // Icon color
  notes_count?: number;
  /** Open + in-progress, non-archived activities (0 = none). */
  open_action_items_count?: number;
  opportunities_count?: number;
  last_note_activity?: string;
  created_at: string;
  updated_at: string;
  /** Set while the account is archived (hidden everywhere, restorable). */
  archived_at?: string | null;
  /** Private space: left out of cross-account views unless "Include private" is on. */
  is_personal?: boolean;
  // Team: persons assigned to this account (each carries nested role)
  assigned_persons?: Person[];
  assigned_customers?: Customer[];
  clusters?: Cluster[];
  // For create/update operations
  assigned_person_ids?: number[];
  assigned_customer_ids?: number[];
  cluster_ids?: number[];
}

// Cluster create/update request payloads (mirror backend ClusterCreate/ClusterUpdate)
export interface ClusterCreate {
  name: string;
  description?: string | null;
  account_ids?: number[] | null;
}

export interface ClusterUpdate {
  name?: string | null;
  description?: string | null;
  account_ids?: number[] | null;
}

export type OpportunityStage = 'engage' | 'qualify' | 'design' | 'propose' | 'negotiate' | 'closing' | 'closed';
export type OpportunityOutcome = 'won' | 'lost';

export interface SalesforceOpportunity {
  id?: number; // stable row id (absent on entries not saved yet)
  title: string;
  link: string;
  note_ids?: number[];
  archived?: boolean;
  // Optional pipeline details
  amount?: number;
  currency?: string;
  stage?: OpportunityStage;
  outcome?: OpportunityOutcome; // only with stage 'closed'
  last_checked?: string; // ISO date
}

// Alias for backward compatibility - ExternalLink is the new name
export type ExternalLink = SalesforceOpportunity;

// Note-type taxonomy. The backend stores meeting_type as a plain
// string and may still return the legacy 'online' value until the DB migration
// runs; treat 'online' as 'customer' for display/color (see normalizeNoteType).
// 'onsite' is its own type now (On-site Customer) and captures/shows LOCATION.
export type MeetingType = 'customer' | 'onsite' | 'email' | 'partner' | 'internal' | 'generic';

export interface Note {
  id: number;
  account_id: number;
  title: string;
  content?: string;
  due_date?: string;
  position: number;
  meeting_type: MeetingType;
  is_archived?: boolean;
  is_sensitive?: boolean;
  is_pinned?: boolean;
  location_visited: boolean;
  location_city?: string;
  location_address?: string;
  parent_note_id?: number;
  created_at: string;
  updated_at: string;
  embedding_ready?: boolean;
  /** Background indexing state; null/absent for notes that predate it. */
  embedding_status?: 'pending' | 'indexed' | 'failed' | null;
  assigned_persons?: Person[];
  assigned_customers?: Customer[];
  tags?: string[];
  parent_note?: Note;
}

export interface BackupSettings {
  backup_enabled: boolean;
  backup_directory: string;
  backup_time: string;
  retention_days: number;
  last_backup_at?: string;
  /** New backups are encrypted (*.db.enc). The passphrase itself is never returned by the API. */
  encrypt_backups?: boolean;
  key_configured?: boolean;
  key_source?: 'file' | 'env' | null;
  key_file?: string | null;
  /** Feature flag "backup_encryption" (Settings, Admin). */
  encryption_available?: boolean;
  /** Feature flag "backup_restore" (Settings, Admin). */
  restore_enabled?: boolean;
}

export interface BackupRunResponse {
  success: boolean;
  message: string;
  sqlite_backup?: string;
  milvus_backup?: string;
}

export interface DirectoryInfo {
  name: string;
  path: string;
  is_parent: boolean;
}

export interface FileInfo {
  name: string;
  path: string;
  size: number;
  modified: string;
  type: string;
}

export interface DirectoryListResponse {
  current_path: string;
  parent_path: string | null;
  directories: DirectoryInfo[];
  files?: FileInfo[];
}

export interface BackupFileInfo {
  filename: string;
  filepath: string;
  size_bytes: number;
  size_formatted: string;
  created_at: string;
  database_type: 'sqlite' | 'milvus';
  encrypted?: boolean;
  /** ok / failed (plain SQLite, checked) / encrypted (needs the passphrase) / unchecked */
  integrity?: 'ok' | 'failed' | 'encrypted' | 'unchecked';
  integrity_detail?: string | null;
  /** 'safety' = copy of the database saved before an earlier restore (use it to undo). */
  source?: 'backup' | 'safety';
  restorable?: boolean;
}

export interface BackupVerifyResponse {
  ok: boolean;
  encrypted: boolean;
  message: string;
}

export type BackupTableCounts = Record<string, number | null>;

export interface RestoreReport {
  success: boolean;
  restored_from: string;
  encrypted: boolean;
  safety_copy: string | null;
  safety_copy_name: string | null;
  before: BackupTableCounts;
  backup_contents: BackupTableCounts;
  after: BackupTableCounts;
  notes_queued_for_reindex: number;
  steps: string[];
  started_at: string;
  finished_at: string;
  undo: string | null;
}

export interface NoteCreate {
  account_id: number;
  title: string;
  content?: string;
  due_date?: string;
  position?: number;
  meeting_type?: MeetingType;
  is_sensitive?: boolean;
  location_visited?: boolean;  // Kept for backward compatibility
  location_city?: string;
  location_address?: string;
  parent_note_id?: number;
  assigned_person_ids: number[];
  customer_ids?: number[];
  tags: string[];
}

export interface NoteUpdate {
  /** Move the note to another account (personal <-> business asks for confirmation first). */
  account_id?: number;
  title?: string;
  content?: string;
  due_date?: string | null;
  position?: number;
  meeting_type?: MeetingType;
  is_sensitive?: boolean;
  location_visited?: boolean;  // Kept for backward compatibility
  location_city?: string | null;
  location_address?: string | null;
  parent_note_id?: number;
  assigned_person_ids?: number[];
  customer_ids?: number[];
  tags?: string[];
  /** Optimistic locking: the updated_at you loaded. A newer stored version answers 409. */
  expected_updated_at?: string;
  /** "Keep my version" after a 409: the replaced text always goes into the version history. */
  overwrite?: boolean;
}

export interface OllamaStatus {
  connected: boolean;
  available_models: string[];
  chat_model: string;
  embedding_model: string;
  chat_model_available: boolean;
  embedding_model_available: boolean;
}

export interface OllamaPullResponse {
  success: boolean;
  status?: string;
  error?: string;
}

export interface ChatResponse {
  response: string;
  milvus_titles?: string[];
  milvus_sources?: string[];
  /** Structured source notes of the answer (BL-021); link them with utils/ai/citations. */
  citations?: ChatCitation[];
  debug_info?: {
    query_type?: string;
    account_id?: number;
    use_all_notes?: boolean;
    milvus_only?: boolean;
    context_length?: number;
    results_count?: number;
    has_context?: boolean;
    error?: string;
  };
}

export interface MilvusContextResponse {
  titles: string[];
}

export type ActionItemStatus = 'open' | 'in_progress' | 'completed' | 'cancelled';

export interface NoteInfo {
  id: number;
  title: string;
  account_id: number;
}

export interface ActionItem {
  id: number;
  account_id: number;
  note_ids?: number[];
  notes?: NoteInfo[];
  title: string;
  description?: string;
  status: ActionItemStatus;
  assigned_person_ids?: number[];
  assigned_persons?: Person[];
  customer_ids?: number[];
  assigned_customers?: Customer[];
  due_date?: string;
  /** Optional start / end time on due_date ("HH:MM:SS" from the API); null = whole day. */
  due_time?: string | null;
  due_end_time?: string | null;
  /** "Show in my calendar": false keeps the activity out of the calendar feed and its .ics (default true). */
  include_in_calendar?: boolean;
  position: number;
  /** Archived activities are hidden from lists, the board and counts unless asked for. */
  is_archived?: boolean;
  archived_at?: string | null;
  /** 'auto' when the auto-archive job archived it, 'user' when archived by hand. */
  archived_by?: 'user' | 'auto' | null;
  /** When the status last became completed (UTC); null for anything not completed. */
  completed_at?: string | null;
  /** Set when an auto-archived activity was restored, so it is not auto-archived again. */
  auto_archive_exempt?: boolean;
  created_at: string;
  updated_at: string;
}

export interface ActionItemCreate {
  /** Omit/null for a general activity; the backend uses the default account. */
  account_id?: number | null;
  note_ids?: number[];
  title: string;
  description?: string | null;
  status?: ActionItemStatus;
  assigned_person_ids?: number[];
  customer_ids?: number[];
  due_date?: string | null;
  due_time?: string | null;
  due_end_time?: string | null;
  include_in_calendar?: boolean;
}

export interface ActionItemUpdate {
  title?: string;
  description?: string | null;
  status?: ActionItemStatus;
  assigned_person_ids?: number[];
  customer_ids?: number[];
  due_date?: string | null;
  due_time?: string | null;
  due_end_time?: string | null;
  include_in_calendar?: boolean;
  note_ids?: number[];
  position?: number;
  is_archived?: boolean;
  /** Optimistic locking: the updated_at you loaded. A newer stored version answers 409. */
  expected_updated_at?: string;
}

export interface SearchResult {
  note_id: number;
  title: string;
  /** First 500 characters ('' for sensitive notes). */
  content: string;
  account_id: number;
  account_name: string;
  tags: string[];
  assigned_persons: string[];
  created_at: string;
  updated_at: string;
  /** About 240 characters around the first hit ('' for sensitive notes). */
  snippet?: string;
  /** Why the note is in the list. */
  match?: 'keyword' | 'meaning' | 'both' | 'filter';
  /** Similarity 0..1 when the meaning side found the note. */
  score?: number | null;
  /** Query words found in title, content or tags. */
  matched_terms?: string[];
  meeting_type?: string;
  /** The note's date (YYYY-MM-DD). */
  meeting_date?: string | null;
  is_archived?: boolean;
  is_sensitive?: boolean;
}

export interface ProductHighlight {
  id: number;
  product_name: string;
}

// Statistics Types
export interface StatisticsOverview {
  total_notes: number;
  total_action_items: number;
  action_items_open: number;
  action_items_in_progress: number;
  action_items_completed: number;
  /** Status split of the non-archived activities and the other shared numbers (backend services/counts.py). */
  action_items_cancelled?: number;
  /** open + in progress: the number every other screen calls "open". */
  action_items_open_total?: number;
  action_items_overdue?: number;
  action_items_archived?: number;
  total_accounts: number;
  notes_current_week: number;
  notes_last_week: number;
  notes_last_4_weeks: number;
  avg_notes_per_week: number;
}

export interface AccountStatistics {
  account_id: number;
  account_name: string;
  total_notes: number;
  customer_calls: number;
  onsite_visits: number;
  internal_discussions: number;
  partner_meetings: number;
  action_items: number;
  total_activities: number;
}

export interface AccountStatisticsResponse {
  accounts: AccountStatistics[];
}

export interface WeeklyStats {
  week_start: string;
  week_end?: string;
  week_label: string;
  count: number;
  internal?: number;
  online?: number;
  onsite?: number;
  partner?: number;
  total?: number;
  is_current_week?: boolean;
  total_notes?: number;
  customer_calls?: number;
  onsite_visits?: number;
  partner_meetings?: number;
}

export interface MonthlyStats {
  month: string;
  label: string;
  count: number;
}

export interface AccountStats {
  account_name: string;
  count: number;
}

export interface NotesStatistics {
  /** customer = online meetings */
  by_meeting_type: Record<'customer' | 'onsite' | 'email' | 'partner' | 'internal' | 'generic', number>;
  by_week: WeeklyStats[];
  by_account: AccountStats[];
  by_month: MonthlyStats[];
}

export interface ActivitiesStatistics {
  internal_discussions: number;
  customer_calls: number;
  onsite_visits: number;
  partner_meetings: number;
  total_activities: number;
  by_week: WeeklyStats[];
}

export interface PerformanceMetrics {
  weekly_summary: WeeklyStats[];
  activity_distribution: {
    internal_percentage: number;
    customer_calls_percentage: number;
    onsite_visits_percentage: number;
    partner_meetings_percentage: number;
  };
}

export interface AdvancedStatistics {
  notes_by_day_of_week: Array<{ day: string; count: number }>;
  avg_notes_per_account: number;
  accounts_with_most_growth: Array<{
    account_name: string;
    recent_count: number;
    previous_count: number;
    growth: number;
  }>;
  activity_heatmap: Array<{
    month: string;
    internal: number;
    online: number;
    onsite: number;
    partner: number;
    total: number;
  }>;
  tags_frequency: Array<{ tag: string; count: number }>;
  quarterly_comparison: Array<{
    quarter: string;
    count: number;
    year: number;
    quarter_num: number;
  }>;
  engagement_scores: Array<{
    account_name: string;
    notes_count: number;
    action_items_count: number;
    engagement_score: number;
  }>;
  account_heatmap: Array<{
    account_id: number;
    account_name: string;
    notes_count: number;
    action_items_count: number;
    total_activity: number;
  }>;
}

// Manager Report Types
export interface ManagerReportFilters {
  dateRange: {
    start: string;
    end: string;
  };
  accountIds: number[];
  includeOpportunities: boolean;
  includeActionItems: boolean;
  actionItemStatuses: ActionItemStatus[]; // Filter which action item statuses to include
  useMilvus: boolean; // Enable Milvus for full note content (richer AI context)
  includeArchived: boolean; // Include archived notes (default: false)
  /** Include personal accounts (default: only when explicitly selected). */
  includePrivate?: boolean;
}

export interface ManagerReportAccountActivity {
  account_id: number;
  account_name: string;
  past_activities: {
    notes: Array<{
      id: number;
      title: string;
      created_at: string;
      meeting_type: MeetingType;
      content_preview: string;
      tags: string[];
    }>;
    completed_action_items: Array<{
      id: number;
      title: string;
      completed_at: string;
    }>;
    opportunities: string[];
  };
  future_activities: {
    open_action_items: Array<{
      id: number;
      title: string;
      due_date?: string;
      status: ActionItemStatus;
    }>;
    upcoming_notes: Array<{
      id: number;
      title: string;
      due_date?: string;
    }>;
  };
  metrics: {
    notes_count: number;
    meetings_count: number;
    action_items_completed: number;
    action_items_open: number;
  };
}

export interface ManagerReportData {
  period: {
    start: string;
    end: string;
  };
  accounts: ManagerReportAccountActivity[];
  summary: {
    total_notes: number;
    total_meetings: number;
    total_action_items_completed: number;
    total_action_items_open: number;
    accounts_count: number;
  };
}

export interface ManagerReportChatMessage {
  role: 'user' | 'assistant' | 'system';
  content: string;
  timestamp: string;
  report_data?: ManagerReportData;
}

export interface ManagerReportChatResponse {
  response: string;
  conversation_id?: string;
  context_used: boolean;
  /** The period the answer covers: the filters' range, or the one the question named. */
  period?: { start: string; end: string };
}

export interface ManagerReportGenerateRequest {
  filters: ManagerReportFilters;
  conversation_id?: string;
}

export interface ManagerReportChatRequest {
  message: string;
  conversation_id: string;
  filters: ManagerReportFilters;
}

/** Settings -> Activities: auto-archive of old completed activities, with the live preview and last run. */
export interface ActivitySettings {
  auto_archive_enabled: boolean;
  auto_archive_days: number;
  auto_archive_include_cancelled: boolean;
  /** Dry run: activities the job would archive right now. */
  eligible_count: number;
  /** Activities currently archived by the job (what "Restore all auto-archived" brings back). */
  auto_archived_count: number;
  last_auto_archive_at: string | null;
  last_auto_archive_count: number | null;
  /** Today digest: an account with no note for more than this many days is stale (7-730, default 30). */
  stale_account_days: number;
  /** Today digest: an open opportunity not checked for more than this many days is stale (1-365, default 14). */
  stale_opportunity_days: number;
  /** Today digest: open activities due within this many days are listed as due soon (1-30, default 7). */
  due_soon_days: number;
}

export type ActivitySettingsUpdate = Partial<
  Pick<
    ActivitySettings,
    'auto_archive_enabled' | 'auto_archive_days' | 'auto_archive_include_cancelled' | 'stale_account_days' | 'stale_opportunity_days' | 'due_soon_days'
  >
>;

/** Email capture (Settings -> Email capture): .eml / pasted e-mail -> note of type "email". */
export interface EmailAddress {
  name: string;
  address: string;
}

export interface EmailAttachmentInfo {
  filename: string;
  content_type: string;
  size_bytes: number;
  accepted: boolean;
  /** Why an attachment will not be stored (type not allowed, too large, ...). */
  reason: string | null;
}

export interface EmailCustomerSuggestion {
  id: number;
  name: string;
  email: string | null;
  matched_address: string;
  account_ids: number[];
}

export interface EmailPersonSuggestion {
  id: number;
  name: string;
  matched_address: string;
}

export interface EmailSuggestions {
  customers: EmailCustomerSuggestion[];
  people: EmailPersonSuggestion[];
  account_ids: number[];
}

export interface EmailDuplicate {
  note_id: number;
  title: string;
  account_id: number;
}

export interface EmailPreview {
  subject: string;
  from: EmailAddress | null;
  to: EmailAddress[];
  cc: EmailAddress[];
  date: string | null;
  message_id: string;
  body_source: 'plain' | 'html' | 'pasted' | 'none';
  body_preview: string;
  attachments: EmailAttachmentInfo[];
  duplicate: EmailDuplicate | null;
  suggestions: EmailSuggestions;
}

export interface EmailImportResult {
  created: boolean;
  duplicate: boolean;
  note: { note_id: number; title: string; account_id: number; account_name?: string; due_date?: string | null };
  attachments_stored?: number;
  attachments_skipped?: EmailAttachmentInfo[];
  suggestions: EmailSuggestions;
}

export interface EmailWatcherItem {
  file: string;
  status: 'imported' | 'duplicate' | 'failed';
  note_id?: number;
  title?: string;
  suggestions?: number;
  error?: string;
}

export interface EmailWatcherSummary {
  imported: number;
  duplicates: number;
  failed: number;
  suggestions: number;
  /** Activities imported from e-mails or .json files holding activities JSON (personal sources on). */
  activities?: number;
  remaining?: number;
  items: EmailWatcherItem[];
}

export interface EmailCaptureRecent {
  id: number;
  subject: string | null;
  from_address: string | null;
  source: 'upload' | 'paste' | 'mcp' | 'watcher';
  status: 'imported' | 'duplicate' | 'failed';
  note_id: number | null;
  captured_at: string | null;
}

export interface EmailCaptureStatus {
  capture_enabled: boolean;
  watcher_enabled: boolean;
  watch_folder: string | null;
  folder_problem: string | null;
  default_account_id: number | null;
  last_run_at: string | null;
  last_run_summary: EmailWatcherSummary | null;
  recent: EmailCaptureRecent[];
}

export type EmailWatcherRunResult = ({ ran: true } & EmailWatcherSummary) | { ran: false; reason: string };

/** Voice notes (BL-035): local transcription status for Settings -> Voice notes and the recorder. */
export interface VoiceStatus {
  /** The `voice_notes` feature flag. */
  enabled: boolean;
  /** The optional faster-whisper package is installed. */
  installed: boolean;
  package_version: string | null;
  model: string;
  /** The speech model is on this computer (it is never downloaded automatically). */
  model_installed: boolean;
  ready: boolean;
  device: string;
  max_audio_mb: number;
  /** What is missing and what to do, or "Ready". */
  message: string;
  install_command: string;
  download_command: string;
}

/** Calendar (ICS), Settings -> Calendar: feed info and the import of .ics events as meeting notes. */
export interface CalendarInfo {
  enabled: boolean;
  timezone: string;
  timezone_from: string;
  day_start: string;
  day_end: string;
  feed_url: string;
  /** Set when a login protects Bublex: the subscription address must carry it as `token=...`. */
  feed_token?: string | null;
  webcal_url: string;
  public_url: string;
  feed_limit: number;
}

export interface CalendarImportEvent {
  index: number;
  uid: string;
  summary: string;
  date: string | null;
  start: string | null;
  end: string | null;
  all_day: boolean;
  timezone: string;
  location: string;
  description: string;
  organizer: { name: string; email: string } | null;
  attendees: { name: string; email: string }[];
  status: string | null;
  recurring: boolean;
  duplicate: { note_id: number; title: string; account_id: number } | null;
  suggestions: EmailSuggestions;
}

export interface CalendarImportPreview {
  timezone: string;
  method: string | null;
  events: CalendarImportEvent[];
}

export interface CalendarImportResult {
  created: boolean;
  duplicate: boolean;
  note: { note_id: number; title: string; account_id: number; account_name?: string; due_date?: string | null; meeting_type?: string };
  suggestions: EmailSuggestions;
}

// ---- Starter databases (first start) ----
export interface StarterTemplate {
  id: 'example' | string;
  name: string;
  description: string;
  counts: Record<string, number | null>;
  size_bytes: number;
  /** Password protected template: the password is asked for before loading. */
  encrypted?: boolean;
}

export interface StarterListing {
  /** No notes, activities, customers or people (at most the default account). */
  is_empty: boolean;
  restore_enabled: boolean;
  templates: StarterTemplate[];
}

export * from './accountExport';
export * from './share';

/**
 * Login (login screen and Settings -> Security). Mirrors backend/app/api/auth.py.
 * The session is an HttpOnly cookie set by the backend; the web interface never holds a token.
 */
export type AuthReason = 'env' | 'switch' | 'remote';

export interface AuthStatus {
  login_required: boolean;
  /** Why a login is required: fixed by the installation, the owner's switch, or reached from another computer. */
  reason: AuthReason | null;
  password_set: boolean;
  /** A login is required but no password exists yet: show the first setup. */
  setup_needed: boolean;
  /** While the first setup is open: the command that prints the setup code on the machine where Bublex runs. */
  setup_code_command?: string | null;
  /** Where the setup code file is (home folder as ~; in a container the path inside it). Never the code. */
  setup_code_path?: string | null;
  setup_code_in_container?: boolean | null;
  authenticated: boolean;
  /** The switch "Require login"; null while the caller may not see it. */
  switch_on: boolean | null;
  /** The installation fixes the mode: the switch cannot be changed here. */
  switch_fixed: boolean;
  recovery_codes_left: number | null;
  /** The second factor (authenticator app code after the password); null while the caller may not see it. */
  totp_enabled?: boolean | null;
  /** When the second factor was switched on (Unix seconds). */
  totp_enabled_at?: number | null;
  min_password_length: number;
  /** Seconds to wait after too many wrong tries (0 = none). */
  retry_after: number;
}

/** Answers that show the recovery codes once (first setup, first password). */
export interface AuthStatusWithCodes extends AuthStatus {
  recovery_codes?: string[];
}

/** Step 1 of switching the second factor on: the QR code (an SVG data address) and the same key as text. */
export interface TotpSetup {
  secret: string;
  otpauth_uri: string;
  qr_svg: string;
}

/** A browser that is logged in. Times are Unix seconds. */
export interface AuthSession {
  id: number;
  created_at: number;
  last_seen_at: number | null;
  expires_at: number | null;
  user_agent: string | null;
  ip: string | null;
  current: boolean;
}

/** A token for scripts (`Authorization: Bearer ...`); the value itself is shown once, when it is created. */
export interface AuthScriptToken {
  id: number;
  name: string;
  created_at: number;
  last_seen_at: number | null;
}
