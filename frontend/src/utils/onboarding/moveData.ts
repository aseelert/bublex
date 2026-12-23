/** Moving the data or the backups to another folder: what the card says. */
import type { MovePlan, MoveState, MoveWhat } from '../../services/api/setup.api';
import { formatBytes } from '../updates/updateApply';

export const MOVE_CHOICES: { what: MoveWhat; label: string; hint: string }[] = [
  { what: 'everything', label: 'Everything', hint: 'Database, search index, attachments and backups.' },
  { what: 'data', label: 'Only the data', hint: 'Database, search index and attachments. The backups stay where they are.' },
  { what: 'backups', label: 'Only the backups', hint: 'The backup files. New backups go to the new folder too.' },
];

export function planText(plan: MovePlan): string {
  const files = `${plan.files} ${plan.files === 1 ? 'file' : 'files'}, ${formatBytes(plan.bytes)}`;
  return `New folder: ${plan.folder} · ${files}${plan.free_bytes != null ? ` · ${formatBytes(plan.free_bytes)} free` : ''}`;
}

export function confirmText(plan: MovePlan): string {
  const parts = [`Copy from ${plan.from_folder} to ${plan.folder} and use the new folder from then on.`];
  if (plan.existing) {
    parts.push(`The Bublex database that is already there (${plan.existing.notes} notes, ${plan.existing.accounts} accounts) is set aside in a folder "previous-data-…". It is not used and not deleted.`);
  }
  if (plan.what !== 'backups') parts.push('Bublex pauses for a moment at the end.');
  parts.push('The old files stay where they are.');
  return parts.join(' ');
}

export function stepText(move: MoveState): string {
  if (move.step === 'copy') return `Copying file ${Math.min((move.files_done ?? 0) + 1, move.files ?? 1)} of ${move.files ?? 1}`;
  if (move.step === 'check') return 'Checking the copy';
  return 'Copying the database';
}

const MAX_NAMES = 8;

export function doneText(move: MoveState): string {
  const names = move.old_copy ?? [];
  const old = move.what === 'backups' || names.length > MAX_NAMES
    ? 'You can delete the copied files there once you are happy.'
    : `Once you are happy you can delete these there, and nothing else: ${names.join(', ')}.`;
  return `Bublex now uses ${move.folder}. The old copy is still in ${move.old_folder}. ${old}`
    + (move.index_rebuilt ? ' The search index is being built again, so search by meaning is complete in a few minutes.' : '');
}
