/**
 * Update progress (Update now): what the progress window shows, step by step, and when it is finished.
 *
 * The update restarts the backend and the frontend, so failed requests are an expected phase, not an error.
 * Everything here is pure (no timers, no requests) so it can be tested.
 */
import type { UpdateStatus, UpdateStepState } from '../../services/api/admin.api';
import { getString, setString } from '../storage';

export type PhaseKey = 'backup' | 'pull' | 'setup' | 'restart_backend' | 'restart_frontend' | 'verify';

export const UPDATE_PHASES: { key: PhaseKey; label: string; running: string }[] = [
  { key: 'backup', label: 'Back up', running: 'Backing up your data' },
  { key: 'pull', label: 'Pull the new version', running: 'Pulling the new version' },
  { key: 'setup', label: 'Install dependencies', running: 'Installing dependencies' },
  { key: 'restart_backend', label: 'Restart the backend', running: 'Restarting the backend' },
  { key: 'restart_frontend', label: 'Restart the frontend', running: 'Restarting the frontend' },
  { key: 'verify', label: 'Check the new version', running: 'Checking the new version' },
];

export interface ProgressRow {
  key: PhaseKey;
  label: string;
  state: UpdateStepState;
  detail: string;
  /** Seconds the step has been running (or took). */
  elapsedS: number | null;
  /** True when a running step is past its time limit (the server stops it soon). */
  slow: boolean;
}

type Step = UpdateStatus['steps'][number];

const stepFor = (steps: Step[], key: PhaseKey): Step | undefined => {
  const exact = steps.find((s) => s.name === key);
  if (exact) return exact;
  // A status written by an older version has one "restart" step for both services.
  if (key === 'restart_backend' || key === 'restart_frontend') return steps.find((s) => s.name === 'restart');
  return undefined;
};

const secondsSince = (iso: string | null | undefined, nowMs: number): number | null => {
  if (!iso) return null;
  const t = Date.parse(iso);
  return Number.isNaN(t) ? null : Math.max(0, Math.round((nowMs - t) / 1000));
};

/**
 * The rows of the progress window. "Install dependencies" only appears when it is needed: it is hidden once
 * the server skipped it (no dependency file changed).
 */
export function progressRows(status: Pick<UpdateStatus, 'steps'> | null, nowMs: number = Date.now()): ProgressRow[] {
  const steps = status?.steps ?? [];
  const rows: ProgressRow[] = [];
  for (const phase of UPDATE_PHASES) {
    const s = stepFor(steps, phase.key);
    if (phase.key === 'setup' && s && s.state === 'done' && /^skipped/i.test(s.detail ?? '')) continue;
    const state: UpdateStepState = s?.state ?? 'pending';
    const running = state === 'running';
    const elapsedS = running ? (secondsSince(s?.started_at, nowMs) ?? s?.elapsed_s ?? null) : (s?.elapsed_s ?? null);
    const limit = s?.timeout_s ?? null;
    let detail = s?.detail ?? '';
    if (running && s?.last_output) detail = s.last_output;
    if (phase.key === 'setup' && state === 'pending') detail = 'Only when a dependency file changed';
    rows.push({
      key: phase.key,
      label: running ? phase.running : phase.label,
      state,
      detail,
      elapsedS,
      slow: running && limit != null && elapsedS != null && elapsedS > limit,
    });
  }
  return rows;
}

/** "12 s", "1 min 05 s". */
export function formatElapsed(seconds: number | null | undefined): string {
  if (seconds == null || seconds < 0) return '';
  if (seconds < 60) return `${Math.round(seconds)} s`;
  const m = Math.floor(seconds / 60);
  const s = Math.round(seconds % 60);
  return `${m} min ${String(s).padStart(2, '0')} s`;
}

/** Where the update stands right now, in one line (the headline next to the bubbles). */
export function headline(status: Pick<UpdateStatus, 'state' | 'steps'> | null, reachable: boolean): string {
  if (!status) return 'Starting the update';
  if (status.state === 'done') return 'Bublex is updated';
  if (status.state === 'failed') return 'The update failed';
  const running = progressRows(status).find((r) => r.state === 'running');
  if (!reachable) {
    if (running?.key === 'restart_frontend') return 'Restarting the frontend: the page reconnects by itself';
    if (running?.key === 'setup') return 'Installing dependencies: the backend answers again after the restart';
    return 'Waiting for Bublex to come back (it restarts as part of the update)';
  }
  if (running) return UPDATE_PHASES.find((p) => p.key === running.key)!.running;
  if (status.state === 'restarting') return 'Restarting Bublex';
  return 'Updating';
}

export type PollOutcome =
  | { kind: 'continue' }
  | { kind: 'validate' }
  | { kind: 'failed' }
  | { kind: 'timeout'; reason: string };

/** Total time the window waits for one update (setup 15 min + restarts + check, with room to spare). */
export const UPDATE_LIMIT_MS = 30 * 60 * 1000;
/** After this long without any answer from the backend the window says what to check (and keeps waiting). */
export const UNREACHABLE_HINT_MS = 3 * 60 * 1000;

/**
 * What to do after one poll. A failed request means the backend restarts: keep polling. Only the reported
 * state, or the overall time limit, ends the loop.
 */
export function nextUpdatePoll(
  result: { ok: true; status: UpdateStatus } | { ok: false },
  ctx: { jobId?: string | null; startedMs: number; nowMs: number; limitMs?: number },
): PollOutcome {
  const limit = ctx.limitMs ?? UPDATE_LIMIT_MS;
  if (result.ok) {
    const s = result.status;
    const sameJob = !ctx.jobId || !s.job_id || s.job_id === ctx.jobId;
    if (sameJob && s.state === 'done') return { kind: 'validate' };
    if (sameJob && s.state === 'failed') return { kind: 'failed' };
  }
  if (ctx.nowMs - ctx.startedMs > limit) {
    return {
      kind: 'timeout',
      reason: result.ok
        ? 'The update did not finish within 30 minutes.'
        : 'Bublex did not answer again within 30 minutes after the update started.',
    };
  }
  return { kind: 'continue' };
}

export interface VersionInfo { git_commit?: string | null; version?: string | null }
export interface MigrationInfo { state?: string; migrations?: { id: string; state: string; error?: string | null }[] }

/** Short and long hashes of the same commit are equal. */
export function sameCommit(a: string | null | undefined, b: string | null | undefined): boolean {
  if (!a || !b) return false;
  const n = Math.min(a.length, b.length);
  return n >= 7 && a.slice(0, n) === b.slice(0, n);
}

/**
 * The app's own check after the restart: the backend runs the expected commit and no migration failed or is
 * still pending. Returns the problems in plain words (empty = all good).
 */
export function validateAfterUpdate(
  expectedCommit: string | null | undefined,
  version: VersionInfo | null,
  migrations: MigrationInfo | null,
): string[] {
  const problems: string[] = [];
  if (!version) problems.push('The backend did not report its version.');
  else if (expectedCommit && !sameCommit(version.git_commit, expectedCommit)) {
    problems.push(`The backend still runs ${version.git_commit ?? 'an unknown version'}, expected ${expectedCommit.slice(0, 7)}.`);
  }
  if (!migrations) problems.push('The migration status could not be read.');
  else {
    const failed = (migrations.migrations ?? []).filter((m) => m.state === 'failed').map((m) => m.id);
    if (failed.length) problems.push(`Migration ${failed.join(', ')} failed.`);
    else if (migrations.state && migrations.state !== 'ok') problems.push(`Migrations are "${migrations.state}", not all applied.`);
  }
  return problems;
}

/** What to do about a failure, by step. Always ends with the backup location. */
export function failureAdvice(failedStep: string | null | undefined, backupDir: string | null | undefined): string[] {
  const out: string[] = [];
  switch (failedStep) {
    case 'backup':
    case 'pull':
    case 'preflight':
      out.push('Nothing was changed. Fix the cause shown above and start the update again.');
      break;
    case 'setup':
      out.push('The new code is on disk but its dependencies are not complete. Run ./scripts/bublex.sh setup in a terminal, then ./scripts/bublex.sh restart (or Restart Bublex in the menu bar app).');
      break;
    case 'restart_backend':
    case 'restart_frontend':
    case 'restart':
      out.push('Restart Bublex: Restart Bublex in the menu bar app, or ./scripts/bublex.sh restart in a terminal. The log is in .run/logs.');
      break;
    case 'verify':
      out.push('Open Settings > Admin > Migrations to see what is wrong. Restarting Bublex once more often helps.');
      break;
    default:
      out.push('Check the app with ./scripts/bublex.sh status (or the menu bar app) and restart it if needed.');
  }
  out.push(backupDir
    ? `Your data was backed up first to ${backupDir}. To go back, restore it under Settings > Backup & Scheduler > Restore.`
    : 'No backup was written, so nothing was changed.');
  return out;
}

/** The step that failed: the server's `failed_step`, else the first failed row. */
export function failedStepOf(status: Pick<UpdateStatus, 'steps' | 'failed_step'> | null): string | null {
  if (!status) return null;
  return status.failed_step ?? status.steps.find((s) => s.state === 'failed')?.name ?? null;
}

// ------------------------------------------------------------------ a finished result is shown once

const SEEN_KEY = 'bublex.update.seen' as const;

/** A finished or failed update that this browser has not shown yet (shown once after the reload). */
export function shouldShowResult(status: Pick<UpdateStatus, 'state' | 'job_id' | 'updated_at'> | null, seen: string | null, nowMs: number): boolean {
  if (!status || !status.job_id || (status.state !== 'done' && status.state !== 'failed')) return false;
  if (seen === status.job_id) return false;
  const at = status.updated_at ? Date.parse(status.updated_at) : NaN;
  return !Number.isNaN(at) && nowMs - at < 60 * 60 * 1000; // only results of the last hour
}

export const readSeen = (): string | null => getString(SEEN_KEY);
export const markSeen = (jobId: string | null | undefined): void => { if (jobId) setString(SEEN_KEY, jobId); };

/** Event the Updates card sends when it started an update (the progress window picks it up). */
export const UPDATE_STARTED_EVENT = 'bublex:update-started';
/** Tells AppStatus to hide its "backend cannot be reached" pill while an update runs: there it is an expected phase. */
export const UPDATING_EVENT = 'bublex:updating';
