/**
 * User Preferences API
 * User settings management
 */
import { apiClient } from './client';
import { setAccountMask } from '../../utils/account/accountMask';
import { setHidePersonalAccounts } from '../../utils/account/personalAccounts';

export interface UserPreference {
  mask_account_names: boolean;
  only_accounts_with_notes: boolean;
  /** Personal accounts disappear from lists, sidebar, Home and Today. */
  hide_personal_accounts?: boolean;
  selected_chat_model: string | null;
}

export const getUserPreferences = async (): Promise<UserPreference> => {
  const response = await apiClient.get('/user-preferences');
  // Every page that reads the preference keeps the app-wide mask switch in step
  if (response.data && typeof response.data.mask_account_names === 'boolean') setAccountMask(response.data.mask_account_names);
  if (response.data && typeof response.data.hide_personal_accounts === 'boolean') setHidePersonalAccounts(response.data.hide_personal_accounts);
  return response.data;
};

export const updateUserPreferences = async (preferences: Partial<UserPreference>): Promise<UserPreference> => {
  // Every mask toggle (Filters menu, Search, Activities, ...) switches the whole app at once
  if (typeof preferences.mask_account_names === 'boolean') setAccountMask(preferences.mask_account_names);
  if (typeof preferences.hide_personal_accounts === 'boolean') setHidePersonalAccounts(preferences.hide_personal_accounts);
  const response = await apiClient.put('/user-preferences', preferences);
  return response.data;
};
