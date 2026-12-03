// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { formatBytes, migrationText, shortPath, stateText, stateTone } from './storageInfo';

describe('storage info helpers', () => {
  it('formats sizes', () => {
    expect(formatBytes(null)).toBe('–');
    expect(formatBytes(512)).toBe('512 B');
    expect(formatBytes(2_171_056)).toBe('2.1 MB');
    expect(formatBytes(37 * 1024 * 1024)).toBe('37 MB');
  });
  it('shortens the home folder only at the start', () => {
    expect(shortPath('/Users/alex/GitHub/bublex/database/structured/notes.db')).toBe('~/GitHub/bublex/database/structured/notes.db');
    expect(shortPath('/home/priya')).toBe('~');
    expect(shortPath('/opt/data/Users/x')).toBe('/opt/data/Users/x');
  });
  it('treats a creatable missing folder as fine and a blocked one as an error', () => {
    expect(stateTone({ status: 'missing', writable: true })).toBe('ok');
    expect(stateText({ status: 'missing', writable: true, error: null })).toContain('created on first use');
    expect(stateTone({ status: 'blocked', writable: false })).toBe('error');
    expect(stateText({ status: 'blocked', writable: false, error: 'Operation not permitted' })).toBe('No access: Operation not permitted');
    expect(stateTone({ status: 'read_only', writable: false })).toBe('warn');
  });
  it('describes the migration state', () => {
    expect(migrationText({ state: 'ok', applied_latest: '0032_x', expected_latest: '0032_x' })).toBe('Up to date (0032_x)');
    expect(migrationText({ state: 'pending', applied_latest: '0031_y', expected_latest: '0032_x' })).toBe('pending: applied 0031_y, expected 0032_x');
  });
});
