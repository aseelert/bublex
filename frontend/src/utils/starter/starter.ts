import type { BackupFileInfo, StarterListing, StarterTemplate } from '../../types';

export const STARTER_DISMISSED_KEY = 'bublex.starter.dismissed';

/** Offer the starter databases only on an empty installation, once (or when asked with ?starter=1). */
export function shouldOfferStarter(listing: StarterListing | null, dismissed: boolean, requested = false): boolean {
  if (!listing || !listing.is_empty || !listing.restore_enabled) return false;
  return requested || !dismissed;
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** "3 accounts · 5 people · 4 customer contacts" for the card; leaves out zero and missing counts. */
export function describeCounts(template: Pick<StarterTemplate, 'counts'>): string {
  const c = template.counts;
  const parts: string[] = [];
  if (c.accounts) parts.push(plural(c.accounts, 'account', 'accounts'));
  if (c.persons) parts.push(plural(c.persons, 'person', 'people'));
  if (c.customers) parts.push(plural(c.customers, 'customer contact', 'customer contacts'));
  if (c.notes) parts.push(plural(c.notes, 'note', 'notes'));
  if (c.action_items) parts.push(plural(c.action_items, 'activity', 'activities'));
  return parts.join(' · ');
}

/** A protected template asks for a password before it loads. */
export const needsPassword = (template: Pick<StarterTemplate, 'encrypted'>): boolean => !!template.encrypted;

/** The password may not be empty or only spaces (the server checks it for real). */
export const passwordReady = (value: string): boolean => value.trim().length > 0;

/** Backups the first-start window may restore: database backups from the backup folder (no safety copies, no search index), newest first. */
export function restorableBackups(files: BackupFileInfo[]): BackupFileInfo[] {
  return files
    .filter((f) => (f.source ?? 'backup') === 'backup' && f.database_type === 'sqlite' && f.restorable !== false && f.integrity !== 'failed')
    .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
}

/** What the user has picked to restore: a listed backup or a file from disk. */
export type RestoreChoice = { kind: 'listed'; filename: string; encrypted: boolean } | { kind: 'upload'; file: File; encrypted: boolean };

/** A file name that looks like an encrypted Bublex backup (the server decides for real by reading the file header). */
export const looksEncrypted = (name: string): boolean => name.toLowerCase().endsWith('.enc');

/** The restore button is ready: something is chosen and, for an encrypted backup, a passphrase is typed. */
export const restoreReady = (choice: RestoreChoice | null, passphrase: string): boolean =>
  !!choice && (!choice.encrypted || passphrase.length > 0);

/** The API error text, else a plain fallback. Never contains what the user typed. */
export function restoreErrorText(error: unknown): string {
  const detail = (error as { response?: { data?: { detail?: unknown } } })?.response?.data?.detail;
  return typeof detail === 'string' ? detail : 'The database could not be restored. Nothing was changed.';
}
