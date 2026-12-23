/**
 * Backup API
 * Backup operations and filesystem browser
 */
import { apiClient } from './client';
import type { BackupSettings, BackupRunResponse, DirectoryListResponse, BackupFileInfo, BackupVerifyResponse, RestoreReport } from '../../types';

export const getBackupSettings = async (): Promise<BackupSettings> => {
  const response = await apiClient.get('/backup-settings');
  return response.data;
};

export const updateBackupSettings = async (settings: Partial<BackupSettings>): Promise<BackupSettings> => {
  const response = await apiClient.put('/backup-settings', settings);
  return response.data;
};

export const runBackupNow = async (): Promise<BackupRunResponse> => {
  const response = await apiClient.post('/backup-settings/run');
  return response.data;
};

/** Backup files plus the safety copies earlier restores saved. verify = integrity-check plain SQLite backups. */
export const listAvailableBackups = async (verify = false): Promise<BackupFileInfo[]> => {
  const response = await apiClient.get('/backup-settings/list-backups', { params: verify ? { verify: true } : {} });
  return response.data;
};

/** Check one backup; encrypted ones are opened with the passphrase (empty = use the stored key). */
export const verifyBackup = async (
  filename: string,
  source: 'backup' | 'safety' = 'backup',
  passphrase?: string
): Promise<BackupVerifyResponse> => {
  const response = await apiClient.post('/backup-settings/verify', { filename, source, passphrase: passphrase || null });
  return response.data;
};

/** Replace the database with a backup. The passphrase is sent in the body only and never stored. */
export const restoreBackup = async (
  filename: string,
  source: 'backup' | 'safety' = 'backup',
  passphrase?: string
): Promise<RestoreReport> => {
  const response = await apiClient.post('/backup-settings/restore', {
    filename,
    source,
    confirm: true,
    passphrase: passphrase || null,
  });
  return response.data;
};

/** Switch encryption of new backups on/off; the passphrase is written to the key file on the server. */
export const updateBackupEncryption = async (body: {
  enabled: boolean;
  passphrase?: string;
  replace_key?: boolean;
}): Promise<BackupSettings> => {
  const response = await apiClient.put('/backup-settings/encryption', body);
  return response.data;
};

// Filesystem Browser
export const getHomeDirectory = async (): Promise<{ path: string }> => {
  const response = await apiClient.get('/filesystem/home');
  return response.data;
};

export const listDirectories = async (path?: string, nearest = false): Promise<DirectoryListResponse> => {
  const response = await apiClient.get('/filesystem/list', { params: path ? { path, ...(nearest ? { nearest: true } : {}) } : {} });
  return response.data;
};

export const createDirectory = async (path: string): Promise<{ success: boolean; message: string; path: string }> => {
  const response = await apiClient.post('/filesystem/create-directory', null, { params: { path } });
  return response.data;
};

export interface BackupFolderStatus { path: string; exists: boolean; readable: boolean; writable: boolean; error?: string | null; hint?: string | null }

/** Can the backend open the backup folder (macOS privacy blocks cloud folders for some launchers)? */
export const getBackupFolderStatus = async (): Promise<BackupFolderStatus> => (await apiClient.get('/backup-settings/folder-status')).data;
