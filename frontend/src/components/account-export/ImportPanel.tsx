import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertTriangle, Check, FileUp, Info, Lock, RefreshCw, Upload, X } from 'lucide-react';
import { importAccount, previewAccountImport } from '../../services/api/account-export.api';
import type { AccountImportPreview, AccountImportResult, CustomersPolicy, ExportSection, PeoplePolicy } from '../../types';
import { toLocalDay } from '../../utils/date';
import { getErrorMessage } from '../../utils/errorHandler';
import {
  MODE_INFO,
  REPLACE_WARNING,
  alreadyImportedNotice,
  buildImportOptions,
  defaultImportSections,
  describeMatchSummary,
  describeResult,
  formatBundleDate,
  initialImportForm,
  isSectionSelectable,
  looksEncrypted,
  matchActionLabel,
  needsReimportChoice,
  passphraseProblem,
  previewRows,
  redactedNotice,
  sectionsInBundle,
  summarizeMatches,
  summarizePreview,
  toggleSection,
  validateImport,
  type ImportFormState,
} from '../../utils/accountExport';
import { ShowMore, usePaged } from '../account-page/ui';
import BxSelect from '../common/BxSelect';

const field =
  'w-full px-3 py-2 text-sm rounded-lg border border-apple-gray-300 bg-surface focus:outline-none focus:ring-2 focus:ring-primary focus:border-transparent';
const buttonPrimary =
  'inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-primary text-white text-sm font-medium hover:bg-primary-hover transition-colors disabled:opacity-50 disabled:cursor-not-allowed';
const buttonGhost =
  'inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-apple-gray-100 text-apple-gray-700 text-sm font-medium hover:bg-apple-gray-200 transition-colors disabled:opacity-50 disabled:cursor-not-allowed';

export interface ImportAccountChoice {
  id: number;
  name: string;
}

interface ImportPanelProps {
  accounts: ImportAccountChoice[];
  /** Account page: merge and replace always work on this account. Settings: the user picks one. */
  fixedAccount?: ImportAccountChoice | null;
  onImported?: (result: AccountImportResult) => void;
}

function MatchTable({
  title,
  summary,
  rows,
  detail,
}: {
  title: string;
  summary: string;
  rows: Array<{ name: string; detail?: string | null; action: 'match' | 'create' | 'skip'; matchName?: string | null }>;
  detail: string;
}) {
  const paged = usePaged(rows, 8, 20);
  const tone = (action: string) =>
    action === 'match' ? 'text-success-dark' : action === 'create' ? 'text-apple-blue-700' : 'text-apple-gray-500';
  return (
    <div>
      <div className="flex flex-wrap items-baseline gap-2 mb-1.5">
        <h4 className="text-sm font-semibold text-apple-gray-900">{title}</h4>
        <span className="text-xs text-apple-gray-500">{summary}</span>
      </div>
      <div className="rounded-lg border border-apple-gray-200 overflow-hidden">
        <table className="w-full text-sm">
          <thead className="bg-apple-gray-50 text-xs text-apple-gray-500">
            <tr>
              <th className="text-left font-medium px-3 py-1.5">{detail}</th>
              <th className="text-left font-medium px-3 py-1.5">What happens</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-apple-gray-100">
            {paged.visible.map((row, index) => (
              <tr key={`${row.name}-${index}`}>
                <td className="px-3 py-1.5 min-w-0">
                  <span className="text-apple-gray-900">{row.name}</span>
                  {row.detail && <span className="ml-2 text-xs text-apple-gray-500">{row.detail}</span>}
                </td>
                <td className={`px-3 py-1.5 text-xs font-medium ${tone(row.action)}`}>{matchActionLabel(row.action, row.matchName)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <ShowMore paged={paged} />
    </div>
  );
}

/**
 * Import a .bublex-account file: choose it, read the preview (nothing is written), pick options, import.
 * Every change of an option re-reads the preview so the numbers always match what Import will do.
 */
export function ImportPanel({ accounts, fixedAccount = null, onImported }: ImportPanelProps) {
  const [file, setFile] = useState<File | null>(null);
  const [needsPassphrase, setNeedsPassphrase] = useState(false);
  const [passphraseInput, setPassphraseInput] = useState('');
  const [appliedPassphrase, setAppliedPassphrase] = useState('');
  const [passphraseNote, setPassphraseNote] = useState<string | null>(null);
  const [form, setForm] = useState<ImportFormState>(() => initialImportForm(fixedAccount?.id ?? null));
  const [preview, setPreview] = useState<AccountImportPreview | null>(null);
  const [previewing, setPreviewing] = useState(false);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [importing, setImporting] = useState(false);
  const [importError, setImportError] = useState<string | null>(null);
  const [result, setResult] = useState<AccountImportResult | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const requestId = useRef(0);
  const initialised = useRef(false);

  // Merge and replace need a target. Until one is chosen the file is read as if it became a new account.
  const provisional = form.mode !== 'new' && form.targetAccountId == null;
  const previewOptions = useMemo(
    () => buildImportOptions(provisional ? { ...form, mode: 'new' } : form),
    [form, provisional]
  );
  const optionsKey = JSON.stringify(previewOptions);

  useEffect(() => {
    if (!file) return;
    if (needsPassphrase && !appliedPassphrase) return;
    const id = ++requestId.current;
    const timer = setTimeout(async () => {
      setPreviewing(true);
      setPreviewError(null);
      try {
        const data = await previewAccountImport(file, previewOptions, appliedPassphrase || undefined);
        if (id !== requestId.current) return;
        setPreview(data);
        setPassphraseNote(null);
        if (!initialised.current) {
          initialised.current = true;
          const match = fixedAccount ? null : accounts.find((a) => a.name.trim().toLowerCase() === data.bundle.account_name.trim().toLowerCase());
          setForm((f) => ({ ...f, sections: defaultImportSections(data), targetAccountId: f.targetAccountId ?? match?.id ?? null }));
        }
      } catch (error) {
        if (id !== requestId.current) return;
        const message = getErrorMessage(error);
        const problem = passphraseProblem(message, !!appliedPassphrase);
        if (problem) {
          setNeedsPassphrase(true);
          setAppliedPassphrase('');
          setPreview(null);
          setPassphraseNote(
            problem === 'wrong'
              ? 'That passphrase did not open the file. Check it and try again.'
              : 'This file is encrypted. Enter its passphrase to read it.'
          );
        } else {
          setPreviewError(message);
        }
      } finally {
        if (id === requestId.current) setPreviewing(false);
      }
    }, 200);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [file, needsPassphrase, appliedPassphrase, optionsKey]);

  const reset = () => {
    requestId.current += 1;
    initialised.current = false;
    setFile(null);
    setNeedsPassphrase(false);
    setPassphraseInput('');
    setAppliedPassphrase('');
    setPassphraseNote(null);
    setPreview(null);
    setPreviewing(false);
    setPreviewError(null);
    setImportError(null);
    setResult(null);
    setForm(initialImportForm(fixedAccount?.id ?? null));
    if (inputRef.current) inputRef.current.value = '';
  };

  const onChooseFile = async (chosen: File | null) => {
    reset();
    if (!chosen) return;
    let head: Uint8Array | undefined;
    try {
      head = new Uint8Array(await chosen.slice(0, 8).arrayBuffer());
    } catch {
      head = undefined;
    }
    const encrypted = looksEncrypted(chosen.name, head);
    setNeedsPassphrase(encrypted);
    if (encrypted) setPassphraseNote('This file is encrypted. Enter its passphrase to read it.');
    setFile(chosen);
  };

  const validation = validateImport(form, preview);
  const rows = preview ? previewRows(preview) : [];
  const inFile = preview ? sectionsInBundle(preview) : [];
  const notice = preview ? alreadyImportedNotice(preview.bundle) : null;
  const redacted = preview ? redactedNotice(preview) : null;
  const peopleRows = preview?.people ?? [];
  const customerRows = preview?.customers ?? [];
  const peopleSelected = form.sections.includes('people') && peopleRows.length > 0;
  const customersSelected = form.sections.includes('customers') && customerRows.length > 0;
  const targetName = fixedAccount?.name ?? accounts.find((a) => a.id === form.targetAccountId)?.name;

  const runImport = async () => {
    if (!file || !validation.canImport || importing) return;
    setImporting(true);
    setImportError(null);
    try {
      const done = await importAccount(file, buildImportOptions(form), appliedPassphrase || undefined);
      setResult(done);
      onImported?.(done);
    } catch (error) {
      console.error('Account import failed', error);
      setImportError(getErrorMessage(error));
    } finally {
      setImporting(false);
    }
  };

  if (result) {
    const description = describeResult(result);
    return (
      <div className="space-y-4" role="status">
        <div className="flex items-start gap-2 text-success-dark">
          <Check className="w-5 h-5 flex-shrink-0 mt-0.5" />
          <p className="text-sm font-medium">{description.headline}</p>
        </div>
        {description.lines.length > 0 && (
          <div className="rounded-lg border border-apple-gray-200 overflow-hidden">
            <table className="w-full text-sm">
              <thead className="bg-apple-gray-50 text-xs text-apple-gray-500">
                <tr>
                  <th className="text-left font-medium px-3 py-1.5">Section</th>
                  <th className="text-right font-medium px-3 py-1.5">Added</th>
                  <th className="text-right font-medium px-3 py-1.5">Already there</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-apple-gray-100">
                {description.lines.map((line) => (
                  <tr key={line.key}>
                    <td className="px-3 py-1.5 text-apple-gray-900">{line.label}</td>
                    <td className="px-3 py-1.5 text-right tabular-nums">{line.created}</td>
                    <td className="px-3 py-1.5 text-right tabular-nums text-apple-gray-500">{line.skipped}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {description.archived.length > 0 && (
          <p className="text-sm text-apple-gray-700">
            Moved to the archive (not deleted): {description.archived.map((a) => `${a.count} ${a.label.toLowerCase()}`).join(', ')}.
          </p>
        )}
        {description.notes.length > 0 && (
          <ul className="list-disc pl-5 text-xs text-apple-gray-600 space-y-0.5">
            {description.notes.map((n) => (
              <li key={n}>{n}</li>
            ))}
          </ul>
        )}
        <div className="flex flex-wrap items-center gap-2">
          <Link to={`/accounts/${result.account_id}`} className={buttonPrimary}>
            Open the account
          </Link>
          <Link to={`/?account=${result.account_id}`} className={buttonGhost}>
            Open its notes
          </Link>
          <button type="button" onClick={reset} className={buttonGhost}>
            Import another file
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <p className="text-sm text-apple-gray-600">
        Reads a <code>.bublex-account</code> file from this or another Bublex. You see what it contains and what would change before anything
        is written.
      </p>

      {/* 1. File */}
      <div className="flex flex-wrap items-center gap-2">
        <input
          ref={inputRef}
          type="file"
          accept=".bublex-account,.synaptik-account,.enc,application/json,application/octet-stream"
          className="hidden"
          onChange={(e) => onChooseFile(e.target.files?.[0] ?? null)}
        />
        <button type="button" onClick={() => inputRef.current?.click()} className={file ? buttonGhost : buttonPrimary}>
          <FileUp className="w-4 h-4" /> {file ? 'Choose another file' : 'Choose a file'}
        </button>
        {file && (
          <span className="inline-flex items-center gap-1.5 text-sm text-apple-gray-700 min-w-0">
            {needsPassphrase && <Lock className="w-3.5 h-3.5 text-apple-gray-500" />}
            <span className="truncate">{file.name}</span>
            <button type="button" onClick={reset} aria-label="Remove the file" className="p-1 rounded text-apple-gray-400 hover:text-apple-gray-800">
              <X className="w-3.5 h-3.5" />
            </button>
          </span>
        )}
      </div>

      {/* 2. Passphrase */}
      {file && needsPassphrase && !preview && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (passphraseInput) setAppliedPassphrase(passphraseInput);
          }}
          className="rounded-lg border border-apple-gray-200 p-3 space-y-2"
        >
          {passphraseNote && <p className="text-sm text-apple-gray-700">{passphraseNote}</p>}
          <div className="flex flex-wrap items-end gap-2">
            <label className="flex-1 min-w-[14rem]">
              <span className="block text-xs font-medium text-apple-gray-600 mb-1">Passphrase of the file</span>
              <input
                type="password"
                value={passphraseInput}
                onChange={(e) => setPassphraseInput(e.target.value)}
                autoComplete="off"
                className={field}
              />
            </label>
            <button type="submit" disabled={!passphraseInput || previewing} className={buttonPrimary}>
              {previewing ? <RefreshCw className="w-4 h-4 animate-spin" /> : <Lock className="w-4 h-4" />} Open file
            </button>
          </div>
        </form>
      )}

      {file && previewing && !preview && !needsPassphrase && (
        <p className="inline-flex items-center gap-2 text-sm text-apple-gray-500">
          <RefreshCw className="w-4 h-4 animate-spin" /> Reading the file…
        </p>
      )}

      {previewError && (
        <div className="flex items-start gap-2 rounded-lg border border-error bg-error-light p-3 text-sm text-error-dark" role="alert">
          <AlertTriangle className="w-4 h-4 flex-shrink-0 mt-0.5" /> {previewError}
        </div>
      )}

      {/* 3. Preview */}
      {preview && (
        <div className={`space-y-5 ${previewing ? 'opacity-70' : ''}`}>
          <div className="rounded-lg bg-apple-gray-50 border border-apple-gray-200 p-3 text-sm text-apple-gray-700">
            <p>
              <strong className="text-apple-gray-900">{preview.bundle.account_name}</strong>, exported {formatBundleDate(preview.bundle.exported_at)}
              {preview.bundle.source ? ` from ${preview.bundle.source}` : ''}.
            </p>
            {redacted && (
              <p className="mt-1 inline-flex items-center gap-1.5 text-xs text-apple-gray-600">
                <Lock className="w-3.5 h-3.5" /> {redacted}
              </p>
            )}
          </div>

          {notice && (
            <div className="rounded-lg border border-warning bg-warning-light p-3 text-sm text-warning-dark space-y-1.5" role="alert">
              <p className="flex items-start gap-2">
                <Info className="w-4 h-4 flex-shrink-0 mt-0.5" /> {notice}
              </p>
              <p className="text-xs">
                With <strong>Merge</strong> a second import adds nothing new. Importing it again as a new account makes another copy.
              </p>
              {needsReimportChoice(preview.bundle) && (
                <label className="flex items-center gap-2 text-xs cursor-pointer">
                  <input
                    type="checkbox"
                    checked={form.allowReimport}
                    onChange={(e) => setForm((f) => ({ ...f, allowReimport: e.target.checked }))}
                    className="rounded border-apple-gray-300"
                  />
                  Import it again anyway
                </label>
              )}
            </div>
          )}

          {/* Mode and target */}
          <div>
            <h4 className="text-sm font-semibold text-apple-gray-900 mb-2">How should it be imported?</h4>
            <div className="grid gap-2 sm:grid-cols-3">
              {MODE_INFO.map((info) => (
                <label
                  key={info.mode}
                  className={`rounded-lg border p-3 cursor-pointer ${
                    form.mode === info.mode ? 'border-primary bg-apple-blue-50' : 'border-apple-gray-200 bg-surface hover:bg-apple-gray-50'
                  }`}
                >
                  <span className="flex items-center gap-2 text-sm font-medium text-apple-gray-900">
                    <input
                      type="radio"
                      name="import-mode"
                      checked={form.mode === info.mode}
                      onChange={() => setForm((f) => ({ ...f, mode: info.mode, confirmReplace: false }))}
                    />
                    {info.label}
                    {info.mode === 'merge' && <span className="text-xs font-normal text-apple-gray-500">(default)</span>}
                  </span>
                  <span className="block text-xs text-apple-gray-500 mt-1">{info.summary}</span>
                </label>
              ))}
            </div>

            {form.mode !== 'new' && (
              <div className="mt-3">
                {fixedAccount ? (
                  <p className="text-sm text-apple-gray-700">
                    Into this account: <strong>{fixedAccount.name}</strong>
                  </p>
                ) : (
                  <label className="block max-w-md">
                    <span className="block text-xs font-medium text-apple-gray-600 mb-1">Account to import into</span>
                    <BxSelect
                      value={form.targetAccountId ?? ''}
                      onChange={(e) => setForm((f) => ({ ...f, targetAccountId: e.target.value ? Number(e.target.value) : null, confirmReplace: false }))}
                      className={field}
                    >
                      <option value="">Choose an account…</option>
                      {accounts.map((a) => (
                        <option key={a.id} value={a.id}>
                          {a.name}
                        </option>
                      ))}
                    </BxSelect>
                  </label>
                )}
                {provisional && (
                  <p className="mt-1.5 text-xs text-apple-gray-500">The numbers below show the file as a new account until you choose the target.</p>
                )}
              </div>
            )}
            {form.mode === 'new' && (
              <p className="mt-3 text-sm text-apple-gray-700">
                A new account <strong>{preview.bundle.account_name} (imported {toLocalDay()})</strong> is created.
              </p>
            )}

            {form.mode === 'replace' && (
              <div className="mt-3 rounded-lg border border-error bg-error-light p-3 text-sm text-error-dark space-y-2" role="alert">
                <p className="flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 flex-shrink-0 mt-0.5" /> {REPLACE_WARNING}
                </p>
                <label className="flex items-start gap-2 text-xs font-medium cursor-pointer">
                  <input
                    type="checkbox"
                    checked={form.confirmReplace}
                    onChange={(e) => setForm((f) => ({ ...f, confirmReplace: e.target.checked }))}
                    className="mt-0.5 rounded border-apple-gray-300"
                  />
                  I understand: the current notes, activities and opportunities of {targetName ? `"${targetName}"` : 'the account'} are archived.
                </label>
              </div>
            )}
          </div>

          {/* Sections */}
          <div>
            <h4 className="text-sm font-semibold text-apple-gray-900 mb-1.5">What to import</h4>
            <div className="rounded-lg border border-apple-gray-200 overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-apple-gray-50 text-xs text-apple-gray-500">
                  <tr>
                    <th className="text-left font-medium px-3 py-1.5">Section</th>
                    <th className="text-right font-medium px-3 py-1.5">In file</th>
                    <th className="text-right font-medium px-3 py-1.5">New</th>
                    <th className="text-right font-medium px-3 py-1.5">Already there</th>
                    <th className="text-right font-medium px-3 py-1.5">Not included</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-apple-gray-100">
                  {rows.length === 0 && (
                    <tr>
                      <td colSpan={5} className="px-3 py-3 text-center text-apple-gray-500">
                        The file holds no sections, only the account details.
                      </td>
                    </tr>
                  )}
                  {rows.map((row) => {
                    const selectable = isSectionSelectable(row.section as ExportSection, form.sections);
                    return (
                      <tr key={row.section} className={selectable ? '' : 'opacity-60'}>
                        <td className="px-3 py-1.5">
                          <label className="inline-flex items-center gap-2 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={form.sections.includes(row.section)}
                              disabled={!selectable}
                              onChange={(e) => setForm((f) => ({ ...f, sections: toggleSection(f.sections, row.section, e.target.checked) }))}
                              className="rounded border-apple-gray-300"
                            />
                            <span className="text-apple-gray-900">{row.label}</span>
                          </label>
                        </td>
                        <td className="px-3 py-1.5 text-right tabular-nums">{row.total}</td>
                        <td className="px-3 py-1.5 text-right tabular-nums text-apple-blue-700">{row.isNew}</td>
                        <td className="px-3 py-1.5 text-right tabular-nums text-apple-gray-500">{row.existing}</td>
                        <td className="px-3 py-1.5 text-right tabular-nums text-apple-gray-500">{row.redacted ? `${row.redacted} sensitive` : '-'}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            {inFile.length > 0 && <p className="mt-1.5 text-xs text-apple-gray-600">{summarizePreview(preview, form.sections)}</p>}
            <p className="mt-1 text-xs text-apple-gray-500">
              Search data is not part of the file: imported notes are added to the search index in the background.
            </p>
          </div>

          {/* People */}
          {peopleSelected && (
            <div className="space-y-2">
              <label className="flex flex-wrap items-center gap-2 text-sm text-apple-gray-700">
                People that are not in this Bublex yet:
                <BxSelect
                  value={form.people}
                  onChange={(e) => setForm((f) => ({ ...f, people: e.target.value as PeoplePolicy }))}
                  className="px-2 py-1 text-sm rounded-lg border border-apple-gray-300 bg-surface"
                >
                  <option value="match_or_create">Create them</option>
                  <option value="match_only">Only match existing people</option>
                </BxSelect>
              </label>
              <MatchTable
                title="Team"
                detail="Person (matched by name)"
                summary={describeMatchSummary(summarizeMatches(peopleRows))}
                rows={peopleRows.map((p) => ({ name: p.name, detail: p.role, action: p.action, matchName: p.match?.name }))}
              />
            </div>
          )}

          {/* Customers */}
          {customersSelected && (
            <div className="space-y-2">
              <label className="flex flex-wrap items-center gap-2 text-sm text-apple-gray-700">
                Customer contacts that are not in this Bublex yet:
                <BxSelect
                  value={form.customers}
                  onChange={(e) => setForm((f) => ({ ...f, customers: e.target.value as CustomersPolicy }))}
                  className="px-2 py-1 text-sm rounded-lg border border-apple-gray-300 bg-surface"
                >
                  <option value="match_or_create">Create them</option>
                  <option value="match_only">Only match existing contacts</option>
                  <option value="skip">Skip customer contacts</option>
                </BxSelect>
              </label>
              <MatchTable
                title="Customer contacts"
                detail="Contact (matched by e-mail, then name)"
                summary={describeMatchSummary(summarizeMatches(customerRows))}
                rows={customerRows.map((c) => ({ name: c.name, detail: c.email, action: c.action, matchName: c.match?.name }))}
              />
            </div>
          )}

          {preview.warnings.length > 0 && (
            <ul className="rounded-lg border border-warning bg-warning-light p-3 text-xs text-warning-dark space-y-0.5 list-disc pl-7">
              {preview.warnings.map((w) => (
                <li key={w}>{w}</li>
              ))}
            </ul>
          )}
          {preview.blockers.length > 0 && (
            <ul className="rounded-lg border border-error bg-error-light p-3 text-sm text-error-dark space-y-0.5 list-disc pl-7" role="alert">
              {preview.blockers.map((b) => (
                <li key={b}>{b}</li>
              ))}
            </ul>
          )}

          <div className="flex flex-wrap items-center gap-3">
            <button type="button" onClick={runImport} disabled={!validation.canImport || importing || previewing} className={buttonPrimary}>
              {importing ? <RefreshCw className="w-4 h-4 animate-spin" /> : <Upload className="w-4 h-4" />}
              {importing ? 'Importing…' : form.mode === 'new' ? 'Import as new account' : form.mode === 'replace' ? 'Replace and import' : 'Merge into account'}
            </button>
            {!validation.canImport && validation.reasons.length > 0 && (
              <span className="text-xs text-apple-gray-500">{validation.reasons.filter((r) => !preview.blockers.includes(r))[0]}</span>
            )}
          </div>
          {importError && (
            <div className="flex items-start gap-2 rounded-lg border border-error bg-error-light p-3 text-sm text-error-dark" role="alert">
              <AlertTriangle className="w-4 h-4 flex-shrink-0 mt-0.5" /> {importError}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export default ImportPanel;
