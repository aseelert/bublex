/**
 * Pure logic for the "AI is working" indicator (BL-022): what to say and how often to poll.
 *
 * The dock button says what runs: the AI feature and where it runs ("Goals" / "Claude"), the search index
 * ("Search index" / "12 notes") or a count when several things run at once ("2 AI tasks").
 */
import type { AiActivity, AiActivityTask } from '../../services/api/index-health.api';

/** Writing text (a feature or the Bubbler), indexing (embeddings, re-embed) or both at once. */
export type AiActivityTone = 'write' | 'index' | 'mixed';

/** One line of the details popover. */
export interface AiActivityRow {
  /** "Goals", "Search index", "Bubbler" */
  title: string;
  /** "Claude · claude-x", "Ollama · mxbai-embed-large" (empty when unknown) */
  where: string;
  /** "12 s", "2 min", "12 notes waiting" */
  meta: string;
  /** Start time as HH:MM, when known */
  started?: string;
  tone: 'write' | 'index';
  /** The id to stop this task with (`call:<n>` / `job:<name>`); absent when it cannot be stopped. */
  stopId?: string;
}

export interface AiActivitySummary {
  busy: boolean;
  /** Short text for the header chip. */
  label: string;
  /** Longer text for the tooltip / screen readers / Settings line. */
  detail: string;
  /** Two short lines for the round dock button of the Bubble layout ('Goals' / 'Claude'). */
  dock?: [string, string];
  tone?: AiActivityTone;
  /** What runs, one row each, for the popover. */
  rows: AiActivityRow[];
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

/** A model id as people read it: no ':latest' tag, no 'library/' prefix. */
export function shortModel(model: string | null | undefined): string {
  if (!model) return '';
  return model.replace(/^.*\//, '').replace(/:latest$/, '');
}

export function formatSeconds(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  if (s < 60) return `${s} s`;
  const m = Math.floor(s / 60);
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} min`;
}

function clock(epochSeconds: number | null | undefined): string | undefined {
  if (!epochSeconds) return undefined;
  const d = new Date(epochSeconds * 1000);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

/** The feature name of one request ("Goals"), or what it does when the backend did not say. */
function taskName(task: AiActivityTask): string {
  if (task.feature_label) return task.feature_label;
  if (task.kind === 'embed') return 'Search index';
  if (task.kind === 'pull') return 'Model download';
  return 'AI';
}

function where(provider: string | null | undefined, model: string | null | undefined): string {
  const m = shortModel(model);
  if (provider && m && m.toLowerCase() !== provider.toLowerCase()) return `${provider} · ${m}`;
  return provider || m || '';
}

function describeTasks(writing: AiActivityTask[]): string | null {
  if (writing.length === 0) return null;
  return writing
    .map(t => {
      const w = where(t.provider, t.model);
      const secs = Math.round(t.seconds);
      const name = t.feature_label || (t.kind === 'pull' ? 'Downloading a model' : 'The AI is writing');
      return `${name}${w ? ` on ${w}` : ''}${secs >= 5 ? `, ${secs}s so far` : ''}`;
    })
    .join('; ');
}

export function summarizeAiActivity(activity: AiActivity | null | undefined): AiActivitySummary {
  if (!activity || !activity.busy) {
    return { busy: false, label: '', detail: 'The AI is idle. No notes are waiting to be indexed.', rows: [] };
  }
  const active = activity.ollama.active;
  // Text work: features, the Bubbler, model downloads. Embeddings belong to the index line below.
  const writing = active.filter(t => t.kind !== 'embed');
  const embedding = active.filter(t => t.kind === 'embed');
  const backlog = activity.index.backlog;
  const job = activity.reembed_job;
  const reembed = job.status === 'running';
  const embedModel = embedding[0]?.model ?? activity.index.embedding_model ?? null;
  const embedProvider = embedding[0]?.provider ?? (embedModel ? 'Ollama' : null);
  // Search queries embed too ("Search"); they are short and only named when nothing else runs.
  const searching = embedding.filter(t => t.feature && t.feature !== 'search_index');
  const indexing = reembed || backlog > 0 || embedding.length > searching.length;

  const stoppableIds = new Set((activity.tasks ?? []).map(t => t.id));
  const canStop = (id: string | null | undefined) => (id && stoppableIds.has(id) ? id : undefined);
  const rows: AiActivityRow[] = writing.map(t => ({
    title: taskName(t),
    where: where(t.provider, t.model),
    meta: formatSeconds(t.seconds),
    started: clock(t.started_at),
    tone: 'write',
    stopId: canStop(t.stop_id),
  }));
  if (indexing) {
    rows.push({
      stopId: canStop(reembed ? 'job:reindex' : 'job:index_queue'),
      title: reembed ? 'Re-embedding' : 'Search index',
      where: where(embedProvider, embedModel),
      meta: reembed
        ? (job.total ? `${job.processed} of ${job.total} notes` : 'running')
        : backlog > 0 ? `${plural(backlog, 'note')} waiting` : 'indexing',
      started: clock(embedding[0]?.started_at),
      tone: 'index',
    });
  } else if (searching.length && writing.length === 0) {
    const s = searching[0];
    rows.push({ title: taskName(s), where: where(s.provider, s.model), meta: formatSeconds(s.seconds), started: clock(s.started_at), tone: 'index' });
  }

  // The detail line (tooltip, screen readers, Settings).
  const parts: string[] = [];
  const tasks = describeTasks(writing);
  if (tasks) parts.push(tasks);
  if (backlog > 0) {
    const retrying = activity.index.retrying > 0 ? ` (${activity.index.retrying} waiting to retry)` : '';
    parts.push(`${plural(backlog, 'note')} waiting to be indexed${retrying}${embedModel ? ` with ${shortModel(embedModel)}` : ''}`);
  } else if (indexing && !reembed) {
    parts.push(`${parts.length ? 'indexing' : 'Indexing'} a note${embedModel ? ` with ${shortModel(embedModel)}` : ''}`);
  }
  if (reembed) parts.push(job.total ? `re-embedding ${job.processed} of ${job.total} notes` : 'a full re-embed is running');
  if (parts.length === 0 && searching.length) parts.push(`${taskName(searching[0])} on ${where(searching[0].provider, searching[0].model) || 'the local model'}`);
  if (parts.length === 0) parts.push('The AI is working');
  const detail = parts.join('. ') + '.';

  const taskCount = writing.length + (indexing ? 1 : 0);
  const tone: AiActivityTone = writing.length && indexing ? 'mixed' : writing.length ? 'write' : 'index';

  let label: string;
  let dock: [string, string];
  if (taskCount > 1) {
    label = `${taskCount} AI tasks`;
    const providers = Array.from(new Set(writing.map(t => t.provider).filter(Boolean)));
    dock = [`${taskCount} AI tasks`, indexing ? 'AI + index' : providers.length ? providers.join(' + ') : 'writing'];
  } else if (writing.length === 1) {
    const t = writing[0];
    const name = taskName(t);
    label = t.provider ? `${name} · ${where(t.provider, t.model)}` : name === 'AI' ? 'AI working' : name;
    dock = [name, t.provider || 'working'];
  } else if (reembed) {
    label = 'Re-embedding';
    dock = ['Re-embed', job.total ? `${job.processed}/${job.total}` : 'running'];
  } else if (indexing) {
    label = backlog > 0 ? `Indexing ${plural(backlog, 'note')}` : 'Indexing';
    dock = ['Search index', backlog > 0 ? plural(backlog, 'note') : shortModel(embedModel) || 'indexing'];
  } else if (searching.length) {
    label = taskName(searching[0]);
    dock = [taskName(searching[0]), searching[0].provider || 'working'];
  } else {
    label = 'AI working';
    dock = ['AI', 'working'];
  }

  return { busy: true, label, detail, dock, tone, rows };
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
