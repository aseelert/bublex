/**
 * Pure logic for the "AI is working" header indicator (BL-022): what to say and how often to poll.
 */
import type { AiActivity } from '../../services/api/index-health.api';

export interface AiActivitySummary {
  busy: boolean;
  /** Short text for the header chip. */
  label: string;
  /** Longer text for the tooltip / Settings line. */
  detail: string;
  /** Two short lines for the round dock button of the Bubble layout ('Indexing' / '12 notes'). */
  dock?: [string, string];
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

function describeOllama(activity: AiActivity): string | null {
  const running = activity.ollama.active;
  if (running.length === 0) return null;
  const longest = running[0];
  const labels = Array.from(new Set(running.map(r => r.label)));
  const seconds = Math.round(longest.seconds);
  return `Ollama is ${labels.join(' and ')}${running.length > 1 ? ` (${running.length} requests)` : ''}${seconds >= 5 ? `, ${seconds}s so far` : ''}`;
}

export function summarizeAiActivity(activity: AiActivity | null | undefined): AiActivitySummary {
  if (!activity || !activity.busy) {
    return { busy: false, label: '', detail: 'Ollama is idle. No notes are waiting to be indexed.' };
  }
  const parts: string[] = [];
  const ollama = describeOllama(activity);
  if (ollama) parts.push(ollama);

  const backlog = activity.index.backlog;
  if (backlog > 0) {
    const retrying = activity.index.retrying > 0 ? ` (${activity.index.retrying} waiting to retry)` : '';
    parts.push(`${plural(backlog, 'note')} waiting to be indexed${retrying}`);
  }
  const job = activity.reembed_job;
  if (job.status === 'running') {
    parts.push(job.total ? `re-embedding ${job.processed} of ${job.total} notes` : 'a full re-embed is running');
  }

  let label: string;
  if (job.status === 'running') label = 'Re-embedding';
  else if (activity.ollama.busy && backlog > 0) label = `AI working · ${plural(backlog, 'note')} queued`;
  else if (activity.ollama.busy) label = 'AI working';
  else label = `Indexing ${plural(backlog, 'note')}`;

  let dock: [string, string];
  if (job.status === 'running') dock = ['Re-embed', job.total ? `${job.processed}/${job.total}` : 'running'];
  else if (backlog > 0) dock = ['Indexing', plural(backlog, 'note')];
  else dock = ['AI', 'working'];

  return { busy: true, label, detail: parts.join('. ') + '.', dock };
}

export const POLL_BUSY_MS = 3_000;
export const POLL_IDLE_MS = 30_000;
export const POLL_MAX_BACKOFF_MS = 60_000;

/**
 * Delay before the next poll: quick while something runs, slow when idle, and backing off
 * (doubling, capped) while the backend does not answer so a stopped backend is not hammered.
 */
export function nextPollDelay(busy: boolean, consecutiveFailures: number): number {
  if (consecutiveFailures > 0) {
    return Math.min(POLL_MAX_BACKOFF_MS, POLL_IDLE_MS * 2 ** (consecutiveFailures - 1));
  }
  return busy ? POLL_BUSY_MS : POLL_IDLE_MS;
}
