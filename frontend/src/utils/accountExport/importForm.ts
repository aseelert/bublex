/**
 * Import form state: options for the API, validation and plain-language summaries of the preview
 * and the result. Pure logic, no React.
 */
import type {
  AccountImportOptions,
  AccountImportPreview,
  AccountImportResult,
  BundleInfo,
  CustomersPolicy,
  ExportSection,
  ImportMode,
  MatchAction,
  PeoplePolicy,
  SectionCounts,
} from '../../types';
import { ALL_SECTIONS, normalizeSections, sectionLabel } from './sections';

export interface ImportFormState {
  mode: ImportMode;
  /** Account to merge into or replace. Ignored for mode "new". */
  targetAccountId: number | null;
  sections: ExportSection[];
  people: PeoplePolicy;
  customers: CustomersPolicy;
  allowReimport: boolean;
  /** Replace archives existing data: the user has to confirm it. */
  confirmReplace: boolean;
}

export function initialImportForm(targetAccountId: number | null = null): ImportFormState {
  return {
    mode: 'merge',
    targetAccountId,
    sections: [...ALL_SECTIONS],
    people: 'match_or_create',
    customers: 'match_or_create',
    allowReimport: false,
    confirmReplace: false,
  };
}

export const MODE_INFO: ReadonlyArray<{ mode: ImportMode; label: string; summary: string }> = [
  {
    mode: 'merge',
    label: 'Merge',
    summary: 'Adds what is missing to an account. Nothing is changed or removed. Safe to run again: a second import of the same file adds nothing new.',
  },
  {
    mode: 'new',
    label: 'New account',
    summary: 'Always creates a fresh copy as a new account, named like the original with "(imported date)" added.',
  },
  {
    mode: 'replace',
    label: 'Replace',
    summary: 'Archives the current notes, activities and opportunities of the account, then imports the file. Nothing is deleted, but the account looks different afterwards.',
  },
];

export const REPLACE_WARNING =
  'Replace moves all current notes, activities and opportunities of this account to the archive and then imports the file. ' +
  'They are not deleted and can be restored from the archive, but the account will show only the imported content until you do.';

/** The part of the form that changes what the server reports in the preview. */
export function buildImportOptions(state: ImportFormState): AccountImportOptions {
  return {
    mode: state.mode,
    sections: normalizeSections(state.sections),
    target_account_id: state.mode === 'new' ? null : state.targetAccountId,
    people: state.people,
    customers: state.customers,
    allow_reimport: state.allowReimport,
  };
}

/** Sections the file actually holds, in display order. An empty list in the file means nothing to pick. */
export function sectionsInBundle(preview: AccountImportPreview): ExportSection[] {
  const fromBundle = (preview.bundle.sections ?? []).map(String);
  const fromCounts = Object.entries(preview.sections ?? {})
    .filter(([, counts]) => (counts?.total ?? 0) > 0)
    .map(([key]) => key);
  return normalizeSections([...fromBundle, ...fromCounts]);
}

/** After choosing a file everything that is in it is ticked. */
export function defaultImportSections(preview: AccountImportPreview): ExportSection[] {
  return sectionsInBundle(preview);
}

export interface PreviewRow {
  section: ExportSection;
  label: string;
  total: number;
  isNew: number;
  existing: number;
  redacted: number;
}

export function previewRows(preview: AccountImportPreview): PreviewRow[] {
  return sectionsInBundle(preview).map((section) => {
    const counts: SectionCounts = preview.sections?.[section] ?? { total: 0, new: 0, existing: 0, redacted: 0 };
    return { section, label: sectionLabel(section), total: counts.total, isNew: counts.new, existing: counts.existing, redacted: counts.redacted };
  });
}

export function totalRedacted(preview: AccountImportPreview): number {
  return Object.values(preview.sections ?? {}).reduce((sum, c) => sum + (c?.redacted ?? 0), 0);
}

/** Sensitive notes in the file that were left out when it was exported. */
export function redactedNotice(preview: AccountImportPreview): string | null {
  const redacted = preview.sections?.notes?.redacted ?? totalRedacted(preview);
  if (!redacted) return null;
  return `${redacted} sensitive ${redacted === 1 ? 'note' : 'notes'} not included`;
}

export function plural(n: number, one: string, many = `${one}s`): string {
  return `${n} ${n === 1 ? one : many}`;
}

/** Headline over the preview table, only for the sections that are ticked. */
export function summarizePreview(preview: AccountImportPreview, selected: readonly string[]): string {
  const chosen = new Set(selected);
  const rows = previewRows(preview).filter((r) => chosen.has(r.section));
  const isNew = rows.reduce((sum, r) => sum + r.isNew, 0);
  const existing = rows.reduce((sum, r) => sum + r.existing, 0);
  if (!rows.length) return 'Nothing selected.';
  if (isNew === 0 && existing === 0) return 'The selected sections are empty in this file.';
  if (isNew === 0) return `Everything in the selection is already there (${existing} items). Nothing new would be added.`;
  const parts = [`${plural(isNew, 'item')} would be added`];
  if (existing > 0) parts.push(`${existing} already there`);
  return parts.join(', ') + '.';
}

export interface MatchSummary {
  matched: number;
  create: number;
  skip: number;
}

export function summarizeMatches(rows: ReadonlyArray<{ action: MatchAction }>): MatchSummary {
  return {
    matched: rows.filter((r) => r.action === 'match').length,
    create: rows.filter((r) => r.action === 'create').length,
    skip: rows.filter((r) => r.action === 'skip').length,
  };
}

export function describeMatchSummary(summary: MatchSummary): string {
  const parts: string[] = [];
  if (summary.matched) parts.push(`${summary.matched} matched`);
  if (summary.create) parts.push(`${summary.create} will be created`);
  if (summary.skip) parts.push(`${summary.skip} skipped`);
  return parts.length ? parts.join(', ') : 'none';
}

export function matchActionLabel(action: MatchAction, matchName?: string | null): string {
  if (action === 'match') return matchName ? `Matched: ${matchName}` : 'Matched';
  if (action === 'create') return 'Will be created';
  return 'Skipped';
}

export function formatBundleDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
}

/** "This file was already imported on 12 Oct 2026 (merge)." or null. */
export function alreadyImportedNotice(bundle: BundleInfo): string | null {
  const earlier = bundle.already_imported ?? [];
  if (!earlier.length) return null;
  const latest = [...earlier].sort((a, b) => (a.imported_at < b.imported_at ? 1 : -1))[0];
  const when = `on ${formatBundleDate(latest.imported_at)}`;
  const mode = latest.mode ? ` (${String(latest.mode)})` : '';
  const more = earlier.length > 1 ? ` It was imported ${earlier.length} times in total.` : '';
  return `This file was already imported ${when}${mode}.${more}`;
}

export interface ImportValidation {
  canImport: boolean;
  reasons: string[];
}

/** Why the Import button is disabled. `preview` null means no file has been checked yet. */
export function validateImport(state: ImportFormState, preview: AccountImportPreview | null): ImportValidation {
  const reasons: string[] = [];
  if (!preview) {
    reasons.push('Choose a file and check the preview first.');
    return { canImport: false, reasons };
  }
  if (preview.blockers?.length) reasons.push(...preview.blockers);
  if (state.mode !== 'new' && state.targetAccountId == null) reasons.push('Choose the account to import into.');
  if (state.sections.length === 0) reasons.push('Select at least one section.');
  if (state.mode === 'replace' && !state.confirmReplace) reasons.push('Confirm that the current content of the account may be archived.');
  return { canImport: reasons.length === 0, reasons };
}

/** The "import again anyway" box only matters when the file was imported before. */
export function needsReimportChoice(bundle: BundleInfo | undefined): boolean {
  return !!bundle && (bundle.already_imported?.length ?? 0) > 0;
}

export interface ResultLine {
  key: string;
  label: string;
  created: number;
  skipped: number;
}

export interface ResultDescription {
  headline: string;
  lines: ResultLine[];
  archived: Array<{ label: string; count: number }>;
  createdTotal: number;
  skippedTotal: number;
  notes: string[];
}

const MODE_VERB: Record<ImportMode, string> = {
  merge: 'merged into',
  new: 'imported as the new account',
  replace: 'imported into',
};

export function describeResult(result: AccountImportResult): ResultDescription {
  const created = result.created ?? {};
  const skipped = result.skipped_existing ?? {};
  const keys = [...new Set([...Object.keys(created), ...Object.keys(skipped)])];
  const order = (key: string) => {
    const index = (ALL_SECTIONS as readonly string[]).indexOf(key);
    return index === -1 ? ALL_SECTIONS.length : index;
  };
  keys.sort((a, b) => order(a) - order(b) || a.localeCompare(b));
  const lines: ResultLine[] = keys.map((key) => ({
    key,
    label: sectionLabel(key),
    created: created[key] ?? 0,
    skipped: skipped[key] ?? 0,
  }));
  const createdTotal = lines.reduce((sum, l) => sum + l.created, 0);
  const skippedTotal = lines.reduce((sum, l) => sum + l.skipped, 0);
  const archived = Object.entries(result.archived_by_replace ?? {})
    .filter(([, count]) => count > 0)
    .map(([key, count]) => ({ label: sectionLabel(key), count }));

  const verb = MODE_VERB[result.mode] ?? 'imported into';
  let headline = `File ${verb} "${result.account_name}".`;
  if (createdTotal === 0 && skippedTotal > 0) headline += ' Everything was already there, nothing new was added.';
  else headline += ` ${plural(createdTotal, 'item')} added${skippedTotal ? `, ${skippedTotal} already there` : ''}.`;

  const notes: string[] = [];
  if (result.reindex_queued > 0) notes.push(`${plural(result.reindex_queued, 'note')} will be added to the search index in the background.`);
  if (result.audit_note_id != null) notes.push('A note about this import was added to the account.');
  for (const warning of result.warnings ?? []) notes.push(warning);

  return { headline, lines, archived, createdTotal, skippedTotal, notes };
}
