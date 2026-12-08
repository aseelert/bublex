/**
 * Starter databases API
 * A ready-made Example database for an empty installation.
 */
import { apiClient } from './client';
import type { StarterListing } from '../../types';

export const getStarters = async (): Promise<StarterListing> => {
  const response = await apiClient.get('/starter');
  return response.data;
};

/** Load a starter database into an empty installation (a restore with a safety copy). */
export const loadStarter = async (id: string, passphrase?: string): Promise<{ loaded: string; dates_shifted_days: number }> => {
  const response = await apiClient.post(`/starter/${id}/load`, { confirm: true, ...(passphrase ? { passphrase } : {}) }, { timeout: 300000 });
  return response.data;
};

export interface RestoreOutcome { report?: { success?: boolean } }

const restoreError = { timeout: 600000 };

/** First start: restore a backup found in the backup folder (empty installation only). The passphrase is sent in the body only. */
export const restoreListedBackup = async (filename: string, passphrase?: string): Promise<RestoreOutcome> => {
  const response = await apiClient.post('/starter/restore-backup', { filename, source: 'backup', confirm: true, ...(passphrase ? { passphrase } : {}) }, restoreError);
  return response.data;
};

/** First start: restore a backup file chosen on disk (empty installation only). */
export const restoreUploadedBackup = async (file: File, passphrase?: string): Promise<RestoreOutcome> => {
  const form = new FormData();
  form.append('file', file);
  form.append('confirm', 'true');
  if (passphrase) form.append('passphrase', passphrase);
  const response = await apiClient.post('/starter/restore-upload', form, { ...restoreError, headers: { 'Content-Type': 'multipart/form-data' } });
  return response.data;
};
