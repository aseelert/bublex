import { useQuery } from '@tanstack/react-query';
import { getAccounts } from '../../services/api/accounts.api';
import { queryKeys } from '../../lib/query/queryKeys';
import type { Account } from '../../types';

type AccountsParams = NonNullable<Parameters<typeof getAccounts>[0]>;

/** Account list (all pages). Shared by every screen that needs the names; invalidated by account mutations. */
export function useAccountsQuery(params: AccountsParams = {}, enabled = true) {
  return useQuery<Account[]>({
    queryKey: queryKeys.accounts.list(params),
    queryFn: () => getAccounts(Object.keys(params).length ? params : undefined),
    enabled,
  });
}
