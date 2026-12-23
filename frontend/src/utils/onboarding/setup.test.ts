import { describe, expect, it } from 'vitest';
import type { DataFolderCheck, SetupStatus } from '../../services/api/setup.api';
import { existingText, isInside, setupChoice, setupReady, shownBackupFolder } from './setup';

const status = (over: Partial<SetupStatus['data']> = {}, follows = true): SetupStatus => ({
  needed: true, missing_folder: null,
  data: { folder: '/d', database: '/d/structured/notes.db', default_folder: '/d', source: 'default', fixed_by: null, ...over },
  backups: { enabled: true, folder: '/backups', time: '02:00', retention_days: 7, follows_data_folder: follows },
});
const check = (over: Partial<DataFolderCheck> = {}): DataFolderCheck => ({
  folder: '/x/Bublex', database: '/x/Bublex/structured/notes.db', existing: null, error: null, warning: null, free_bytes: 1, browse_from: '/x', ...over,
});
const form = { dataFolder: '/x', backupEnabled: true, backupFolder: null };

describe('first-start setup', () => {
  it('suggests backups next to the data until the user picks a folder', () => {
    expect(shownBackupFolder(form, status(), check())).toBe('/x/Bublex/backups');
    expect(shownBackupFolder({ ...form, backupFolder: '/v' }, status(), check())).toBe('/v');
    expect(shownBackupFolder(form, status({}, false), check())).toBe('/backups');
  });
  it('sends the folder that was shown and the backup folder only when picked', () => {
    expect(setupChoice(form, status(), check())).toEqual({ data_folder: '/x/Bublex', use_existing: false, backup_enabled: true });
    expect(setupChoice({ ...form, backupFolder: '/v' }, status(), check())).toMatchObject({ backup_folder: '/v' });
    expect(setupChoice({ ...form, backupFolder: '/v', backupEnabled: false }, status(), check())).not.toHaveProperty('backup_folder');
    expect(setupChoice(form, status({ fixed_by: 'container' }), null)).not.toHaveProperty('data_folder');
  });
  it('waits for a usable folder', () => {
    expect(setupReady(form, status(), null, null)).toBe(false);
    expect(setupReady(form, status(), check({ error: 'no' }), null)).toBe(false);
    expect(setupReady(form, status(), check(), null)).toBe(true);
    expect(setupReady({ ...form, backupFolder: '/v' }, status(), check(), null)).toBe(false);
    expect(setupReady({ ...form, backupFolder: '/v' }, status(), check(), { folder: '/v', error: null, browse_from: '/' })).toBe(true);
    expect(setupReady(form, status({ fixed_by: 'environment' }), null, null)).toBe(true);
  });
  it('names an existing database and compares folders by whole names', () => {
    expect(existingText({ path: '', notes: 1, accounts: 3, modified_at: '' })).toContain('1 note and 3 accounts');
    expect(isInside('/a/b', '/a')).toBe(true);
    expect(isInside('/ab', '/a')).toBe(false);
  });
});
