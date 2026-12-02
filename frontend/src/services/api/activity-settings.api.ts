/**
 * Activity Settings API
 * Auto-archive of old completed activities
 */
import { apiClient } from './client';
import type { ActivitySettings, ActivitySettingsUpdate } from '../../types';

export const getActivitySettings = async (): Promise<ActivitySettings> => {
  const response = await apiClient.get('/activity-settings');
  return response.data;
};

export const updateActivitySettings = async (settings: ActivitySettingsUpdate): Promise<ActivitySettings> => {
  const response = await apiClient.put('/activity-settings', settings);
  return response.data;
};

/** Run the auto-archive job now, even when the automatic daily run is switched off. */
export const runAutoArchiveNow = async (): Promise<{ archived: number }> => {
  const response = await apiClient.post('/activity-settings/auto-archive/run');
  return response.data;
};

/** Unarchive every auto-archived activity and keep them from being auto-archived again. */
export const restoreAutoArchived = async (): Promise<{ restored: number }> => {
  const response = await apiClient.post('/activity-settings/auto-archive/restore');
  return response.data;
};
