/** Small pure helpers for the Email capture settings section. */
import type { EmailAttachmentInfo, EmailWatcherRunResult, EmailWatcherSummary } from '../../../types';

const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;

/** One sentence for a watcher run: "2 imported, 1 duplicate skipped, 1 failed". */
export function describeWatcherRun(run: EmailWatcherRunResult | EmailWatcherSummary): string {
  if ('ran' in run && !run.ran) return run.reason;
  const summary = run as EmailWatcherSummary;
  const parts: string[] = [];
  if (summary.imported) parts.push(`${summary.imported} imported`);
  if (summary.activities) parts.push(`${plural(summary.activities, 'activity', 'activities')} imported`);
  if (summary.duplicates) parts.push(`${plural(summary.duplicates, 'duplicate', 'duplicates')} skipped`);
  if (summary.failed) parts.push(`${summary.failed} failed`);
  if (summary.remaining) parts.push(`${summary.remaining} left for the next run`);
  return parts.length ? parts.join(', ') : 'No new e-mails in the folder.';
}

/** "proposal.pdf (12 KB)" or "setup.exe: file type '.exe' is not allowed". */
export function describeAttachment(attachment: EmailAttachmentInfo): string {
  if (!attachment.accepted) return `${attachment.filename}: ${attachment.reason ?? 'not stored'}`;
  const kb = attachment.size_bytes / 1024;
  return `${attachment.filename} (${kb >= 1024 ? `${(kb / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(kb))} KB`})`;
}

/** True when the picked file can be an e-mail (.eml); other text is handled by pasting. */
export const isEmlFile = (name: string) => name.trim().toLowerCase().endsWith('.eml');
