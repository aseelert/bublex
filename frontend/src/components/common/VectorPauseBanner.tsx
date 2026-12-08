import { useIndexHealthQuery } from '../../hooks/queries/useIndexHealthQuery';
import { vectorPauseNotice } from '../../utils/indexing/indexHealth';
import AiBubbles from './AiBubbles';

/**
 * Shown while the embedding model was changed and the vector index still holds the old model's
 * vectors: search and chat then use keywords only. Polls the (cheap) index health while visible.
 */
export default function VectorPauseBanner({ className = '' }: { className?: string }) {
  // loaded once; re-checked every 10 s only while the notice is showing. A failure shows no banner.
  const { data: health } = useIndexHealthQuery({
    timeoutMs: 8000,
    intervalFor: (h) => (h && vectorPauseNotice(h) ? 10_000 : false),
  });
  const notice = health ? vectorPauseNotice(health) : null;

  if (!notice) return null;
  return (
    <div role="status" className={`flex items-center gap-3 rounded-xl border border-warning/40 bg-warning/10 px-4 py-3 text-sm text-apple-gray-800 ${className}`}>
      <AiBubbles variant="dots" label="Reindexing" />
      <span>{notice}</span>
    </div>
  );
}
