import type { UpdatePlan } from '../../services/api/admin.api';

type VersionParts = { version?: string | null; git_commit?: string | null; git_branch?: string | null };

/** "v1.0.0 - 5ec32aa" (plus the branch when it is not main). */
export function versionLabel(v: VersionParts): string {
  let text = `v${v.version ?? '?'}`;
  // A packaged (Homebrew, container) install reports the release as its "commit" ("v1.0.0"): do not say it twice.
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
  [/container/i, 'This Bublex runs in a container: update it with the command shown here, on the machine that runs the container.'],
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

export type UpdateMode = 'apply' | 'blocked' | 'homebrew' | 'docker' | 'manual';

export function updateMode(plan: Pick<UpdatePlan, 'install_method' | 'can_apply'>): UpdateMode {
  if (plan.install_method === 'homebrew') return 'homebrew';
  if (plan.install_method === 'docker') return 'docker';
  if (plan.install_method === 'unknown') return 'manual';
  return plan.can_apply ? 'apply' : 'blocked';
}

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
