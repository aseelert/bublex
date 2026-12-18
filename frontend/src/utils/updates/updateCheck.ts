import type { UpdateCheck } from '../../services/api/admin.api';

export type UpdateTone = 'ok' | 'info' | 'warn' | 'muted';

/** Homebrew and container installs are updated from outside the app and compare releases, not commits. */
export const isPackagedInstall = (method?: string | null): boolean => method === 'homebrew' || method === 'docker';

/** One line for the Settings card (and tests): what the update check found. */
export function updateHeadline(
  u: Pick<UpdateCheck, 'status' | 'behind_count' | 'running_branch' | 'running_commit' | 'remote_commit' | 'message'> & Partial<Pick<UpdateCheck, 'install_method' | 'running_version' | 'latest_version'>>
): { tone: UpdateTone; text: string } {
  if (u.install_method === 'docker') {
    // a container is a fixed image: a newer release means a newer image
    if (u.status === 'behind') return { tone: 'info', text: `Update available: Bublex ${u.latest_version ?? '?'} (you run ${u.running_version ?? '?'}). Update the container with the command shown above.` };
    if (u.status === 'up_to_date') return { tone: 'ok', text: `Up to date: Bublex ${u.running_version ?? '?'} is the newest release.` };
  }
  if (u.install_method === 'homebrew') {
    // a Homebrew install compares release versions, not commits on main
    if (u.status === 'behind') return { tone: 'info', text: `Update available: Bublex ${u.latest_version ?? '?'} (you run ${u.running_version ?? '?'}). Update with bublex upgrade.` };
    if (u.status === 'up_to_date') return { tone: 'ok', text: `Up to date: Bublex ${u.running_version ?? '?'} is the newest release.` };
  }
  switch (u.status) {
    case 'disabled':
      return { tone: 'muted', text: 'The update check is off. It contacts the git remote, so you switch it on yourself under Features below.' };
    case 'unchecked':
      return { tone: 'muted', text: 'Not checked yet. Press Check now.' };
    case 'up_to_date':
      return { tone: 'ok', text: `Up to date with main (${u.running_commit ?? '?'}).` };
    case 'behind':
      return { tone: 'info', text: `Update available: ${u.behind_count} new ${u.behind_count === 1 ? 'change' : 'changes'} on main (running ${u.running_commit ?? '?'}, latest ${u.remote_commit ?? '?'}).` };
    case 'restart_needed':
      return { tone: 'warn', text: u.message ?? 'The folder is updated; restart the backend to apply it.' };
    case 'not_on_main':
      return { tone: 'muted', text: `Running branch ${u.running_branch ?? '?'}, not main. Nothing to compare.` };
    default:
      return { tone: 'muted', text: u.message ?? 'Cannot check right now (offline or no remote).' };
  }
}

/** Text for the Copy button: only real commands (cd, git, ./scripts), never "Reload the page". */
export const stepsText = (steps: string[], commands?: string[]): string =>
  (commands && commands.length
    ? commands
    : steps.map((s) => s.replace(/\s{3,}\(.*$/, '').replace(/^Open a terminal and go to the Bublex folder: /, '')).filter((s) => /^(cd |git |\.\/)/.test(s))
  ).join('\n');
