// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { blockerText, formatBytes, showUpdateDot, updateMode, versionLabel } from './updateApply';

describe('versionLabel', () => {
  it('shows version and short commit, branch only off main', () => {
    expect(versionLabel({ version: '1.0.0', git_commit: '5ec32aa1234', git_branch: 'main' })).toBe('v1.0.0 - 5ec32aa');
    expect(versionLabel({ version: '1.0.0', git_commit: '5ec32aa', git_branch: 'feat/x' })).toBe('v1.0.0 - 5ec32aa (feat/x)');
    expect(versionLabel({ version: '1.0.0' })).toBe('v1.0.0');
  });
});

describe('showUpdateDot', () => {
  it('only for behind and restart_needed', () => {
    expect(showUpdateDot('behind')).toBe(true);
    expect(showUpdateDot('restart_needed')).toBe(true);
    expect(showUpdateDot('up_to_date')).toBe(false);
    expect(showUpdateDot(null)).toBe(false);
  });
});

describe('blockerText', () => {
  it('explains known blockers and passes unknown ones through', () => {
    expect(blockerText('working tree is dirty')).toContain('uncommitted changes');
    expect(blockerText('not a fast-forward')).toContain('not on origin/main');
    expect(blockerText('something odd')).toBe('something odd');
  });
});

describe('updateMode', () => {
  it('picks the right UI', () => {
    expect(updateMode({ install_method: 'git', can_apply: true })).toBe('apply');
    expect(updateMode({ install_method: 'git', can_apply: false })).toBe('blocked');
    expect(updateMode({ install_method: 'homebrew', can_apply: false })).toBe('homebrew');
    expect(updateMode({ install_method: 'docker', can_apply: false })).toBe('docker');
    expect(updateMode({ install_method: 'unknown', can_apply: false })).toBe('manual');
  });
});

describe('misc', () => {
  it('formatBytes', () => {
    expect(formatBytes(null)).toBe('?');
    expect(formatBytes(512)).toBe('512 B');
    expect(formatBytes(1536)).toBe('1.5 KB');
  });
});

describe('review fixes', () => {
  it('maps the real server blockers to the right words', () => {
    expect(blockerText('Already up to date: there is nothing to pull.')).toContain('nothing to update');
    expect(blockerText('Another update is already running.')).toContain('already running');
    expect(blockerText("The branch is 'feat/x', not 'main'. Switch to main first.")).toContain('not on the main branch');
    expect(blockerText('The working tree has uncommitted changes. Commit or discard them first.')).toContain('uncommitted');
    expect(blockerText('The network switch BUBLEX_UPDATE_CHECK_NETWORK is off, so the update cannot fetch. Remove it to update.')).toContain('cannot fetch');
  });

  it('does not say the version twice for a packaged install', () => {
    expect(versionLabel({ version: '1.0.0', git_commit: 'v1.0.0', git_branch: 'release' })).toBe('v1.0.0');
    expect(versionLabel({ version: '1.0.0', git_commit: '5ec32aa1234', git_branch: 'main' })).toBe('v1.0.0 - 5ec32aa');
    expect(versionLabel({ version: '1.0.0', git_commit: '5ec32aa', git_branch: 'feat/x' })).toBe('v1.0.0 - 5ec32aa (feat/x)');
  });
});
