import type { StorageInfo, StorageItem, StorageState } from '../../services/api/admin.api';

/** 2.1 MB style sizes; null stays a dash. */
export function formatBytes(bytes: number | null | undefined): string {
  if (bytes == null) return '–';
  if (bytes < 1024) return `${bytes} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let value = bytes / 1024;
  let i = 0;
  while (value >= 1024 && i < units.length - 1) {
    value /= 1024;
    i += 1;
  }
  return `${value >= 10 ? Math.round(value) : value.toFixed(1)} ${units[i]}`;
}

/** /Users/name/... and /home/name/... are shown as ~/... (the full path stays in the tooltip and the copy button). */
export const shortPath = (path: string): string => path.replace(/^\/(Users|home)\/[^/]+(?=\/|$)/, '~');

const LABEL: Record<StorageState, string> = {
  ok: 'Readable and writable',
  read_only: 'Read only',
  missing: 'Not created yet',
  blocked: 'No access',
};

/** Words for one location's state; a missing folder that can be created is not a problem. */
export function stateText(item: Pick<StorageItem, 'status' | 'writable' | 'error'>): string {
  if (item.status === 'missing') return item.writable ? 'Not created yet (created on first use)' : 'Missing, and the folder above is not writable';
  if (item.status === 'blocked') return item.error ? `No access: ${item.error}` : LABEL.blocked;
  return LABEL[item.status];
}

/** Tone of a location's dot: missing-but-creatable is fine. */
export function stateTone(item: Pick<StorageItem, 'status' | 'writable'>): 'ok' | 'warn' | 'error' {
  if (item.status === 'ok') return 'ok';
  if (item.status === 'missing') return item.writable ? 'ok' : 'error';
  return item.status === 'blocked' ? 'error' : 'warn';
}

export function dataFolderSource(source: StorageInfo['data_folder']['source']): string {
  if (source === 'data_location_file') return 'chosen in Bublex or with the move script';
  if (source === 'environment') return 'set by BUBLEX_DATA_DIR';
  return 'default: the database folder of the code';
}

/** "ok" migrations read as the latest id; anything else names the state. */
export function migrationText(m: StorageInfo['database']['migrations']): string {
  if (m.state === 'ok' || m.state === 'applied') return `Up to date (${m.applied_latest ?? '?'})`;
  return `${m.state}: applied ${m.applied_latest ?? 'none'}, expected ${m.expected_latest ?? '?'}`;
}
