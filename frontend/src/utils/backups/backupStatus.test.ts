// @vitest-environment node
import { describe, expect, it } from 'vitest';
import {
  canRestore,
  describeCountChanges,
  integrityBadge,
  isRestoreConfirmed,
  restoreWarning,
  splitBackups, parseRetention,
} from './backupStatus';
import type { BackupFileInfo } from '../../types';

const backup = (over: Partial<BackupFileInfo> = {}): BackupFileInfo => ({
  filename: 'notes_2026-10-06.db',
  filepath: '/b/notes_2026-10-06.db',
  size_bytes: 10,
  size_formatted: '10 B',
  created_at: '2026-10-06T02:00:00',
  database_type: 'sqlite',
  integrity: 'ok',
  source: 'backup',
  restorable: true,
  ...over,
});

describe('isRestoreConfirmed', () => {
  it('needs the word RESTORE, ignoring case and surrounding spaces', () => {
    expect(isRestoreConfirmed('RESTORE')).toBe(true);
    expect(isRestoreConfirmed('  restore ')).toBe(true);
    expect(isRestoreConfirmed('')).toBe(false);
    expect(isRestoreConfirmed('restor')).toBe(false);
    expect(isRestoreConfirmed('yes')).toBe(false);
  });
});

describe('canRestore', () => {
  it('allows verified, unchecked and encrypted SQLite backups', () => {
    expect(canRestore(backup())).toBe(true);
    expect(canRestore(backup({ integrity: 'unchecked' }))).toBe(true);
    expect(canRestore(backup({ integrity: 'encrypted', encrypted: true }))).toBe(true);
    expect(canRestore(backup({ source: 'safety' }))).toBe(true);
  });

  it('refuses damaged backups and the vector store', () => {
    expect(canRestore(backup({ integrity: 'failed', restorable: false }))).toBe(false);
    expect(canRestore(backup({ integrity: 'failed' }))).toBe(false);
    expect(canRestore(backup({ database_type: 'milvus', integrity: 'unchecked' }))).toBe(false);
  });
});

describe('integrityBadge', () => {
  it('labels every state, with a clear tone', () => {
    expect(integrityBadge(backup())).toMatchObject({ label: 'Integrity OK', tone: 'good' });
    expect(integrityBadge(backup({ integrity: 'failed', integrity_detail: 'bad page' }))).toMatchObject({ label: 'Damaged', tone: 'bad', title: 'bad page' });
    expect(integrityBadge(backup({ integrity: 'encrypted' }))).toMatchObject({ label: 'Encrypted', tone: 'neutral' });
    expect(integrityBadge(backup({ integrity: 'unchecked' }))).toMatchObject({ label: 'Not checked' });
    expect(integrityBadge(backup({ database_type: 'milvus' })).label).toBe('Rebuildable');
  });
});

describe('splitBackups', () => {
  it('separates safety copies from backups and treats a missing source as a backup', () => {
    const rows = [backup(), backup({ filename: 's.db', source: 'safety' }), backup({ filename: 'old.db', source: undefined })];
    const { backups, safety } = splitBackups(rows);
    expect(backups.map((b) => b.filename)).toEqual(['notes_2026-10-06.db', 'old.db']);
    expect(safety.map((b) => b.filename)).toEqual(['s.db']);
  });
});

describe('describeCountChanges', () => {
  it('shows what changes and skips tables nobody has', () => {
    const lines = describeCountChanges({ accounts: 3, notes: 12, customers: null }, { accounts: 3, notes: 9, customers: null });
    expect(lines).toEqual(['Accounts: 3 (unchanged)', 'Notes: 12 → 9']);
  });
});

describe('restoreWarning', () => {
  it('explains an undo differently from a normal restore', () => {
    expect(restoreWarning(backup({ source: 'safety' }))).toMatch(/undoes an earlier restore/);
    expect(restoreWarning(backup())).toMatch(/no longer be in the database/);
  });
});

describe('parseRetention', () => {
  it('accepts whole numbers from 1 to 365 and nothing else', () => {
    expect(['1', '30', ' 365 '].map((t) => parseRetention(t))).toEqual([1, 30, 365]);
    expect(['', '0', '366', '9999', '1.5', '-3', 'ten'].map((t) => parseRetention(t))).toEqual(Array(7).fill(null));
  });

  it('keeps a longer time that is saved already', () => {
    expect([parseRetention('730', 730), parseRetention('731', 730)]).toEqual([730, null]);
  });
});
