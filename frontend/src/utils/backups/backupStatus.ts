import type { BackupFileInfo, BackupTableCounts } from '../../types';

/** The word a person types to confirm replacing the database. */
export const RESTORE_CONFIRM_WORD = 'RESTORE';

export type StatusTone = 'good' | 'bad' | 'neutral';

export interface StatusBadge {
  label: string;
  tone: StatusTone;
  title?: string;
}

/** The server refuses more (docs/settings/backup.md). */
export const MAX_RETENTION_DAYS = 365;

/** The typed number of days, or null while it is not a whole number in the allowed range. A longer time that is
 * saved already (`saved`) stays allowed: lowering it would delete backups. */
export function parseRetention(typed: string, saved?: number): number | null {
  const days = /^\d+$/.test(typed.trim()) ? Number(typed) : 0;
  return days >= 1 && (days <= MAX_RETENTION_DAYS || days === saved) ? days : null;
}

export function isRestoreConfirmed(typed: string): boolean {
  return typed.trim().toUpperCase() === RESTORE_CONFIRM_WORD;
}

/** Only SQLite backups can be restored, and not ones that failed their integrity check. */
export function canRestore(backup: BackupFileInfo): boolean {
  if (backup.database_type !== 'sqlite') return false;
  if (backup.restorable === false) return false;
  return backup.integrity !== 'failed';
}

export function integrityBadge(backup: BackupFileInfo): StatusBadge {
  if (backup.database_type === 'milvus') {
    return { label: 'Rebuildable', tone: 'neutral', title: 'The vector store is rebuilt from your notes; it is not restored from here.' };
  }
  switch (backup.integrity) {
    case 'ok':
      return { label: 'Integrity OK', tone: 'good', title: backup.integrity_detail ?? undefined };
    case 'failed':
      return { label: 'Damaged', tone: 'bad', title: backup.integrity_detail ?? undefined };
    case 'encrypted':
      return { label: 'Encrypted', tone: 'neutral', title: 'Checked when you enter the passphrase (Verify or Restore).' };
    default:
      return { label: 'Not checked', tone: 'neutral' };
  }
}

/** Split the listing into real backups and the safety copies earlier restores saved (the undo list). */
export function splitBackups(backups: BackupFileInfo[]): { backups: BackupFileInfo[]; safety: BackupFileInfo[] } {
  return {
    backups: backups.filter((b) => b.source !== 'safety'),
    safety: backups.filter((b) => b.source === 'safety'),
  };
}

const COUNT_LABELS: Array<[string, string]> = [
  ['accounts', 'Accounts'],
  ['notes', 'Notes'],
  ['action_items', 'Activities'],
  ['persons', 'People'],
  ['customers', 'Customer contacts'],
  ['note_images', 'Attachments'],
];

/** "Notes 12 → 9" lines for every table that has a count in at least one of the two snapshots. */
export function describeCountChanges(before: BackupTableCounts, after: BackupTableCounts): string[] {
  const lines: string[] = [];
  for (const [key, label] of COUNT_LABELS) {
    const a = before[key];
    const b = after[key];
    if (a == null && b == null) continue;
    lines.push(a === b ? `${label}: ${b ?? 0} (unchanged)` : `${label}: ${a ?? 0} → ${b ?? 0}`);
  }
  return lines;
}

export function restoreWarning(backup: BackupFileInfo): string {
  if (backup.source === 'safety') {
    return 'This undoes an earlier restore: the database as it is now is saved first, then replaced by this safety copy.';
  }
  return 'Everything changed since this backup was made (notes, activities, accounts) will no longer be in the database. The current database is saved first, so you can undo this.';
}
