import type { UpdatePlan, UpdateRunState, UpdateStatus, UpdateStepState } from '../../services/api/admin.api';

type VersionParts = { version?: string | null; git_commit?: string | null; git_branch?: string | null };

/** "v1.0.0 - 5ec32aa" (plus the branch when it is not main). */
export function versionLabel(v: VersionParts): string {
  let text = `v${v.version ?? '?'}`;
  // A packaged (Homebrew) install reports the release as its "commit" ("v1.0.0"): do not say it twice.
  const commit = v.git_commit && v.git_commit !== `v${v.version}` ? v.git_commit.slice(0, 7) : '';
  if (commit) text += ` - ${commit}`;
  if (v.git_branch && v.git_branch !== 'main' && v.git_branch !== 'release') text += ` (${v.git_branch})`;
  return text;
}

export function versionTooltip(v: VersionParts, checkedAt?: string | null, status?: string | null): string {
  const lines = [`Version ${v.version ?? '?'}`, `Commit ${v.git_commit ?? '?'}`, `Branch ${v.git_branch ?? '?'}`];
  if (status === 'behind') lines.push('A newer version is available');
  if (status === 'restart_needed') lines.push('Updated on disk, restart needed');
  if (checkedAt) lines.push(`Last checked ${new Date(checkedAt).toLocaleString()}`);
  return lines.join('\n');
}

export const showUpdateDot = (status?: string | null): boolean => status === 'behind' || status === 'restart_needed';

const BLOCKER_TEXT: [RegExp, string][] = [
  [/up to date|nothing to pull/i, 'Already up to date: there is nothing to update.'],
  [/another update/i, 'An update is already running.'],
  [/homebrew/i, 'This is a Homebrew install: update it with the brew command shown here.'],
  [/not a git checkout|origin. remote/i, 'This copy is not a git checkout with an origin remote, so it cannot update itself.'],
  [/network switch/i, 'The setting BUBLEX_UPDATE_CHECK_NETWORK is off, so the update cannot fetch from the remote.'],
  [/dirty|uncommitted|not clean/i, 'There are uncommitted changes in the Bublex folder. Commit or discard them first.'],
  [/fast-?forward|diverge/i, 'The local copy has changes that are not on origin/main, so it cannot be updated safely.'],
  [/branch/i, 'The folder is not on the main branch.'],
  [/disk|space/i, 'There is not enough free disk space for the backup.'],
  [/writable|permission/i, 'The backup folder cannot be written to.'],
];

/** Plain-language blocker. Unknown messages from the server are shown as they are. */
export function blockerText(raw: string): string {
  const hit = BLOCKER_TEXT.find(([re]) => re.test(raw));
  return hit ? `${hit[1]} (${raw})` : raw;
}

export const blockersText = (plan: Pick<UpdatePlan, 'blockers'>): string[] => plan.blockers.map(blockerText);

export type UpdateMode = 'apply' | 'blocked' | 'homebrew' | 'manual';

export function updateMode(plan: Pick<UpdatePlan, 'install_method' | 'can_apply'>): UpdateMode {
  if (plan.install_method === 'homebrew') return 'homebrew';
  if (plan.install_method === 'unknown') return 'manual';
  return plan.can_apply ? 'apply' : 'blocked';
}

export const stepStateLabel = (s: UpdateStepState): string =>
  ({ pending: 'Waiting', running: 'Running', done: 'Done', failed: 'Failed' })[s] ?? s;

export const runStateLabel = (s: UpdateRunState): string =>
  ({ idle: 'Idle', running: 'Updating', restarting: 'Restarting the backend', done: 'Update finished', failed: 'Update failed' })[s] ?? s;

export const formatBytes = (n: number | null | undefined): string => {
  if (n == null) return '?';
  const u = ['B', 'KB', 'MB', 'GB', 'TB'];
  let i = 0;
  let x = n;
  while (x >= 1024 && i < u.length - 1) {
    x /= 1024;
    i++;
  }
  return `${x >= 10 || i === 0 ? Math.round(x) : x.toFixed(1)} ${u[i]}`;
};

export type PollAction = 'continue' | 'reload' | 'show_failure';

/**
 * What to do after one poll. A failed request (backend restarting) is never an error:
 * keep polling. Only a reported state ends the loop.
 */
export function nextPollAction(result: { ok: true; status: UpdateStatus } | { ok: false }, jobId?: string | null): PollAction {
  if (!result.ok) return 'continue';
  // a leftover "done" / "failed" of an earlier run must not end this one
  if (jobId && result.status.job_id && result.status.job_id !== jobId) return 'continue';
  if (result.status.state === 'done') return 'reload';
  if (result.status.state === 'failed') return 'show_failure';
  return 'continue';
}

/** True once a restarting backend answers again with a different commit than before. */
export function backendIsBack(before: string | null | undefined, now: string | null | undefined): boolean {
  return !!now && now !== before;
}

export const restoreHint = (dir: string | null | undefined): string =>
  `Your data was backed up first${dir ? ` to ${dir}` : ''}. To go back, restore it under Settings > Backup & Scheduler > Restore, or run backend/scripts/restore_database.py.`;

/** Stop waiting for a backend that never came back (10 minutes by default). */
export const pollTimedOut = (startedMs: number, nowMs: number, limitMs = 10 * 60 * 1000): boolean => nowMs - startedMs > limitMs;
