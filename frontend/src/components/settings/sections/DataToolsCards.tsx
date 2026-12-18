/**
 * Settings -> Import / Export: merge duplicates, CSV import wizard (choose the column mapping first) and
 * export of notes / accounts as CSV, JSON or Markdown. Sensitive notes are exported as placeholders only.
 */
import { useCallback, useEffect, useState } from 'react';
import { Download, FileSpreadsheet, GitMerge } from 'lucide-react';
import AiBubbles from '../../common/AiBubbles';
import ModalDialog from '../../common/ModalDialog';
import BxSelect from '../../common/BxSelect';
import { showToast } from '../../common/Toast';
import {
  exportData, getMergeCandidates, importCsvMapped, mergeRecords, previewCsvImport,
  type CsvImportStats, type CsvMapping, type CsvPreview, type ExportFormat, type ExportKind,
  type MergeCandidateGroup, type MergeKind,
} from '../../../services/api';
import { mergeConfirmText, unmappedColumns } from '../../../utils/mergeExport/mergeSummary';

const CARD = 'bg-surface rounded-xl shadow-sm border border-apple-gray-200 p-5 bz-card';
const H3 = 'text-base font-semibold text-apple-gray-900 mb-1 flex items-center gap-2 bz-h3';
const KIND_LABEL: Record<MergeKind, string> = { person: 'People', customer: 'Customer contacts', account: 'Accounts' };

function errorText(e: unknown, fallback: string): string {
  const detail = (e as { response?: { data?: { detail?: string; message?: string } } })?.response?.data;
  return detail?.detail || detail?.message || fallback;
}

export function MergeDuplicatesCard({ onChanged }: { onChanged?: () => void }) {
  const [kind, setKind] = useState<MergeKind>('person');
  const [groups, setGroups] = useState<MergeCandidateGroup[] | null>(null);
  const [targets, setTargets] = useState<Record<number, number>>({});
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState<{ group: number; message: string; targetId: number; sourceIds: number[] } | null>(null);

  const load = useCallback(async () => {
    setGroups(null);
    try {
      setGroups(await getMergeCandidates(kind));
    } catch {
      setGroups([]);
      showToast('Could not look for duplicates.', 'error');
    }
  }, [kind]);
  useEffect(() => { void load(); }, [load]);

  const ask = async (index: number, group: MergeCandidateGroup) => {
    const targetId = targets[index] ?? group.records[0].id;
    const sourceIds = group.records.filter((r) => r.id !== targetId).map((r) => r.id);
    setBusy(true);
    try {
      const preview = await mergeRecords(kind, { target_id: targetId, source_ids: sourceIds, dry_run: true });
      setConfirm({
        group: index, targetId, sourceIds,
        message: mergeConfirmText(preview.target.name, preview.sources.map((s) => s.name), preview.moved, 'archive'),
      });
    } catch (e) {
      showToast(errorText(e, 'This merge is not possible.'), 'error');
    }
    setBusy(false);
  };

  const run = async () => {
    const c = confirm;
    if (!c) return;
    setConfirm(null);
    setBusy(true);
    try {
      await mergeRecords(kind, { target_id: c.targetId, source_ids: c.sourceIds });
      showToast('Merged. The merged records are in Settings, Archive if you need them back.', 'success');
      onChanged?.();
      await load();
    } catch (e) {
      showToast(errorText(e, 'Could not merge.'), 'error');
    }
    setBusy(false);
  };

  return (
    <div className={CARD}>
      <h3 id="sc-merge-duplicates" className={H3}><GitMerge className="w-4 h-4" /> Merge duplicates</h3>
      <p className="text-sm text-apple-gray-600 mb-3">
        Records with the same name or e-mail are listed. Pick the one to keep; everything attached to the others (notes, activities, opportunities, team) moves to it.
      </p>
      <div className="flex gap-2 mb-3" role="tablist" aria-label="What to merge">
        {(Object.keys(KIND_LABEL) as MergeKind[]).map((k) => (
          <button key={k} type="button" role="tab" aria-selected={kind === k} onClick={() => setKind(k)}
            className={`px-3 py-1.5 rounded-lg text-sm ${kind === k ? 'bg-primary text-white' : 'bg-apple-gray-100 text-apple-gray-700 hover:bg-apple-gray-200'}`}>
            {KIND_LABEL[k]}
          </button>
        ))}
      </div>
      {groups === null ? (
        <AiBubbles variant="field" label="Looking for duplicates" />
      ) : groups.length === 0 ? (
        <p className="text-sm text-apple-gray-500">No duplicates found.</p>
      ) : (
        <ul className="space-y-3">
          {groups.map((g, i) => (
            <li key={i} className="border border-apple-gray-200 rounded-lg p-3">
              <p className="text-xs text-apple-gray-500 mb-2">Match: {g.reason}. Keep:</p>
              <div className="space-y-1 mb-2">
                {g.records.map((r) => (
                  <label key={r.id} className="flex items-center gap-2 text-sm text-apple-gray-800">
                    <input type="radio" name={`keep-${i}`} checked={(targets[i] ?? g.records[0].id) === r.id}
                      onChange={() => setTargets({ ...targets, [i]: r.id })} />
                    <span>{r.name}</span>
                    {r.email && <span className="text-xs text-apple-gray-500">{r.email}</span>}
                  </label>
                ))}
              </div>
              <button type="button" disabled={busy} onClick={() => void ask(i, g)} className="btn btn-secondary text-sm">
                Merge into the selected one…
              </button>
            </li>
          ))}
        </ul>
      )}
      {confirm && (
        <ModalDialog title="Merge records" message={confirm.message} confirmLabel="Merge" cancelLabel="Cancel"
          onConfirm={() => void run()} onCancel={() => setConfirm(null)} />
      )}
    </div>
  );
}

export function CsvImportWizardCard({ onChanged }: { onChanged?: () => void }) {
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<CsvPreview | null>(null);
  const [mapping, setMapping] = useState<CsvMapping | null>(null);
  const [stats, setStats] = useState<CsvImportStats | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const pick = async (f: File | null) => {
    setFile(f); setPreview(null); setMapping(null); setStats(null); setError('');
    if (!f) return;
    setBusy(true);
    try {
      const p = await previewCsvImport(f);
      setPreview(p);
      setMapping({ ...p.suggested, people: { ...p.suggested.people } });
    } catch (e) {
      setError(errorText(e, 'Could not read this file.'));
    }
    setBusy(false);
  };

  const run = async (dryRun: boolean) => {
    if (!file || !preview || !mapping) return;
    setBusy(true); setError('');
    try {
      const result = await importCsvMapped(file, mapping, preview.delimiter, dryRun);
      setStats(result);
      if (!dryRun) { showToast('CSV imported.', 'success'); onChanged?.(); }
    } catch (e) {
      setError(errorText(e, 'Import failed.'));
    }
    setBusy(false);
  };

  const setField = (key: 'account' | 'region' | 'city' | 'address', value: string) => setMapping((m) => (m ? { ...m, [key]: value || null } : m));
  const setRole = (column: string, role: string) =>
    setMapping((m) => {
      if (!m) return m;
      const people = { ...m.people };
      if (role) people[column] = role; else delete people[column];
      return { ...m, people };
    });
  const columnSelect = (key: 'account' | 'region' | 'city' | 'address', label: string) => (
    <label className="text-sm text-apple-gray-700 flex flex-col gap-1">
      {label}
      <BxSelect value={mapping?.[key] ?? ''} onChange={(e) => setField(key, e.target.value)} aria-label={label}
        className="px-3 py-2 text-sm rounded-lg border border-apple-gray-300 bg-surface">
        <option value="">{key === 'account' ? 'Choose a column…' : 'Do not import'}</option>
        {preview?.headers.map((h) => <option key={h} value={h}>{h}</option>)}
      </BxSelect>
    </label>
  );

  return (
    <div className={CARD}>
      <h3 id="sc-import-csv" className={H3}><FileSpreadsheet className="w-4 h-4" /> Import accounts and people from CSV</h3>
      <p className="text-sm text-apple-gray-600 mb-3">
        Choose a CSV file, then say which column is the account name, region and so on, and which columns hold people (with their role). Nothing is written until you click Import.
      </p>
      <input type="file" accept=".csv,text/csv" aria-label="CSV file" onChange={(e) => void pick(e.target.files?.[0] ?? null)} />
      {busy && <div className="mt-3"><AiBubbles variant="field" label="Working" /></div>}
      {error && <p className="mt-3 text-sm text-red-600" role="alert">{error}</p>}
      {preview && mapping && (
        <div className="mt-4 space-y-4">
          <p className="text-sm text-apple-gray-600">{preview.row_count} rows, separator “{preview.delimiter === '\t' ? 'tab' : preview.delimiter}”.</p>
          <div className="overflow-x-auto">
            <table className="text-xs border border-apple-gray-200">
              <thead><tr>{preview.headers.map((h) => <th key={h} className="px-2 py-1 text-left bg-apple-gray-50">{h}</th>)}</tr></thead>
              <tbody>
                {preview.sample.map((row, i) => (
                  <tr key={i}>{preview.headers.map((h) => <td key={h} className="px-2 py-1 border-t border-apple-gray-100">{row[h]}</td>)}</tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {columnSelect('account', 'Account name (required)')}
            {columnSelect('region', 'Region')}
            {columnSelect('city', 'City')}
            {columnSelect('address', 'Address')}
          </div>
          <div>
            <p className="text-sm font-medium text-apple-gray-700 mb-1">People columns: type the role for each column that holds names</p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {unmappedColumns(preview.headers, { ...mapping, people: {} }).map((h) => (
                <label key={h} className="text-sm text-apple-gray-700 flex items-center gap-2">
                  <span className="w-32 truncate" title={h}>{h}</span>
                  <input type="text" value={mapping.people[h] ?? ''} placeholder="Role, empty = not people" onChange={(e) => setRole(h, e.target.value)}
                    className="flex-1 px-2 py-1 text-sm rounded-lg border border-apple-gray-300 bg-surface" aria-label={`Role for ${h}`} />
                </label>
              ))}
            </div>
          </div>
          <div className="flex gap-2">
            <button type="button" className="btn btn-secondary" disabled={busy || !mapping.account} onClick={() => void run(true)}>Check (no changes)</button>
            <button type="button" className="btn btn-primary" disabled={busy || !mapping.account} onClick={() => void run(false)}>Import</button>
          </div>
          {stats && (
            <p className="text-sm text-apple-gray-800" role="status">
              {stats.dry_run ? 'Would create' : 'Created'} {stats.accounts_created} accounts and {stats.persons_created} people; {stats.accounts_updated} accounts and {stats.persons_updated} people already existed and are updated.
            </p>
          )}
        </div>
      )}
    </div>
  );
}

export function ExportDataCard() {
  const [kind, setKind] = useState<ExportKind>('notes');
  const [format, setFormat] = useState<ExportFormat>('csv');
  const [archived, setArchived] = useState(false);
  const [busy, setBusy] = useState(false);

  const download = async () => {
    setBusy(true);
    try {
      const { blob, filename, count } = await exportData(kind, format, { include_archived: archived });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url; a.download = filename; a.click();
      URL.revokeObjectURL(url);
      showToast(`Exported ${count} ${kind}.`, 'success');
    } catch (e) {
      showToast(errorText(e, 'Export failed.'), 'error');
    }
    setBusy(false);
  };

  return (
    <div className={CARD}>
      <h3 id="sc-export-notes" className={H3}><Download className="w-4 h-4" /> Export notes or accounts</h3>
      <p className="text-sm text-apple-gray-600 mb-3">
        Sensitive notes are exported as placeholders only: no title, text, tags or people. Personal accounts are left out.
      </p>
      <div className="flex flex-wrap items-end gap-3">
        <label className="text-sm text-apple-gray-700 flex flex-col gap-1">What
          <BxSelect value={kind} onChange={(e) => setKind(e.target.value as ExportKind)} aria-label="What to export" className="px-3 py-2 text-sm rounded-lg border border-apple-gray-300 bg-surface">
            <option value="notes">Notes</option><option value="accounts">Accounts</option>
          </BxSelect>
        </label>
        <label className="text-sm text-apple-gray-700 flex flex-col gap-1">Format
          <BxSelect value={format} onChange={(e) => setFormat(e.target.value as ExportFormat)} aria-label="File format" className="px-3 py-2 text-sm rounded-lg border border-apple-gray-300 bg-surface">
            <option value="csv">CSV (Excel)</option><option value="json">JSON</option><option value="md">Markdown</option>
          </BxSelect>
        </label>
        <label className="text-sm text-apple-gray-700 flex items-center gap-2 pb-2">
          <input type="checkbox" checked={archived} onChange={(e) => setArchived(e.target.checked)} /> Include archived
        </label>
        <button type="button" className="btn btn-primary" disabled={busy} onClick={() => void download()}>Download</button>
      </div>
    </div>
  );
}
