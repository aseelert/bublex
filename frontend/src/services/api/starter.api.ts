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
