import type { AttachmentMoveState } from '../../services/api/attachment-storage.api';

/** Percent done (0-100) of a move; 0 when nothing is known yet. */
export function movePercent(m: Pick<AttachmentMoveState, 'total' | 'done' | 'failed'> | null | undefined): number {
  const total = m?.total ?? 0;
  if (!total) return 0;
  return Math.min(100, Math.round((((m?.done ?? 0) + (m?.failed ?? 0)) / total) * 100));
}

/** One line for the progress display. */
export function moveSummary(m: AttachmentMoveState): string {
  const total = m.total ?? 0;
  const done = m.done ?? 0;
  const failed = m.failed ?? 0;
  switch (m.state) {
    case 'backing_up': return 'Taking a database backup first...';
    case 'running': return `Moving ${done + failed} of ${total}${failed ? ` (${failed} failed)` : ''}`;
    case 'done': return total ? `Moved ${done} attachment${done === 1 ? '' : 's'}.` : 'Nothing to move.';
    case 'done_with_errors': return `Moved ${done}, ${failed} could not be moved (see below). Run it again to retry.`;
    case 'failed': return m.error || 'The move failed; nothing was lost.';
    default: return '';
  }
}
