/**
 * Every React Query key of the app, in one place. A key is a typed tuple, most general part first,
 * so `invalidateQueries({ queryKey: queryKeys.accounts.all })` reaches every variant below it.
 */
export const queryKeys = {
  accounts: {
    all: ['accounts'] as const,
    /** `params` is the argument object of getAccounts(); part of the key so variants do not mix. */
    list: (params: Record<string, unknown> = {}) => ['accounts', 'list', params] as const,
  },
  indexHealth: {
    all: ['index-health'] as const,
    detail: () => ['index-health', 'detail'] as const,
  },
} as const;
