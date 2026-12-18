// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { isPackagedInstall, stepsText, updateHeadline } from './updateCheck';

const base = { behind_count: 0, running_branch: 'main', running_commit: 'abc1234', remote_commit: 'def5678', message: null };

describe('updateHeadline', () => {
  it('says what was found for each status', () => {
    expect(updateHeadline({ ...base, status: 'disabled' }).tone).toBe('muted');
    expect(updateHeadline({ ...base, status: 'up_to_date' })).toEqual({ tone: 'ok', text: 'Up to date with main (abc1234).' });
    expect(updateHeadline({ ...base, status: 'behind', behind_count: 3 }).text).toBe('Update available: 3 new changes on main (running abc1234, latest def5678).');
    expect(updateHeadline({ ...base, status: 'behind', behind_count: 1 }).text).toContain('1 new change on');
    expect(updateHeadline({ ...base, status: 'not_on_main', running_branch: 'feat/x' }).text).toBe('Running branch feat/x, not main. Nothing to compare.');
    expect(updateHeadline({ ...base, status: 'cannot_check', message: 'Could not reach origin.' }).text).toBe('Could not reach origin.');
    expect(updateHeadline({ ...base, status: 'restart_needed', message: 'Restart.' }).tone).toBe('warn');
  });
});

describe('updateHeadline for a container', () => {
  it('names release versions and points to the command', () => {
    const docker = { ...base, install_method: 'docker', running_version: '2.3.0' };
    expect(updateHeadline({ ...docker, status: 'behind', behind_count: 1, latest_version: '2.4.0' }).text).toBe('Update available: Bublex 2.4.0 (you run 2.3.0). Update the container with the command shown above.');
    expect(updateHeadline({ ...docker, status: 'up_to_date' }).text).toBe('Up to date: Bublex 2.3.0 is the newest release.');
    expect(isPackagedInstall('docker')).toBe(true);
    expect(isPackagedInstall('homebrew')).toBe(true);
    expect(isPackagedInstall('git')).toBe(false);
    expect(isPackagedInstall(undefined)).toBe(false);
  });
});

describe('updateHeadline for Homebrew', () => {
  it('names release versions instead of commits on main', () => {
    const brew = { ...base, install_method: 'homebrew', running_version: '2.0.1' };
    expect(updateHeadline({ ...brew, status: 'behind', behind_count: 1, latest_version: '2.1.0' }).text).toBe('Update available: Bublex 2.1.0 (you run 2.0.1). Update with bublex upgrade.');
    expect(updateHeadline({ ...brew, status: 'up_to_date' }).text).toBe('Up to date: Bublex 2.0.1 is the newest release.');
    expect(updateHeadline({ ...brew, status: 'disabled' }).tone).toBe('muted');
  });
});

describe('stepsText', () => {
  it('uses the exact commands when the server sends them', () => {
    expect(stepsText(['x'], ['cd "/Users/me/Bublex"', 'git pull', './scripts/bublex.sh setup', './scripts/bublex.sh restart'])).toBe(
      'cd "/Users/me/Bublex"\ngit pull\n./scripts/bublex.sh setup\n./scripts/bublex.sh restart'
    );
  });
  it('falls back to the commands inside the steps and never copies prose', () => {
    expect(
      stepsText(['Open a terminal and go to the Bublex folder: cd /opt/bublex', 'git pull   (on the main branch)', './scripts/bublex.sh restart   (restarts everything)', 'Reload the page'])
    ).toBe('cd /opt/bublex\ngit pull\n./scripts/bublex.sh restart');
  });
});
