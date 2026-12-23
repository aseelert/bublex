/** Logic of the two share cards in Settings, Import / Export (no React). */
import type { ShareAction, ShareActionCounts, ShareImportOptions, ShareKind, ShareLinkTarget, ShareRecord } from '../../types';

export const SHARE_KINDS: ShareKind[] = ['groups', 'accounts', 'people', 'customers'];
export const KIND_TITLE: Record<ShareKind, string> = { groups: 'Groups', accounts: 'Accounts', people: 'People', customers: 'Customer contacts' };
const NOUN: Record<ShareKind, [string, string]> = {
  groups: ['group', 'groups'],
  accounts: ['account', 'accounts'],
  people: ['person', 'people'],
  customers: ['customer contact', 'customer contacts'],
};

export const NO_OPTIONS: ShareImportOptions = { decisions: {}, links: {}, fill_empty: true, content: true };

export function countText(kind: ShareKind, count: number): string {
  return `${count} ${NOUN[kind][count === 1 ? 0 : 1]}`;
}

/** "2 groups, 5 accounts and 1 person"; '' when there is nothing. */
export function countsText(counts: Record<ShareKind, number>): string {
  const parts = SHARE_KINDS.filter((kind) => counts[kind] > 0).map((kind) => countText(kind, counts[kind]));
  return parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}` : parts.join('');
}

/** What the export asks for per kind: "all" when every listed record is ticked, else the ids; kinds without a tick are left out. */
export function exportSelection(
  picked: Record<ShareKind, Set<number>>,
  listed: Record<ShareKind, Array<{ id: number }>>
): Partial<Record<ShareKind, 'all' | number[]>> {
  const out: Partial<Record<ShareKind, 'all' | number[]>> = {};
  for (const kind of SHARE_KINDS) {
    const ids = listed[kind].map((r) => r.id).filter((id) => picked[kind].has(id));
    if (ids.length) out[kind] = ids.length === listed[kind].length ? 'all' : ids;
  }
  return out;
}

/** Records that contain every word of the search in their name or detail. */
export function searchRecords<T extends { name: string; detail?: string | null }>(records: T[], query: string): T[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  return words.length ? records.filter((r) => words.every((w) => `${r.name} ${r.detail ?? ''}`.toLowerCase().includes(w))) : records;
}

/** Value of the action menu of a record: "use:12", "create" or "skip". */
export function actionValue(record: ShareRecord, options: ShareImportOptions): string {
  const chosen = options.decisions[record.ref];
  if (!chosen) return record.action === 'use' && record.target ? `use:${record.target.id}` : record.action;
  return chosen.action === 'use' ? `use:${chosen.id}` : chosen.action;
}

export function withDecision(options: ShareImportOptions, ref: string, value: string): ShareImportOptions {
  const [action, id] = value.split(':');
  const decision = id ? { action: action as ShareAction, id: Number(id) } : { action: action as ShareAction };
  return { ...options, decisions: { ...options.decisions, [ref]: decision } };
}

/** The links of a record as they are now: the user's choice, else those of the preview. */
export function linksOf(record: ShareRecord, options: ShareImportOptions): ShareLinkTarget[] {
  return options.links[record.ref] ?? record.links.map((l) => l.ref ?? (l.id as number));
}

/** Add or remove one link on several records at once. */
export function withLink(options: ShareImportOptions, records: ShareRecord[], target: ShareLinkTarget, on: boolean): ShareImportOptions {
  const links = { ...options.links };
  for (const record of records) {
    const others = linksOf(record, options).filter((l) => l !== target);
    links[record.ref] = on ? [...others, target] : others;
  }
  return { ...options, links };
}

/** "12 new, 3 already here, 1 skipped" for one kind or for all of them. */
export function actionText(summary: ShareActionCounts, kinds: ShareKind[] = SHARE_KINDS): string {
  const sum = (action: ShareAction) => kinds.reduce((n, kind) => n + summary[kind][action], 0);
  const skipped = sum('skip');
  return `${sum('create')} new, ${sum('use')} already here${skipped ? `, ${skipped} skipped` : ''}`;
}
