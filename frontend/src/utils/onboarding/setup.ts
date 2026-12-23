/** First-start setup: what is sent and what the window says. */
import type { BackupFolderCheck, DataFolderCheck, SetupChoice, SetupStatus } from '../../services/api/setup.api';

export interface SetupForm {
  dataFolder: string;
  backupEnabled: boolean;
  /** null = the user did not pick one: `backups` inside the data folder. */
  backupFolder: string | null;
}

/** The backup folder to show: the user's own, else the suggestion that moves along with the data folder. */
export function shownBackupFolder(form: SetupForm, status: SetupStatus, data: DataFolderCheck | null): string {
  if (form.backupFolder !== null) return form.backupFolder;
  if (!status.backups.follows_data_folder) return status.backups.folder;
  return `${data?.folder ?? status.data.folder}/backups`;
}

export const isInside = (path: string, folder: string): boolean => path === folder || path.startsWith(`${folder.replace(/\/+$/, '')}/`);

/** Everything is checked and usable. */
export function setupReady(form: SetupForm, status: SetupStatus, data: DataFolderCheck | null, backup: BackupFolderCheck | null): boolean {
  if (!status.data.fixed_by && (!data || !!data.error)) return false;
  if (data?.existing || !form.backupEnabled || form.backupFolder === null) return true;
  return !!backup && !backup.error;
}

export function setupChoice(form: SetupForm, status: SetupStatus, data: DataFolderCheck | null): SetupChoice {
  return {
    ...(status.data.fixed_by ? {} : { data_folder: data?.folder ?? form.dataFolder }),
    use_existing: !!data?.existing,
    backup_enabled: form.backupEnabled,
    ...(form.backupEnabled && form.backupFolder !== null ? { backup_folder: form.backupFolder } : {}),
  };
}

/** Why the folder cannot be chosen here. */
export const fixedReason = (by: SetupStatus['data']['fixed_by']): string =>
  by === 'container'
    ? 'Bublex runs in a container. The folder is the volume you mounted; change it where you start the container.'
    : 'This folder comes from an environment variable. Change it where you start Bublex.';

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
export const existingText = (e: NonNullable<DataFolderCheck['existing']>): string =>
  `There is already a Bublex database in this folder, with ${plural(e.notes, 'note', 'notes')} and ${plural(e.accounts, 'account', 'accounts')}. Bublex will use it, with its own backup settings.`;
