import { describe, expect, it } from 'vitest';
import type { AiActivity, AiActivityTask } from '../../services/api/index-health.api';
import { formatSeconds, nextPollDelay, POLL_BUSY_MS, POLL_IDLE_MS, POLL_MAX_BACKOFF_MS, shortModel, summarizeAiActivity } from './aiActivity';

const idle: AiActivity = {
  busy: false,
  ollama: { busy: false, active: [], last_finished_at: null },
  index: { worker_running: true, queued: 0, retrying: 0, active_note_id: null, backlog: 0 },
  reembed_job: { status: 'idle', processed: 0, total: null },
};

const running = (tasks: AiActivityTask[], extra: Partial<AiActivity> = {}): AiActivity => ({
  ...idle, busy: true, ollama: { busy: tasks.length > 0, active: tasks, last_finished_at: null }, ...extra,
});

const goals: AiActivityTask = { kind: 'generate', label: 'writing', seconds: 12.4, feature: 'goal_match', feature_label: 'Goals', provider: 'Claude', model: 'claude-x', started_at: 1_700_000_000, title: 'Goals · Claude' };
const summary: AiActivityTask = { kind: 'generate', label: 'writing', seconds: 2, feature: 'summary', feature_label: 'Note summary', provider: 'Ollama', model: 'gemma4:latest' };
const embed: AiActivityTask = { kind: 'embed', label: 'indexing', seconds: 0.4, feature: 'search_index', feature_label: 'Search index', provider: 'Ollama', model: 'mxbai-embed-large:latest' };

describe('summarizeAiActivity', () => {
  it('is quiet when nothing runs', () => {
    expect(summarizeAiActivity(null).busy).toBe(false);
    const s = summarizeAiActivity(idle);
    expect(s.busy).toBe(false);
    expect(s.label).toBe('');
    expect(s.rows).toEqual([]);
  });

  it('names the feature, provider and model of one AI task', () => {
    const s = summarizeAiActivity(running([goals]));
    expect(s.dock).toEqual(['Goals', 'Claude']);
    expect(s.label).toBe('Goals · Claude · claude-x');
    expect(s.detail).toBe('Goals on Claude · claude-x, 12s so far.');
    expect(s.tone).toBe('write');
    expect(s.rows).toHaveLength(1);
    expect(s.rows[0]).toMatchObject({ title: 'Goals', where: 'Claude · claude-x', meta: '12 s', tone: 'write' });
    expect(s.rows[0].started).toMatch(/^\d\d:\d\d$/);
  });

  it('drops the :latest tag of a local model', () => {
    const s = summarizeAiActivity(running([summary]));
    expect(s.label).toBe('Note summary · Ollama · gemma4');
    expect(s.dock).toEqual(['Note summary', 'Ollama']);
  });

  it('still works with an older backend that sends no feature or provider', () => {
    const s = summarizeAiActivity(running([{ kind: 'generate', label: 'writing', seconds: 12.4 }]));
    expect(s.label).toBe('AI working');
    expect(s.dock).toEqual(['AI', 'working']);
    expect(s.detail).toBe('The AI is writing, 12s so far.');
  });

  it('shows embedding only as the search index with its model', () => {
    const s = summarizeAiActivity(running([embed], { index: { worker_running: true, queued: 11, retrying: 0, active_note_id: 3, backlog: 12 } }));
    expect(s.tone).toBe('index');
    expect(s.dock).toEqual(['Search index', '12 notes']);
    expect(s.label).toBe('Indexing 12 notes');
    expect(s.detail).toBe('12 notes waiting to be indexed with mxbai-embed-large.');
    expect(s.rows[0]).toMatchObject({ title: 'Search index', where: 'Ollama · mxbai-embed-large', meta: '12 notes waiting', tone: 'index' });
  });

  it('uses the last embedding model between two notes', () => {
    const s = summarizeAiActivity(running([], { index: { worker_running: true, queued: 2, retrying: 1, active_note_id: 4, backlog: 4, embedding_model: 'nomic-embed-text' } }));
    expect(s.detail).toBe('4 notes waiting to be indexed (1 waiting to retry) with nomic-embed-text.');
    expect(s.rows[0].where).toBe('Ollama · nomic-embed-text');
  });

  it('gives every row the id it is stopped with, only when it can be stopped', () => {
    const tasks = [{ id: 'call:7', title: 'Note summary · Ollama', kind: 'generate' }, { id: 'job:index_queue', title: 'Search index', kind: 'job' }];
    const s = summarizeAiActivity(running([{ ...summary, id: 7, stoppable: true, stop_id: 'call:7' }, embed], {
      index: { ...idle.index, queued: 3, backlog: 3 }, tasks,
    }));
    expect(s.rows.map(r => r.stopId)).toEqual(['call:7', 'job:index_queue']);
    // a full re-embed is stopped as its own job
    const reembed = summarizeAiActivity(running([embed], { reembed_job: { status: 'running', processed: 2, total: 9 }, tasks: [{ id: 'job:reindex', title: 'Re-embedding', kind: 'job' }] }));
    expect(reembed.rows.map(r => r.stopId)).toEqual(['job:reindex']);
    // an older backend names no tasks: the rows have no X
    expect(summarizeAiActivity(running([summary, embed])).rows.every(r => r.stopId === undefined)).toBe(true);
  });

  it('counts several tasks and mixes the colours', () => {
    const s = summarizeAiActivity(running([goals, embed], { index: { worker_running: true, queued: 0, retrying: 0, active_note_id: 1, backlog: 1 } }));
    expect(s.label).toBe('2 AI tasks');
    expect(s.dock).toEqual(['2 AI tasks', 'AI + index']);
    expect(s.tone).toBe('mixed');
    expect(s.rows.map(r => r.tone)).toEqual(['write', 'index']);
    expect(s.rows.map(r => r.title)).toEqual(['Goals', 'Search index']);
  });

  it('names the providers of several writing tasks', () => {
    const bubbler: AiActivityTask = { kind: 'generate', label: 'writing', seconds: 3, feature: 'bubbler', feature_label: 'Bubbler', provider: 'ChatGPT', model: 'gpt-x' };
    const s = summarizeAiActivity(running([goals, bubbler]));
    expect(s.dock).toEqual(['2 AI tasks', 'Claude + ChatGPT']);
    expect(s.tone).toBe('write');
  });

  it('a search query alone is named as search', () => {
    const s = summarizeAiActivity(running([{ ...embed, feature: 'search', feature_label: 'Search' }]));
    expect(s.dock).toEqual(['Search', 'Ollama']);
    expect(s.tone).toBe('index');
  });

  it('reports a full re-embed with progress', () => {
    const s = summarizeAiActivity({ ...idle, busy: true, reembed_job: { status: 'running', processed: 12, total: 40 } });
    expect(s.label).toBe('Re-embedding');
    expect(s.dock).toEqual(['Re-embed', '12/40']);
    expect(s.detail).toBe('re-embedding 12 of 40 notes.');
  });
});

describe('formatting', () => {
  it('shortens model names and durations', () => {
    expect(shortModel('library/gemma4:latest')).toBe('gemma4');
    expect(shortModel('gemma3:27b')).toBe('gemma3:27b');
    expect(shortModel(null)).toBe('');
    expect(formatSeconds(4.6)).toBe('5 s');
    expect(formatSeconds(125)).toBe('2 min');
    expect(formatSeconds(3720)).toBe('1 h 2 min');
  });
});

describe('nextPollDelay', () => {
  it('polls quickly when busy and slowly when idle', () => {
    expect(nextPollDelay(true, 0)).toBe(POLL_BUSY_MS);
    expect(nextPollDelay(false, 0)).toBe(POLL_IDLE_MS);
  });

  it('backs off while the backend does not answer, up to a cap', () => {
    expect(nextPollDelay(true, 1)).toBe(POLL_IDLE_MS);
    expect(nextPollDelay(true, 2)).toBe(POLL_IDLE_MS * 2);
    expect(nextPollDelay(true, 10)).toBe(POLL_MAX_BACKOFF_MS);
  });
});
