/**
 * Account Operations Hook
 * Business logic for account CRUD operations
 */
import { useCallback } from 'react';
import { getAccount, getAccounts, updateAccount } from '../../services/api';
import type { Account } from '../../types';

export const useAccountOperations = () => {
  const handleGetAccount = useCallback(async (accountId: number): Promise<Account> => {
    return await getAccount(accountId);
  }, []);

  const handleGetAccounts = useCallback(async (params?: any): Promise<Account[]> => {
    return await getAccounts(params);
  }, []);

  const handleUpdateAccount = useCallback(async (accountId: number, data: Partial<Account>): Promise<Account> => {
    return await updateAccount(accountId, data);
  }, []);

  return {
    getAccount: handleGetAccount,
    getAccounts: handleGetAccounts,
    updateAccount: handleUpdateAccount,
  };
};
