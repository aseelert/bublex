import { useCallback, useEffect, useState } from 'react';
import {
  createSavedView,
  deleteSavedView,
  getSavedViews,
  importSavedViews,
  updateSavedView,
  type SavedView,
  type SavedViewDraft,
  type SavedViewScope,
} from '../services/api/saved-views.api';
import { LEGACY_PRESET_KEYS, parseLegacyPresets } from '../utils/savedViews';
import { getErrorMessage } from '../utils/errorHandler';
import { appStorage } from '../utils/storage';

const IMPORTED_FLAG = 'savedViewsImported';

/** FastAPI sends its reason as `detail` (for example a name that is already taken). */
function messageOf(error: unknown): string {
  const detail = (error as { response?: { data?: { detail?: unknown } } })?.response?.data?.detail;
  return typeof detail === 'string' ? detail : getErrorMessage(error);
}

/**
 * One-time move of the old browser-only presets to the server. The old keys are removed only
 * after the server accepted them, and the import is idempotent, so a failed or repeated run
 * cannot lose or duplicate anything.
 */
let legacyImport: Promise<void> | null = null;

export function importLegacyPresetsOnce(): Promise<void> {
  // Shared so that two mounts at the same time (or React StrictMode in development) import once.
  legacyImport ??= (async () => {
    try {
      if (appStorage.getItem(IMPORTED_FLAG) === 'true') return;
      const drafts: SavedViewDraft[] = LEGACY_PRESET_KEYS.flatMap(({ key, scope }) =>
        parseLegacyPresets(appStorage.getItem(key), scope),
      );
      if (drafts.length > 0) await importSavedViews(drafts);
      LEGACY_PRESET_KEYS.forEach(({ key }) => appStorage.removeItem(key));
      appStorage.setItem(IMPORTED_FLAG, 'true');
    } catch (error) {
      // Keep the old presets and try again on the next page load.
      console.error('Saved views: import of old presets failed:', error);
    }
  })();
  return legacyImport;
}

/** Saved views of one scope, with create / rename / delete that keep the list in step. */
export function useSavedViews(scope: SavedViewScope) {
  const [views, setViews] = useState<SavedView[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const reload = useCallback(async () => {
    try {
      setViews(await getSavedViews(scope));
      setError(null);
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setLoading(false);
    }
  }, [scope]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      await importLegacyPresetsOnce();
      if (!cancelled) await reload();
    })();
    return () => {
      cancelled = true;
    };
  }, [reload]);

  const create = useCallback(
    async (name: string, filters: Record<string, unknown>) => {
      try {
        const created = await createSavedView({ scope, name, filters });
        setViews(prev => [...prev, created]);
        setError(null);
        return created;
      } catch (err) {
        setError(messageOf(err));
        return null;
      }
    },
    [scope],
  );

  const rename = useCallback(async (id: number, name: string) => {
    try {
      const updated = await updateSavedView(id, { name });
      setViews(prev => prev.map(view => (view.id === id ? updated : view)));
      setError(null);
      return true;
    } catch (err) {
      setError(messageOf(err));
      return false;
    }
  }, []);

  const remove = useCallback(async (id: number) => {
    try {
      await deleteSavedView(id);
      setViews(prev => prev.filter(view => view.id !== id));
      setError(null);
    } catch (err) {
      setError(messageOf(err));
    }
  }, []);

  return { views, loading, error, create, rename, remove, reload };
}
