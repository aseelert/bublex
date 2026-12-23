/**
 * First-start setup API
 * Where the database and the backups live, asked once while the installation is empty.
 */
import { apiClient } from './client';

export interface SetupStatus {
  /** Ask now: the first start is not answered yet, or the chosen folder is missing. */
  needed: boolean;
  /** The chosen data folder when it is not there (a drive that is not connected). */
  missing_folder: string | null;
  data: { folder: string; database: string; default_folder: string; source: string; fixed_by: 'container' | 'environment' | null };
  backups: { enabled: boolean; folder: string; time: string; retention_days: number; follows_data_folder: boolean };
}

export interface DataFolderCheck {
  /** The folder that would really be used (a folder with other files in it gets a "Bublex" folder). */
  folder: string | null;
  database: string | null;
  existing: { path: string; notes: number; accounts: number; modified_at: string } | null;
  error: string | null;
  warning: string | null;
  free_bytes: number | null;
  browse_from: string | null;
}

export interface BackupFolderCheck { folder: string | null; error: string | null; browse_from: string | null }

export interface SetupChoice {
  data_folder?: string;
  use_existing?: boolean;
  backup_enabled: boolean;
  backup_folder?: string;
}

export const getSetup = async (): Promise<SetupStatus> => (await apiClient.get('/setup')).data;

export const checkSetupFolders = async (body: { data_folder?: string; backup_folder?: string }): Promise<{ data: DataFolderCheck | null; backup: BackupFolderCheck | null }> =>
  (await apiClient.post('/setup/check', body)).data;

export const applySetup = async (choice: SetupChoice): Promise<SetupStatus> =>
  (await apiClient.post('/setup', { confirm: true, ...choice }, { timeout: 120000 })).data;

export const retryMissingFolder = async (): Promise<{ found: boolean }> => (await apiClient.post('/setup/retry', null, { timeout: 120000 })).data;

// ---- moving a filled installation (Settings, Admin, Data storage)

export type MoveWhat = 'everything' | 'data' | 'backups';

export interface MovePlan {
  what: MoveWhat;
  from_folder: string;
  /** The folder that would really be used. */
  folder: string | null;
  backup_folder: string;
  files: number;
  bytes: number;
  free_bytes: number | null;
  existing: DataFolderCheck['existing'];
  /** What is somewhere else and stays there. */
  stays: { name: string; folder: string }[];
  error: string | null;
  warning: string | null;
  browse_from: string | null;
}

export interface MoveState {
  state: 'idle' | 'running' | 'done' | 'failed';
  what?: MoveWhat;
  step?: 'copy' | 'pause' | 'database' | 'check' | null;
  files_done?: number;
  files?: number;
  folder?: string;
  old_folder?: string;
  /** What was copied from the old folder. Only this may be deleted there: data-location or backups may still be needed. */
  old_copy?: string[];
  index_rebuilt?: boolean;
  error?: string | null;
}

export const checkMove = async (what: MoveWhat, folder: string): Promise<MovePlan> => (await apiClient.post('/setup/move/check', { what, folder })).data;

export const startMove = async (what: MoveWhat, folder: string, setAsideExisting: boolean): Promise<MoveState> =>
  (await apiClient.post('/setup/move', { what, folder, confirm: true, set_aside_existing: setAsideExisting })).data;

export const getMove = async (): Promise<MoveState> => (await apiClient.get('/setup/move')).data;
