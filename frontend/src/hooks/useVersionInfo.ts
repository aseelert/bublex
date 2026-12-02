import { useEffect, useState } from 'react';
import { getUpdateCheck, getVersionInfo, type UpdateCheck, type VersionInfo } from '../services/api/admin.api';

const CHECK_MS = 10 * 60_000;

/** Running version (loaded once) and the cached update-check status (refreshed every 10 minutes, not in hidden tabs). */
export function useVersionInfo(): { version: VersionInfo | null; update: UpdateCheck | null } {
  const [version, setVersion] = useState<VersionInfo | null>(null);
  const [update, setUpdate] = useState<UpdateCheck | null>(null);

  useEffect(() => {
    getVersionInfo().then(setVersion).catch(() => undefined);
  }, []);

  useEffect(() => {
    const load = () => {
      if (document.hidden) return;
      getUpdateCheck().then(setUpdate).catch(() => undefined);
    };
    load();
    const id = setInterval(load, CHECK_MS);
    document.addEventListener('visibilitychange', load);
    return () => {
      clearInterval(id);
      document.removeEventListener('visibilitychange', load);
    };
  }, []);

  return { version, update };
}
