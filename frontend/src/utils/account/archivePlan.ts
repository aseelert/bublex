/**
 * Plain-words plan for archiving, emptying and deleting an account.
 * Pure helpers (no React) so the sentences and the typed-name check can be tested.
 */
import type { AccountImpact } from '../../services/api/archive.api';

export const plural = (n: number, one: string, many: string = `${one}s`): string => `${n} ${n === 1 ? one : many}`;

/** "a, b and c" */
export function joinList(items: string[]): string {
  if (items.length <= 1) return items[0] ?? '';
  return `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;
}

/**
 * The typed confirmation matches when it equals the account name. Surrounding spaces are ignored,
 * the case is not (a name is a deliberate, exact phrase).
 */
export function confirmNameMatches(typed: string, name: string): boolean {
  const wanted = name.trim();
  return wanted.length > 0 && typed.trim() === wanted;
}

/** DD.MM.YYYY from an ISO timestamp ('' when missing or invalid). */
export function formatArchiveDate(iso: string | null | undefined): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  return `${dd}.${mm}.${d.getFullYear()}`;
}

/** What the account holds, as one phrase: "12 notes, 5 activities and 2 opportunities". */
export function contentSummary(c: Pick<AccountImpact['counts'], 'notes' | 'activities' | 'opportunities'>): string {
  return joinList([
    plural(c.notes, 'note'),
    plural(c.activities, 'activity', 'activities'),
    plural(c.opportunities, 'opportunity', 'opportunities'),
  ]);
}

/** What stays when only the content is removed: team and customer contacts. */
export function keptSummary(c: Pick<AccountImpact['counts'], 'team' | 'customers'>): string {
  return joinList([plural(c.team, 'team member'), plural(c.customers, 'customer contact')]);
}

/** Bullet sentences for "Archive account". */
export function archiveSentences(impact: AccountImpact): string[] {
  const c = impact.counts;
  return [
    `Hides the account and everything in it from lists, Home, Today, search and the AI.`,
    `Your ${contentSummary(c)}, the files, ${keptSummary(c)} stay exactly as they are.`,
    `Restore brings everything back exactly as it was.`,
  ];
}

/** Bullet sentences for "Archive and remove its content". */
export function purgeSentences(impact: AccountImpact): string[] {
  const c = impact.counts;
  const out = [
    `Permanently deletes ${plural(c.notes, 'note')} (with ${plural(c.note_versions, 'version')}), ${plural(c.activities, 'activity', 'activities')}, ${plural(c.opportunities, 'opportunity', 'opportunities')} and ${plural(c.files, 'file')}.`,
    `The account stays archived with its ${keptSummary(c)}, so you can restore the account later without its content.`,
    `A backup copy of the database is made automatically first.`,
  ];
  const o = impact.other_accounts_links ?? {};
  if (o.notes_linked_to_other_accounts) {
    out.push(`${plural(o.notes_linked_to_other_accounts, 'note')} also mention other accounts; their links are removed.`);
  }
  if (o.opportunities_linking_elsewhere) {
    out.push(`${plural(o.opportunities_linking_elsewhere, 'opportunity', 'opportunities')} also point to other accounts.`);
  }
  return out;
}

/** Bullet sentences for "Delete account permanently". */
export function deleteSentences(impact: AccountImpact): string[] {
  const c = impact.counts;
  return [
    `Permanently deletes the account with ${contentSummary(c)}, ${plural(c.files, 'file')}, and removes ${keptSummary(c)} from it.`,
    `Nothing can be restored afterwards. Archive is the reversible choice.`,
  ];
}

/** Short warning lines worth showing next to the counts (sensitive notes, open activities, ...). */
export function impactWarnings(impact: AccountImpact): string[] {
  const c = impact.counts;
  const out: string[] = [];
  if (c.notes_sensitive > 0) out.push(`${plural(c.notes_sensitive, 'note')} ${c.notes_sensitive === 1 ? 'is' : 'are'} marked sensitive.`);
  if (c.activities_open > 0) out.push(`${plural(c.activities_open, 'activity', 'activities')} ${c.activities_open === 1 ? 'is' : 'are'} still open.`);
  if (c.recurring_activities > 0) out.push(`${plural(c.recurring_activities, 'recurring activity', 'recurring activities')} will stop.`);
  return out;
}

/** Label for the toast after archiving: 'Acme archived'. */
export const archivedMessage = (kindLabel: string, name: string): string => `${kindLabel} “${name}” archived.`;
