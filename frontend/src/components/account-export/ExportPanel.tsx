import { useState } from 'react';
import { AlertTriangle, Download, Lock, RefreshCw } from 'lucide-react';
import { exportAccount } from '../../services/api/account-export.api';
import { getErrorMessage } from '../../utils/errorHandler';
import {
  NOT_INCLUDED,
  PRESETS,
  SECTION_INFO,
  applyPreset,
  buildExportRequest,
  describeExportChoice,
  initialExportForm,
  isEncryptLocked,
  isSectionSelectable,
  matchingPreset,
  setEncrypt,
  setIncludeSensitive,
  setSections,
  toggleSection,
  validateExport,
  type ExportFormState,
} from '../../utils/accountExport';
import type { ExportSection } from '../../types';
import { saveBlob } from './download';
import { PassphraseFields } from './PassphraseFields';

const numberField =
  'w-20 px-2 py-1 text-sm rounded-lg border border-apple-gray-300 bg-surface focus:outline-none focus:ring-2 focus:ring-primary focus:border-transparent';

interface ExportPanelProps {
  accountId: number;
  accountName: string;
  /** Counts the page already has, shown next to the check boxes. */
  counts?: Partial<Record<ExportSection, number>>;
  sensitiveNoteCount?: number;
}

/** Choose what goes into the file, optionally encrypt it, and download it. */
export function ExportPanel({ accountId, accountName, counts = {}, sensitiveNoteCount }: ExportPanelProps) {
  const [form, setForm] = useState<ExportFormState>(initialExportForm);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);

  const validation = validateExport(form);
  const preset = matchingPreset(form.sections);
  const notesOn = form.sections.includes('notes');
  const locked = isEncryptLocked(form);

  const run = async () => {
    if (!validation.ok || busy) return;
    setBusy(true);
    setMessage(null);
    try {
      const file = await exportAccount(accountId, buildExportRequest(form), accountName);
      saveBlob(file.blob, file.filename);
      setMessage({ ok: true, text: `Saved ${file.filename}.` });
      // The passphrase is not kept around after it was used
      setForm((f) => ({ ...f, passphrase: '', passphraseConfirm: '' }));
    } catch (error) {
      console.error('Account export failed', error);
      setMessage({ ok: false, text: getErrorMessage(error) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-5">
      <p className="text-sm text-apple-gray-600">
        Creates one file with the history of this account, to hand it over or to keep a copy. Only this account is in the file.
        The account name, region, location and colour are always included.
      </p>

      <div>
        <div className="flex flex-wrap items-center gap-2 mb-3">
          <span className="text-xs font-semibold uppercase tracking-wide text-apple-gray-500 mr-1">Quick choice</span>
          {PRESETS.map((p) => (
            <button
              key={p.id}
              type="button"
              title={p.description}
              aria-pressed={preset === p.id}
              onClick={() => setForm((f) => setSections(f, applyPreset(p.id)))}
              className={`px-3 py-1 rounded-full text-xs font-medium border transition-colors ${
                preset === p.id
                  ? 'bg-primary text-white border-primary'
                  : 'bg-surface text-apple-gray-700 border-apple-gray-300 hover:bg-apple-gray-50'
              }`}
            >
              {p.label}
            </button>
          ))}
        </div>

        <div className="grid gap-2 sm:grid-cols-2">
          {SECTION_INFO.map((info) => {
            const checked = form.sections.includes(info.key);
            const selectable = isSectionSelectable(info.key, form.sections);
            const count = counts[info.key];
            return (
              <label
                key={info.key}
                className={`flex items-start gap-2.5 rounded-lg border px-3 py-2 ${
                  checked ? 'border-primary/40 bg-apple-blue-50' : 'border-apple-gray-200 bg-surface'
                } ${selectable ? 'cursor-pointer' : 'opacity-60 cursor-not-allowed'}`}
              >
                <input
                  type="checkbox"
                  checked={checked}
                  disabled={!selectable}
                  onChange={(e) => setForm((f) => setSections(f, toggleSection(f.sections, info.key, e.target.checked)))}
                  className="mt-0.5 rounded border-apple-gray-300"
                />
                <span className="min-w-0">
                  <span className="flex items-center gap-2 text-sm font-medium text-apple-gray-900">
                    {info.label}
                    {count !== undefined && (
                      <span className="px-1.5 py-0.5 rounded-full bg-apple-gray-100 text-apple-gray-600 text-xs font-medium">{count}</span>
                    )}
                  </span>
                  <span className="block text-xs text-apple-gray-500">
                    {selectable ? info.hint : 'Needs "Notes" to be selected.'}
                  </span>
                </span>
              </label>
            );
          })}
        </div>

        {form.sections.includes('attachments') && (
          <label className="mt-3 flex flex-wrap items-center gap-2 text-sm text-apple-gray-700">
            Leave out single files larger than
            <input
              type="number"
              min={1}
              max={500}
              value={Number.isFinite(form.maxAttachmentMb) ? form.maxAttachmentMb : ''}
              onChange={(e) => setForm((f) => ({ ...f, maxAttachmentMb: e.target.value === '' ? NaN : Number(e.target.value) }))}
              className={numberField}
            />
            MB
          </label>
        )}
      </div>

      {/* Sensitive notes */}
      <div className={`rounded-lg border p-3 ${form.includeSensitive ? 'border-warning bg-warning-light' : 'border-apple-gray-200'}`}>
        <label className={`flex items-start gap-2.5 ${notesOn ? 'cursor-pointer' : 'opacity-60 cursor-not-allowed'}`}>
          <input
            type="checkbox"
            checked={form.includeSensitive}
            disabled={!notesOn}
            onChange={(e) => setForm((f) => setIncludeSensitive(f, e.target.checked))}
            className="mt-0.5 rounded border-apple-gray-300"
          />
          <span>
            <span className="block text-sm font-medium text-apple-gray-900">
              Include sensitive notes
              {sensitiveNoteCount ? <span className="ml-2 text-xs font-normal text-apple-gray-500">({sensitiveNoteCount} on this account)</span> : null}
            </span>
            <span className="block text-xs text-apple-gray-500">
              Off by default. Without this, each sensitive note is only marked as &quot;a sensitive note existed&quot;, without its text.
            </span>
          </span>
        </label>
        {form.includeSensitive && (
          <div className="mt-3 flex gap-2 text-sm text-warning-dark" role="alert">
            <AlertTriangle className="w-4 h-4 flex-shrink-0 mt-0.5" />
            <div className="space-y-1">
              <p className="font-semibold">The file will contain the text of your sensitive notes.</p>
              <p>
                It is encrypted with the passphrase below, so encryption is switched on and cannot be turned off. Whoever opens the file
                needs this passphrase. <strong>There is no recovery</strong>: if the passphrase is lost, the file cannot be opened by
                anyone, including you. Tell the recipient the passphrase in a separate channel, never in the same e-mail as the file.
              </p>
            </div>
          </div>
        )}
      </div>

      {/* Encryption */}
      <div className="rounded-lg border border-apple-gray-200 p-3 space-y-3">
        <label className={`flex items-start gap-2.5 ${locked ? 'cursor-not-allowed' : 'cursor-pointer'}`}>
          <input
            type="checkbox"
            checked={form.encrypt}
            disabled={locked}
            onChange={(e) => setForm((f) => setEncrypt(f, e.target.checked))}
            className="mt-0.5 rounded border-apple-gray-300"
          />
          <span>
            <span className="flex items-center gap-1.5 text-sm font-medium text-apple-gray-900">
              <Lock className="w-3.5 h-3.5" /> Encrypt with a passphrase
              {locked && <span className="text-xs font-normal text-apple-gray-500">(required for sensitive notes)</span>}
            </span>
            <span className="block text-xs text-apple-gray-500">
              The file ends in <code>.bublex-account.enc</code> and cannot be read without the passphrase (AES-256-GCM).
              The passphrase is not saved anywhere.
            </span>
          </span>
        </label>
        {form.encrypt && (
          <PassphraseFields
            passphrase={form.passphrase}
            confirm={form.passphraseConfirm}
            onPassphrase={(value) => setForm((f) => ({ ...f, passphrase: value }))}
            onConfirm={(value) => setForm((f) => ({ ...f, passphraseConfirm: value }))}
          />
        )}
      </div>

      <div className="rounded-lg bg-apple-gray-50 border border-apple-gray-200 p-3">
        <p className="text-xs font-semibold uppercase tracking-wide text-apple-gray-500 mb-1">Not included</p>
        <ul className="list-disc pl-5 space-y-0.5 text-xs text-apple-gray-600">
          {NOT_INCLUDED.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <button
          type="button"
          onClick={run}
          disabled={!validation.ok || busy}
          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-primary text-white text-sm font-medium hover:bg-primary-hover transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
        >
          {busy ? <RefreshCw className="w-4 h-4 animate-spin" /> : <Download className="w-4 h-4" />}
          {busy ? 'Creating the file…' : 'Export account'}
        </button>
        <span className="text-xs text-apple-gray-500 min-w-0">{describeExportChoice(form)}</span>
      </div>
      {form.encrypt && !form.passphrase && (
        <p className="text-xs text-apple-gray-500">Enter a passphrase to continue.</p>
      )}
      {!validation.ok && validation.errors.some((e) => !e.toLowerCase().includes('passphrase')) && (
        <ul className="text-xs text-warning-dark space-y-0.5">
          {validation.errors.filter((e) => !e.toLowerCase().includes('passphrase')).map((e) => (
            <li key={e}>{e}</li>
          ))}
        </ul>
      )}
      {message && (
        <p className={`text-sm ${message.ok ? 'text-success-dark' : 'text-error-dark'}`} role="status">
          {message.text}
        </p>
      )}
    </div>
  );
}

export default ExportPanel;
