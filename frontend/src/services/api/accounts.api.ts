/**
 * Accounts API
 * CRUD operations for customer accounts and clusters
 */
import { apiClient } from './client';
import { fetchAllRows } from '../../utils/notes/notePaging';
import type { Account, Cluster, ClusterCreate, ClusterUpdate } from '../../types';
import { rememberAccountNames } from '../../utils/account/accountMask';
import { isHidePersonalOn, rememberPersonalAccounts } from '../../utils/account/personalAccounts';
import { queryClient } from '../../lib/query/queryClient';
import { queryKeys } from '../../lib/query/queryKeys';
import type { AccountHealth, HealthSettingsPatch } from '../../utils/account/accountHealth';

// Accounts
export const getAccounts = async (params?: {
  skip?: number;
  limit?: number;
  regional_zuordnung?: string;
  person_id?: number;
  /** Several people, comma separated (use personIdsParam): accounts of ANY of them; union with person_id. */
  person_ids?: string;
  /** Leave personal accounts out (default: follows "Hide personal accounts" in the Filters menu). */
  exclude_personal?: boolean;
}): Promise<Account[]> => {
  // "Hide personal accounts" removes them from every list
  if (params?.exclude_personal === undefined && isHidePersonalOn()) params = { ...params, exclude_personal: true };
  const excluded = !!params?.exclude_personal;
  // Without an explicit limit the API would stop at 100 accounts: read every page instead.
  if (params?.limit === undefined && params?.skip === undefined) {
    const all = await fetchAllRows<Account>(async (skip, limit) =>
      (await apiClient.get('/accounts', { params: { ...params, skip, limit } })).data
    );
    rememberAccountNames(all.map((a) => a.name)); // what "Mask account names" hides in free text
    if (!excluded) rememberPersonalAccounts(all);
    return all;
  }
  const response = await apiClient.get('/accounts', { params });
  if (Array.isArray(response.data)) rememberAccountNames(response.data.map((a: Account) => a.name));
  return response.data;
};

/** Why the list of accounts is empty: there is none, or they are hidden as personal or archived. */
export const getAccountsOutOfSight = async (): Promise<'none' | 'personal' | 'archived'> => {
  const any = async (params: object) => (await apiClient.get('/accounts', { params: { ...params, skip: 0, limit: 1 } })).data.length > 0;
  if (isHidePersonalOn() && await any({})) return 'personal';
  return await any({ archived_only: true }) ? 'archived' : 'none';
};

/** Health score, level and reasons of every account, keyed by account id (one request). */
export const getAccountsHealth = async (accountIds?: number[], includePrivate?: boolean): Promise<Record<string, AccountHealth>> => {
  const params = { ...(accountIds?.length ? { account_ids: accountIds.join(',') } : {}), ...(includePrivate ? { include_private: true } : {}) };
  const response = await apiClient.get('/accounts/health', Object.keys(params).length ? { params } : undefined);
  return response.data;
};

/** Set or clear the manual health settings of one account (null clears); returns its new health. */
export const updateAccountHealthSettings = async (id: number, patch: HealthSettingsPatch): Promise<AccountHealth> => {
  const response = await apiClient.put(`/accounts/${id}/health-settings`, patch);
  return response.data;
};

export const getAccount = async (id: number): Promise<Account> => {
  const response = await apiClient.get(`/accounts/${id}`);
  rememberAccountNames([response.data?.name]);
  return response.data;
};

export const createAccount = async (account: Partial<Account>): Promise<Account> => {
  const response = await apiClient.post('/accounts', account);
  void queryClient.invalidateQueries({ queryKey: queryKeys.accounts.all });
  return response.data;
};

export const updateAccount = async (id: number, account: Partial<Account>): Promise<Account> => {
  const response = await apiClient.put(`/accounts/${id}`, account);
  void queryClient.invalidateQueries({ queryKey: queryKeys.accounts.all });
  return response.data;
};

export const deleteAccount = async (id: number): Promise<void> => {
  await apiClient.delete(`/accounts/${id}`);
  void queryClient.invalidateQueries({ queryKey: queryKeys.accounts.all });
};

// Clusters
export const getClusters = async (): Promise<Cluster[]> => {
  const response = await apiClient.get('/clusters');
  return response.data;
};

export const getCluster = async (id: number): Promise<Cluster> => {
  const response = await apiClient.get(`/clusters/${id}`);
  return response.data;
};

export const createCluster = async (cluster: ClusterCreate): Promise<Cluster> => {
  const response = await apiClient.post('/clusters', cluster);
  return response.data;
};

export const updateCluster = async (id: number, cluster: ClusterUpdate): Promise<Cluster> => {
  const response = await apiClient.put(`/clusters/${id}`, cluster);
  return response.data;
};

export const deleteCluster = async (id: number): Promise<void> => {
  await apiClient.delete(`/clusters/${id}`);
};

export const getClusterAccounts = async (clusterId: number): Promise<Account[]> => {
  const response = await apiClient.get(`/clusters/${clusterId}/accounts`);
  return response.data;
};
