import type { TaskCounts } from '../../services/api/task-sync.api';

const TEXT: [keyof TaskCounts, string][] = [
  ['new', 'new'], ['changed', 'changed'], ['ticked_off_there', 'ticked off in the task app'], ['opened_there', 'opened again in the task app'],
  ['done_here', 'completed in Bublex'], ['opened_here', 'opened again in Bublex'],
];

/** "2 new, 1 completed in Bublex." or "Everything is up to date." */
export function describeCounts(counts: TaskCounts): string {
  const parts = TEXT.filter(([key]) => counts[key] > 0).map(([key, text]) => `${counts[key]} ${text}`);
  return parts.length ? `${parts.join(', ')}.` : 'Everything is up to date.';
}
