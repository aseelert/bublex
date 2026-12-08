import { useEffect, useState } from 'react';
import { getIndexHealth } from '../../services/api/index-health.api';
import { vectorPauseNotice } from '../../utils/indexing/indexHealth';
import AiBubbles from './AiBubbles';

/**
 * Shown while the embedding model was changed and the vector index still holds the old model's
 * vectors: search and chat then use keywords only. Polls the (cheap) index health while visible.
 */
export default function VectorPauseBanner({ className = '' }: { className?: string }) {
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    let timer: number | undefined;
    const load = async () => {
      try {
        const health = await getIndexHealth(8000);
        if (cancelled) return;
        const text = vectorPauseNotice(health);
        setNotice(text);
        if (text) timer = window.setTimeout(load, 10000);
      } catch {
        /* health unavailable: no banner */
      }
    };
    void load();
    return () => {
      cancelled = true;
      if (timer) window.clearTimeout(timer);
    };
  }, []);

  if (!notice) return null;
  return (
    <div role="status" className={`flex items-center gap-3 rounded-xl border border-warning/40 bg-warning/10 px-4 py-3 text-sm text-apple-gray-800 ${className}`}>
      <AiBubbles variant="dots" label="Reindexing" />
      <span>{notice}</span>
    </div>
  );
}
