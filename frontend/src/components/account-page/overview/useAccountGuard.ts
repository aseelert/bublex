import { useCallback, useEffect, useRef } from 'react';

/**
 * isCurrent(id) is true while the card is mounted and still shows account `id`. Async results check it
 * before touching state, so a slow answer for the previous account never lands on the next one.
 */
export function useAccountGuard(accountId: number): (id: number) => boolean {
  const shown = useRef<number | null>(accountId);
  useEffect(() => {
    shown.current = accountId;
    return () => { shown.current = null; };
  }, [accountId]);
  return useCallback((id: number) => shown.current === id, []);
}
