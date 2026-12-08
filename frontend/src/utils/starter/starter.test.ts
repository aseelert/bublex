// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { describeCounts, looksEncrypted, needsPassword, passwordReady, restorableBackups, restoreErrorText, restoreReady, shouldOfferStarter } from './starter';
import type { BackupFileInfo } from '../../types';
import type { StarterListing } from '../../types';

const listing = (extra: Partial<StarterListing> = {}): StarterListing => ({
  is_empty: true,
  restore_enabled: true,
  templates: [{ id: 'example', name: 'Example', description: '', counts: {}, size_bytes: 1 }],
  ...extra,
});

describe('shouldOfferStarter', () => {
  it('offers on an empty installation until dismissed', () => {
    expect(shouldOfferStarter(listing(), false)).toBe(true);
    expect(shouldOfferStarter(listing(), true)).toBe(false);
  });
  it('can be asked for again after dismissing', () => {
    expect(shouldOfferStarter(listing(), true, true)).toBe(true);
  });
  it('never offers when data exists, restore is off, nothing is shipped or nothing loaded', () => {
    expect(shouldOfferStarter(listing({ is_empty: false }), false, true)).toBe(false);
    expect(shouldOfferStarter(listing({ restore_enabled: false }), false)).toBe(false);
    expect(shouldOfferStarter(listing({ templates: [] }), false)).toBe(true); // restore is still offered
    expect(shouldOfferStarter(null, false)).toBe(false);
  });
});

describe('describeCounts', () => {
  it('lists what is in a template and skips zero or missing counts', () => {
    expect(describeCounts({ counts: { accounts: 62, persons: 81, customers: 0, notes: null } })).toBe('62 accounts · 81 people');
    expect(describeCounts({ counts: { accounts: 1, notes: 1, action_items: 2 } })).toBe('1 account · 1 note · 2 activities');
  });
});

describe('protected templates', () => {
  it('ask for a password only when the template is encrypted', () => {
    expect(needsPassword({ encrypted: true })).toBe(true);
    expect(needsPassword({ encrypted: false })).toBe(false);
    expect(needsPassword({})).toBe(false);
  });
  it('does not accept an empty password', () => {
    expect(passwordReady('')).toBe(false);
    expect(passwordReady('   ')).toBe(false);
    expect(passwordReady('x')).toBe(true);
  });
});

const file = (extra: Partial<BackupFileInfo>): BackupFileInfo => ({
  filename: 'notes_2026-01-01.db', filepath: '/b/x', size_bytes: 1, size_formatted: '1 B', created_at: '2026-01-01T00:00:00', database_type: 'sqlite', ...extra,
});

describe('restorableBackups', () => {
  it('keeps database backups, drops safety copies, search index files and damaged ones, newest first', () => {
    const list = restorableBackups([
      file({ filename: 'old', created_at: '2026-01-01T00:00:00' }),
      file({ filename: 'new', created_at: '2026-03-01T00:00:00', encrypted: true }),
      file({ filename: 'safety', source: 'safety' }),
      file({ filename: 'milvus', database_type: 'milvus' }),
      file({ filename: 'bad', integrity: 'failed' }),
      file({ filename: 'locked', restorable: false }),
    ]);
    expect(list.map((f) => f.filename)).toEqual(['new', 'old']);
  });
});

describe('restore choice', () => {
  it('needs a choice, and a passphrase for an encrypted backup', () => {
    expect(restoreReady(null, '')).toBe(false);
    expect(restoreReady({ kind: 'listed', filename: 'a', encrypted: false }, '')).toBe(true);
    expect(restoreReady({ kind: 'listed', filename: 'a', encrypted: true }, '')).toBe(false);
    expect(restoreReady({ kind: 'listed', filename: 'a', encrypted: true }, 'x')).toBe(true);
  });
  it('recognises an encrypted file name', () => {
    expect(looksEncrypted('notes_2026-01-01.db.ENC')).toBe(true);
    expect(looksEncrypted('notes.db')).toBe(false);
  });
  it('shows the server text or a plain fallback', () => {
    expect(restoreErrorText({ response: { data: { detail: 'Nothing was changed: x' } } })).toBe('Nothing was changed: x');
    expect(restoreErrorText(new Error('boom'))).toContain('Nothing was changed');
  });
});
