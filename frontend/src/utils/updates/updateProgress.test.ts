// @vitest-environment node
import { describe, expect, it } from 'vitest';
import type { UpdateStatus } from '../../services/api/admin.api';
import {
  UPDATE_LIMIT_MS,
  failedStepOf,
  failureAdvice,
  formatElapsed,
  headline,
  nextUpdatePoll,
  progressRows,
  sameCommit,
  shouldShowResult,
  validateAfterUpdate,
} from './updateProgress';

const NOW = Date.parse('2026-12-11T10:00:00Z');

const status = (over: Partial<UpdateStatus> = {}): UpdateStatus => ({
  state: 'running', steps: [], backup: { directory: '/b/pre-update/x', files: [] }, before: null, after: null, error: null, job_id: 'j1', ...over,
});

const steps = (states: Record<string, Partial<UpdateStatus['steps'][number]>>): UpdateStatus['steps'] =>
  ['preflight', 'backup', 'pull', 'setup', 'restart_backend', 'restart_frontend', 'verify'].map((name) => ({
    name, state: 'pending', detail: '', ...(states[name] ?? {}),
  }));

describe('progressRows', () => {
  it('shows the six phases in order, without the preflight', () => {
    const rows = progressRows(status({ steps: steps({}) }), NOW);
    expect(rows.map((r) => r.key)).toEqual(['backup', 'pull', 'setup', 'restart_backend', 'restart_frontend', 'verify']);
    expect(rows.find((r) => r.key === 'setup')!.detail).toMatch(/only when/i);
  });

  it('hides "Install dependencies" when the server skipped it', () => {
    const rows = progressRows(status({ steps: steps({ setup: { state: 'done', detail: 'skipped: no dependency file changed' } }) }), NOW);
    expect(rows.map((r) => r.key)).not.toContain('setup');
  });

  it('keeps it when dependencies were installed', () => {
    const rows = progressRows(status({ steps: steps({ setup: { state: 'done', detail: 'dependencies installed: backend/requirements.txt' } }) }), NOW);
    expect(rows.map((r) => r.key)).toContain('setup');
  });

  it('uses the running label, the elapsed time and the heartbeat line', () => {
    const rows = progressRows(status({ steps: steps({
      setup: { state: 'running', detail: 'backend/requirements.txt', started_at: '2026-12-11T09:58:30Z', timeout_s: 900, last_output: 'Installing backend dependencies ...' },
    }) }), NOW);
    const setup = rows.find((r) => r.key === 'setup')!;
    expect(setup.label).toBe('Installing dependencies');
    expect(setup.elapsedS).toBe(90);
    expect(setup.detail).toBe('Installing backend dependencies ...');
    expect(setup.slow).toBe(false);
  });

  it('flags a step past its time limit', () => {
    const rows = progressRows(status({ steps: steps({ restart_backend: { state: 'running', started_at: '2026-12-11T09:50:00Z', timeout_s: 240 } }) }), NOW);
    expect(rows.find((r) => r.key === 'restart_backend')!.slow).toBe(true);
  });

  it('maps the single "restart" step of older versions to both restart rows', () => {
    const old = status({ state: 'restarting', steps: [{ name: 'restart', state: 'running', detail: 'restarting from a detached helper' }] });
    const rows = progressRows(old, NOW);
    expect(rows.find((r) => r.key === 'restart_backend')!.state).toBe('running');
    expect(rows.find((r) => r.key === 'restart_frontend')!.state).toBe('running');
  });

  it('works before the first answer', () => {
    expect(progressRows(null, NOW)).toHaveLength(6);
  });
});

describe('headline', () => {
  it('names the running step, and explains an unreachable backend as part of the update', () => {
    const s = status({ steps: steps({ pull: { state: 'running' } }) });
    expect(headline(s, true)).toBe('Pulling the new version');
    expect(headline(status({ state: 'restarting', steps: steps({ restart_backend: { state: 'running' } }) }), false)).toMatch(/come back/);
    expect(headline(status({ state: 'restarting', steps: steps({ restart_frontend: { state: 'running' } }) }), false)).toMatch(/frontend/);
    expect(headline(status({ steps: steps({ setup: { state: 'running' } }) }), false)).toMatch(/Installing dependencies/);
    expect(headline(status({ state: 'done' }), true)).toBe('Bublex is updated');
    expect(headline(status({ state: 'failed' }), true)).toBe('The update failed');
  });
});

describe('nextUpdatePoll', () => {
  const ctx = { jobId: 'j1', startedMs: NOW, nowMs: NOW + 1000 };

  it('keeps polling through failed requests (the restart) and while running', () => {
    expect(nextUpdatePoll({ ok: false }, ctx)).toEqual({ kind: 'continue' });
    expect(nextUpdatePoll({ ok: true, status: status() }, ctx)).toEqual({ kind: 'continue' });
    expect(nextUpdatePoll({ ok: true, status: status({ state: 'restarting' }) }, ctx)).toEqual({ kind: 'continue' });
  });

  it('validates when done and stops on failure', () => {
    expect(nextUpdatePoll({ ok: true, status: status({ state: 'done' }) }, ctx).kind).toBe('validate');
    expect(nextUpdatePoll({ ok: true, status: status({ state: 'failed' }) }, ctx).kind).toBe('failed');
  });

  it('ignores the result of an earlier run', () => {
    expect(nextUpdatePoll({ ok: true, status: status({ state: 'done', job_id: 'old' }) }, ctx).kind).toBe('continue');
    expect(nextUpdatePoll({ ok: true, status: status({ state: 'done', job_id: undefined }) }, ctx).kind).toBe('validate'); // older backends
  });

  it('does not give up after ten minutes any more (setup alone may take longer), only after the overall limit', () => {
    expect(nextUpdatePoll({ ok: false }, { ...ctx, nowMs: NOW + 11 * 60 * 1000 }).kind).toBe('continue');
    const out = nextUpdatePoll({ ok: false }, { ...ctx, nowMs: NOW + UPDATE_LIMIT_MS + 1 });
    expect(out.kind).toBe('timeout');
    expect(out.kind === 'timeout' && out.reason).toMatch(/did not answer/);
  });
});

describe('validateAfterUpdate', () => {
  const okMig = { state: 'ok', migrations: [{ id: '0001', state: 'applied' }] };

  it('accepts the expected commit with all migrations applied', () => {
    expect(validateAfterUpdate('abc1234', { git_commit: 'abc1234' }, okMig)).toEqual([]);
    expect(validateAfterUpdate('abc1234def', { git_commit: 'abc1234' }, okMig)).toEqual([]);
  });

  it('reports an old commit, a failed or pending migration, and missing answers', () => {
    expect(validateAfterUpdate('abc1234', { git_commit: '1111111' }, okMig)[0]).toMatch(/still runs 1111111, expected abc1234/);
    expect(validateAfterUpdate('abc1234', { git_commit: 'abc1234' }, { state: 'failed', migrations: [{ id: '0042', state: 'failed' }] })[0]).toMatch(/0042 failed/);
    expect(validateAfterUpdate(null, { git_commit: 'x' }, { state: 'pending', migrations: [] })[0]).toMatch(/pending/);
    expect(validateAfterUpdate('abc1234', null, null)).toHaveLength(2);
  });

  it('sameCommit needs at least 7 characters', () => {
    expect(sameCommit('abc', 'abc')).toBe(false);
    expect(sameCommit('abcdef1', 'abcdef1234')).toBe(true);
  });
});

describe('failure', () => {
  it('names the failed step and always the backup', () => {
    expect(failedStepOf(status({ failed_step: 'setup' }))).toBe('setup');
    expect(failedStepOf(status({ steps: steps({ restart_frontend: { state: 'failed' } }) }))).toBe('restart_frontend');
    expect(failureAdvice('setup', '/b/x').join(' ')).toMatch(/bublex.sh setup.*\/b\/x/);
    expect(failureAdvice('pull', '/b/x')[0]).toMatch(/Nothing was changed/);
    expect(failureAdvice('restart_backend', null).join(' ')).toMatch(/Restart Bublex.*No backup was written/);
  });
});

describe('shouldShowResult', () => {
  it('shows a recent finished result once', () => {
    const done = status({ state: 'done', updated_at: '2026-12-11T09:55:00Z' });
    expect(shouldShowResult(done, null, NOW)).toBe(true);
    expect(shouldShowResult(done, 'j1', NOW)).toBe(false);
    expect(shouldShowResult({ ...done, updated_at: '2026-12-10T09:00:00Z' }, null, NOW)).toBe(false);
    expect(shouldShowResult(status({ state: 'running' }), null, NOW)).toBe(false);
    expect(shouldShowResult({ ...done, job_id: null }, null, NOW)).toBe(false);
  });
});

describe('formatElapsed', () => {
  it('formats seconds and minutes', () => {
    expect(formatElapsed(5)).toBe('5 s');
    expect(formatElapsed(65)).toBe('1 min 05 s');
    expect(formatElapsed(null)).toBe('');
  });
});
