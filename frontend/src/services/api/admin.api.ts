/**
 * Admin API
 * Feature flags and database migration history (Settings → Admin).
 */
import { apiClient } from './client';

export interface FeatureFlag {
  key: string;
  label: string;
  description: string;
  default: boolean;
  enabled: boolean;
  overridden: boolean;
  requires_db: boolean;
  issue?: string | null;
  /** The tab of Settings → Admin → Features that holds the switch (ai, notes, goals, capture, sources, connections, system). */
  area?: string;
  /** MCP tools that need this switch (0 for a switch without tools). */
  mcp_tools?: number;
  /** About how many tokens those tools cost in the tool list (characters / 4). */
  mcp_tokens?: number;
  /** How many of them assistants are offered right now (fewer while another switch they need is off). */
  mcp_tools_offered?: number;
}

export type MigrationState = 'applied' | 'pending' | 'failed' | 'drift' | 'unknown';
export type MigrationOverallState = 'ok' | 'pending' | 'failed' | 'drift' | 'ahead';

export interface MigrationEntry {
  id: string;
  description: string;
  state: MigrationState;
  applied_at?: string | null;
  duration_ms?: number | null;
  backend_version?: string | null;
  git_commit?: string | null;
  git_branch?: string | null;
  checksum_applied?: string | null;
  checksum_expected?: string;
  error?: string | null;
}

export interface MigrationStatus {
  state: MigrationOverallState;
  expected_latest: string | null;
  applied_latest: string | null;
  migrations: MigrationEntry[];
  unknown: MigrationEntry[];
  /** The backup taken before the last migration run (status ok | unverified | failed). */
  pre_migration_backup?: { status: 'ok' | 'unverified' | 'failed'; path: string | null; error: string | null; migration_id: string | null; at: string } | Record<string, never>;
  backend: { version: string; git_commit: string | null; git_branch: string | null };
}

export const getFeatureFlags = async (): Promise<FeatureFlag[]> => {
  const response = await apiClient.get('/admin/features');
  return response.data;
};

export const setFeatureFlag = async (key: string, enabled: boolean): Promise<FeatureFlag> => {
  const response = await apiClient.put(`/admin/features/${key}`, { enabled });
  return response.data;
};

export type DoctorStatus = 'ok' | 'warning' | 'error';
export interface DoctorCheck {
  id: string;
  label: string;
  status: DoctorStatus;
  detail: string;
}
/** One read-only health check of this installation (Settings → Admin → Doctor, `./scripts/bublex.sh doctor`). */
export interface DoctorReport {
  overall: DoctorStatus;
  checks: DoctorCheck[];
  generated_at: string;
}
export const getDoctor = async (): Promise<DoctorReport> => (await apiClient.get('/admin/doctor', { timeout: 60000 })).data;

export const getMigrationStatus = async (): Promise<MigrationStatus> => {
  const response = await apiClient.get('/admin/migrations');
  return response.data;
};

export const runPendingMigrations = async (): Promise<{ result: { applied: string[]; failed: string | null; backup: string | null }; status: MigrationStatus }> => {
  const response = await apiClient.post('/admin/migrations/run');
  return response.data;
};

/** Cheap reachability probe for the connection banner (Settings → Admin shows the same version). */
export const pingBackend = async (timeoutMs = 5000): Promise<{ version: string }> => {
  const response = await apiClient.get('/admin/version', { timeout: timeoutMs });
  return response.data;
};

export type UpdateStatusName = 'disabled' | 'unchecked' | 'up_to_date' | 'behind' | 'restart_needed' | 'not_on_main' | 'cannot_check';

/** Result of the update check (Settings → Admin): the running version compared with origin/main. */
export interface UpdateCheck {
  status: UpdateStatusName;
  running_commit: string | null;
  running_branch: string | null;
  remote_commit: string | null;
  behind_count: number;
  commits: { sha: string; subject: string }[];
  changelog_titles: string[];
  restart_needed: boolean;
  /** git | homebrew | docker | unknown */
  install_method?: string;
  steps: string[];
  /** Exact commands to paste into a terminal (with the real folder). */
  commands?: string[];
  checked_at: string | null;
  message: string | null;
  /** BACKEND_VERSION of the running backend. */
  running_version?: string;
  /** Homebrew and container installs: the newest release (X.Y.Z) when it is newer than the running one. */
  latest_version?: string | null;
}

export const getUpdateCheck = async (): Promise<UpdateCheck> => {
  const response = await apiClient.get('/admin/update-check');
  return response.data;
};

/** Running version, as shown in the top bar. */
export interface VersionInfo {
  version: string;
  git_commit: string | null;
  git_branch: string | null;
}

export const getVersionInfo = async (): Promise<VersionInfo> => {
  const response = await apiClient.get('/admin/version');
  return response.data;
};

export type InstallMethod = 'git' | 'homebrew' | 'docker' | 'unknown';

/** Preflight of "Update now" (changes nothing). */
export interface UpdatePlan {
  install_method: InstallMethod;
  can_apply: boolean;
  blockers: string[];
  current: { version: string; commit: string | null; branch: string | null };
  target: { commit: string | null; behind_count: number };
  dependency_files_changed: string[];
  backup: { directory: string; will_write: string[]; free_bytes: number | null; encrypted: boolean };
  steps: string[];
  upgrade_command: string | null;
}

export type UpdateRunState = 'idle' | 'running' | 'restarting' | 'done' | 'failed';
export type UpdateStepState = 'pending' | 'running' | 'done' | 'failed';

export interface UpdateStep {
  /** preflight, backup, pull, setup, restart_backend, restart_frontend, verify (older versions: restart) */
  name: string;
  state: UpdateStepState;
  detail?: string | null;
  /** ISO time the step started; with timeout_s the app shows elapsed time and a step that takes too long. */
  started_at?: string | null;
  finished_at?: string | null;
  elapsed_s?: number | null;
  timeout_s?: number | null;
  /** Heartbeat of a long step: the last line of its output. */
  last_output?: string | null;
}

export interface UpdateStatus {
  state: UpdateRunState;
  steps: UpdateStep[];
  backup: { directory: string | null; files: { path: string; size: number }[] } | null;
  before: { commit: string | null; notes: number; activities: number } | null;
  after: { commit: string | null; notes: number; activities: number } | null;
  error: string | null;
  /** Identifies the run, so a leftover state from an earlier run is not mistaken for this one. */
  job_id?: string | null;
  /** The commit the pull brought in: the restarted backend must report it. */
  target_commit?: string | null;
  /** Name of the step that failed (with state failed). */
  failed_step?: string | null;
  updated_at?: string | null;
}

export const getUpdatePlan = async (): Promise<UpdatePlan> => {
  const response = await apiClient.get('/admin/update/plan', { timeout: 30000 });
  return response.data;
};

export const applyUpdate = async (): Promise<{ job_id: string }> => {
  const response = await apiClient.post('/admin/update/apply', { confirm: true });
  return response.data;
};

/** The update status the frontend dev server keeps while the backend is down (see vite.config.ts); null if none. */
export const getUpdateStatusFallback = async (): Promise<UpdateStatus | null> => {
  try {
    const response = await fetch('/__bublex/update-status', { cache: 'no-store' });
    if (!response.ok) return null;
    const data = (await response.json()) as UpdateStatus;
    return data && data.state && (data.state as string) !== 'unknown' ? data : null;
  } catch {
    return null;
  }
};

export const getUpdateStatus = async (): Promise<UpdateStatus> => {
  const response = await apiClient.get('/admin/update/status', { timeout: 5000 });
  return response.data;
};

/** Check now (git fetch origin main); needs the feature flag `update_check`. */
export const runUpdateCheck = async (): Promise<UpdateCheck> => {
  const response = await apiClient.post('/admin/update-check', undefined, { timeout: 60000 });
  return response.data;
};

/** One storage location (Settings → Admin, the storage button next to the credit). */
export type StorageState = 'ok' | 'read_only' | 'missing' | 'blocked';
export interface StorageItem {
  path: string;
  exists: boolean;
  readable: boolean;
  writable: boolean;
  size_bytes: number | null;
  modified_at: string | null;
  error: string | null;
  status: StorageState;
  in_data_folder?: boolean;
}
export type StorageTarget = 'data_folder' | 'database' | 'search_index' | 'backups' | 'code_folder';
export interface StorageInfo {
  overall: 'ok' | 'warning' | 'error';
  problems: string[];
  /** Worth knowing, not a fault (for example a database outside the data folder). */
  notices: string[];
  data_folder: StorageItem & { source: 'default' | 'environment' | 'data_location_file' };
  database: StorageItem & {
    migrations: { state: string; applied_latest: string | null; expected_latest: string | null };
    notes: number | null;
    accounts: number | null;
    journal_mode: string | null;
  };
  search_index: StorageItem & {
    folder: string;
    indexed_notes: number | null;
    not_indexed_notes: number | null;
    /** Search by meaning on (#114); false: no index is kept. Absent on an older backend. */
    enabled?: boolean;
    /** ai_off | vector_store_off | vector_store_unavailable */
    off_reason?: string | null;
  };
  backups: StorageItem & { enabled: boolean; encrypted: boolean; last_backup_at: string | null };
  code_folder: StorageItem & { version: string; git_commit: string | null; git_branch: string | null };
  can_reveal: boolean;
}

/** Which database, search index and backup folder this backend uses, and whether each is usable. Read-only. */
export const getStorageInfo = async (): Promise<StorageInfo> => {
  const response = await apiClient.get('/admin/storage', { timeout: 15000 });
  return response.data;
};

/** Show a known data location in Finder (macOS). */
export const revealStorage = async (target: StorageTarget): Promise<void> => {
  await apiClient.post('/admin/storage/reveal', { target });
};
