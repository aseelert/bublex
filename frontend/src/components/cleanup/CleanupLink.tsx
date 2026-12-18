/**
 * "Clean-up · N" link to /cleanup, for the Today page. N is what is still waiting (ignored findings
 * are left out, as on the page). Shows a plain "Clean-up" while counting or when the request fails.
 */
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Sparkles } from 'lucide-react';
import { queryCleanup } from '../../services/api/cleanup.api';
import { cleanupLabel, IGNORED_STORAGE_KEY, parseIgnored } from '../../utils/cleanup/cleanup';
import { appStorage } from '../../utils/storage';

export default function CleanupLink({ className = 'today-tool' }: { className?: string }) {
  const [count, setCount] = useState<number | null>(null);
  useEffect(() => {
    let alive = true;
    let ignored = new Set<string>();
    try { ignored = parseIgnored(appStorage.getItem(IGNORED_STORAGE_KEY)); } catch { /* no storage */ }
    queryCleanup({ limit: 1, ignored: [...ignored] })
      .then((data) => { if (alive) setCount(data.totals.count); })
      .catch(() => { /* the link still works without a number */ });
    return () => { alive = false; };
  }, []);
  return (
    <Link to="/cleanup" className={className} title="Notes without people, incomplete contacts, overdue activities and more" data-testid="cleanup-link">
      <Sparkles className="w-4 h-4" /> {cleanupLabel(count)}
    </Link>
  );
}
