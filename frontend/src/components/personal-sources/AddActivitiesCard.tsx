import { useEffect, useRef, useState, type ReactNode } from 'react';
import { CheckCircle2, ClipboardCopy, Eye, Plus, Upload, X, XCircle } from 'lucide-react';
import { getAccounts, importActivities, type ActivityImportResult } from '../../services/api';
import { card, errorText, inputClass, isBusyConflict } from './shared';
import {
  ACTIVITY_OUTCOMES, ACTIVITY_ROLES, ACTIVITY_TYPES, emptyDraft, nextDraft, outcomeLabel, showsDue, toEntry, validateDraft,
  type ActivityDraft, type ActivityEntry,
} from './activityForm';
import BxSelect from '../common/BxSelect';

type Mode = 'form' | 'json';
const accountNames = async (): Promise<string[]> =>
  (await getAccounts().catch(() => [])).map((a: { name: string }) => a.name).filter((n: string) => n !== 'General Activities');

/** The prompt that makes Copilot (or any assistant) answer in the import format, with the user's account names. */
export function copilotPrompt(accounts: string[]): string {
  return [
    'List my customer-facing presales activities from last week (meetings, workshops, demos, PoC sessions, events, important e-mails).',
    'Answer ONLY with a JSON array, no text before or after. One object per activity with these fields:',
    '- "date": "YYYY-MM-DD"',
    `- "account": exactly one of: ${accounts.join(', ')}`,
    '- "type": one of discovery, workshop, demo, poc, deal, event, outreach, request, asset, enablement',
    '- "outcome": one of open, held, next_step, qualified, disqualified, accepted, done, won, lost',
    '- "role": lead or support',
    '- "title": a short title naming the topic and the customer team',
    '- "notes": 1-2 sentences: what happened and what was agreed',
    '- "next_step" and "due" (YYYY-MM-DD): only if a concrete next step with a date was agreed',
    'Leave out internal meetings without a customer. Do not invent outcomes: use "held" when the result is not known.',
  ].join('\n');
}

/** Soft hint while typing: text that starts like JSON but does not parse. Copilot answers with prose around the JSON, so other text is not judged. */
export function jsonHint(text: string): string {
  const t = text.trim();
  if (!/^[[{]/.test(t)) return '';
  try { JSON.parse(t); return ''; } catch (e) { return `Not valid JSON yet: ${(e as Error).message.replace(/^JSON\.parse: /, '')}`; }
}

interface AddActivitiesProps {
  /** `sheet`: the Bubble PreSales Loop page (rounded sheet, close button). */
  variant?: 'plain' | 'sheet';
  /** Account to start the form with (the "Log follow-up" action of an entry); `nonce` makes the same account apply again. */
  prefill?: { account: string; nonce: number } | null;
  onClose?: () => void;
}

export default function AddActivitiesCard({ variant = 'plain', prefill = null, onClose }: AddActivitiesProps = {}) {
  const [mode, setMode] = useState<Mode>('form');
  const [text, setText] = useState('');
  const [draft, setDraft] = useState<ActivityDraft>(() => emptyDraft());
  const [touched, setTouched] = useState<Partial<Record<keyof ActivityDraft, boolean>>>({});
  const [entries, setEntries] = useState<ActivityEntry[]>([]);
  const [accounts, setAccounts] = useState<string[]>([]);
  const [res, setRes] = useState<ActivityImportResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [copyError, setCopyError] = useState('');
  const [info, setInfo] = useState('');
  const copiedTimer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(copiedTimer.current), []);
  useEffect(() => {
    let alive = true;
    // Suggestions only: without them the account is free text and the backend reports names it cannot match.
    void accountNames().then((names) => { if (alive) setAccounts(names); }).catch(() => undefined);
    return () => { alive = false; };
  }, []);

  useEffect(() => {
    if (!prefill) return;
    setMode('form');
    setRes(null);
    setDraft((d) => ({ ...d, account: prefill.account }));
  }, [prefill]);

  const errors = validateDraft(draft);
  const draftValid = Object.keys(errors).length === 0;
  const setField = <K extends keyof ActivityDraft>(k: K, v: ActivityDraft[K]) => {
    setDraft((d) => ({ ...d, [k]: v }));
    setTouched((t) => ({ ...t, [k]: true }));
  };
  const fieldError = (k: keyof typeof errors) => (touched[k] ? errors[k] : undefined);
  const changeEntries = (next: ActivityEntry[]) => { setEntries(next); setRes(null); };
  const addEntry = () => {
    if (!draftValid) return;
    changeEntries([...entries, toEntry(draft)]);
    setDraft(nextDraft(draft));
    setTouched({});
  };
  const switchMode = (m: Mode) => { if (m !== mode) { setMode(m); setRes(null); setInfo(''); } };

  const payload = mode === 'form' ? JSON.stringify(entries) : text;
  const canPreview = mode === 'form' ? entries.length > 0 : text.trim().length >= 2;

  const run = async (dryRun: boolean) => {
    setBusy(true);
    setInfo('');
    try {
      const result = await importActivities(payload, dryRun);
      setRes(result);
      if (!dryRun && result.ok && mode === 'form') setEntries([]);
      if (!dryRun) window.dispatchEvent(new Event('accounts-changed'));
    } catch (e) {
      if (isBusyConflict(e)) setInfo(errorText(e, 'An import or sync is already running. Try again in a moment.'));
      else setRes({ ok: false, error: errorText(e, 'The import failed. Is Bublex running?'), rows: [] });
    } finally {
      setBusy(false);
    }
  };

  const copyPrompt = async () => {
    setCopyError('');
    try {
      const names = await accountNames();
      await navigator.clipboard.writeText(copilotPrompt(names));
    } catch {
      // No clipboard access (insecure origin, denied permission): the user can still type the prompt.
      setCopyError('Could not copy to the clipboard.');
      return;
    }
    setCopied(true);
    window.clearTimeout(copiedTimer.current);
    copiedTimer.current = window.setTimeout(() => setCopied(false), 3000);
  };

  return (
    <div className={variant === 'sheet' ? 'bx-sheet space-y-3' : `${card} p-5 space-y-3`} role={variant === 'sheet' ? 'region' : undefined} aria-label={variant === 'sheet' ? 'Add activities' : undefined}>
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="text-sm font-semibold text-apple-gray-900">Add activities</h2>
        <div role="group" aria-label="How to add activities" className="inline-flex rounded-lg bg-apple-gray-100 p-0.5">
          {([['form', 'Form'], ['json', 'Paste JSON']] as const).map(([m, label]) => (
            <button key={m} type="button" aria-pressed={mode === m} onClick={() => switchMode(m)}
              className={`px-2.5 py-1 rounded-md text-xs focus:outline-none focus-visible:ring-2 focus-visible:ring-apple-blue-500 ${mode === m ? 'bg-surface shadow-sm font-medium text-apple-gray-900' : 'text-apple-gray-600 hover:text-apple-gray-900'}`}>
              {label}
            </button>
          ))}
        </div>
        <span className="text-xs text-apple-gray-500">
          {mode === 'form' ? 'Add one or more activities, then Preview and Import.' : "Paste JSON, or Copilot's whole answer (the summary and the JSON after 'JSON for dashboard')."} The same entry twice is updated, not duplicated.
        </span>
        {variant === 'sheet' && onClose && (
          <button type="button" onClick={onClose} aria-label="Close" className="bx-sheet-x ml-auto"><X className="w-4 h-4" /></button>
        )}
        {mode === 'json' && (
          <button type="button" onClick={() => void copyPrompt()} className={`${variant === 'sheet' && onClose ? '' : 'ml-auto '}inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-apple-gray-100 text-xs hover:bg-apple-gray-200`}>
            <ClipboardCopy className="w-3.5 h-3.5" /> <span role="status" aria-live="polite">{copied ? 'Prompt copied' : 'Copy prompt for Copilot'}</span>
          </button>
        )}
      </div>
      {mode === 'json' && !res && jsonHint(text) && <p className="text-xs text-amber-700" role="status">{jsonHint(text)}</p>}
      {mode === 'json' && copyError && <p className="text-sm text-error" role="alert">{copyError}</p>}
      {mode === 'json' ? (
        <textarea value={text} onChange={(e) => { setText(e.target.value); setRes(null); }} rows={6} spellCheck={false}
          placeholder={'[{"date": "2026-10-14", "account": "Acme Motors", "type": "workshop", "outcome": "next_step", "role": "lead", "title": "CDC workshop with the data platform team", "notes": "PoC scope agreed"}]'}
          className="w-full px-3 py-2 text-xs font-mono border border-apple-gray-300 rounded-lg bg-surface focus:outline-none focus:ring-2 focus:ring-apple-blue-500" aria-label="Activities as JSON" />
      ) : (
        <form className="space-y-3" noValidate onSubmit={(e) => { e.preventDefault(); addEntry(); }}>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <Field id="act-date" label="Date" required error={fieldError('date')}>
              <input id="act-date" type="date" required value={draft.date} onChange={(e) => setField('date', e.target.value)}
                aria-invalid={!!fieldError('date')} aria-describedby={fieldError('date') ? 'act-date-error' : undefined} className={inputClass} />
            </Field>
            <Field id="act-account" label="Account" required error={fieldError('account')}>
              <input id="act-account" type="text" required list="act-account-names" autoComplete="off" value={draft.account} onChange={(e) => setField('account', e.target.value)}
                aria-invalid={!!fieldError('account')} aria-describedby={fieldError('account') ? 'act-account-error' : undefined} className={inputClass} />
              <datalist id="act-account-names">{accounts.map((n) => <option key={n} value={n} />)}</datalist>
            </Field>
            <Field id="act-title" label="Title" required error={fieldError('title')}>
              <input id="act-title" type="text" required value={draft.title} onChange={(e) => setField('title', e.target.value)}
                aria-invalid={!!fieldError('title')} aria-describedby={fieldError('title') ? 'act-title-error' : undefined} className={inputClass} />
            </Field>
            <Field id="act-type" label="Type">
              <BxSelect id="act-type" value={draft.type} onChange={(e) => setField('type', e.target.value)} className={inputClass}>
                {ACTIVITY_TYPES.map((t) => <option key={t} value={t}>{t}</option>)}
              </BxSelect>
            </Field>
            <Field id="act-outcome" label="Outcome">
              <BxSelect id="act-outcome" value={draft.outcome} onChange={(e) => setField('outcome', e.target.value)} className={inputClass}>
                {ACTIVITY_OUTCOMES.map((o) => <option key={o} value={o}>{outcomeLabel(o)}</option>)}
              </BxSelect>
            </Field>
            <Field id="act-role" label="Role (optional)">
              <BxSelect id="act-role" value={draft.role} onChange={(e) => setField('role', e.target.value)} className={inputClass}>
                <option value="">—</option>
                {ACTIVITY_ROLES.map((r) => <option key={r} value={r}>{r}</option>)}
              </BxSelect>
            </Field>
            {showsDue(draft.outcome) && (
              <>
                <Field id="act-next" label="Next step (optional)" className="sm:col-span-2">
                  <input id="act-next" type="text" value={draft.next_step} onChange={(e) => setField('next_step', e.target.value)} className={inputClass} />
                </Field>
                <Field id="act-due" label="Due (optional)" error={fieldError('due')}>
                  <input id="act-due" type="date" min={draft.date || undefined} value={draft.due} onChange={(e) => setField('due', e.target.value)}
                    aria-invalid={!!fieldError('due')} aria-describedby={fieldError('due') ? 'act-due-error' : undefined} className={inputClass} />
                </Field>
              </>
            )}
            <Field id="act-notes" label="Notes (optional)" className="sm:col-span-3">
              <textarea id="act-notes" rows={2} value={draft.notes} onChange={(e) => setField('notes', e.target.value)} className={inputClass} />
            </Field>
          </div>
          <button type="submit" disabled={!draftValid}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-apple-gray-100 text-sm hover:bg-apple-gray-200 disabled:opacity-50"><Plus className="w-4 h-4" /> Add to list</button>
          {entries.length > 0 && (
            <ul aria-label="Activities to import" className="divide-y divide-apple-gray-100 border border-apple-gray-200 rounded-lg">
              {entries.map((e, i) => (
                <li key={`${i}-${e.date}-${e.title}`} className="flex items-center gap-2 px-3 py-1.5 text-sm">
                  <span className="tabular-nums whitespace-nowrap text-apple-gray-600">{e.date}</span>
                  <span aria-hidden="true" className="text-apple-gray-400">·</span>
                  <span className="text-apple-gray-700">{e.account}</span>
                  <span aria-hidden="true" className="text-apple-gray-400">·</span>
                  <span className="flex-1 min-w-0 truncate text-apple-gray-900">{e.title}</span>
                  <button type="button" onClick={() => changeEntries(entries.filter((_, j) => j !== i))} aria-label={`Remove ${e.date} ${e.title}`}
                    className="p-1 rounded-md text-apple-gray-500 hover:bg-apple-gray-100 hover:text-apple-gray-900"><X className="w-3.5 h-3.5" /></button>
                </li>
              ))}
            </ul>
          )}
        </form>
      )}
      <div className="flex items-center gap-2">
        <button type="button" disabled={busy || !canPreview} onClick={() => void run(true)}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-apple-gray-100 text-sm hover:bg-apple-gray-200 disabled:opacity-50"><Eye className="w-4 h-4" /> Preview</button>
        <button type="button" disabled={busy || !res?.ok || !res.dry_run || !res.imported} onClick={() => void run(false)}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-primary text-white text-sm font-medium hover:bg-primary-hover disabled:opacity-50"><Upload className="w-4 h-4" /> Import {res?.dry_run && res.imported ? res.imported : ''}</button>
        {res && !res.ok && <span className="text-sm text-error" role="alert">{res.error}</span>}
        {info && <span className="text-sm text-apple-gray-600" role="status" aria-live="polite">{info}</span>}
        {res?.ok && !res.dry_run && <span className="text-sm text-green-700" role="status" aria-live="polite">Imported {res.imported} · new {Object.values(res.created ?? {}).reduce((a, b) => a + b, 0)} · updated {Object.values(res.updated ?? {}).reduce((a, b) => a + b, 0)}</span>}
      </div>
      {res?.ok && res.rows.length > 0 && (
        <p className="bx-prev-sum text-xs text-apple-gray-600" role="status">
          {res.dry_run ? 'Preview: ' : ''}{res.rows.filter((r) => !r.problems.length).length} ready{res.rows.some((r) => r.problems.length) ? ` · ${res.rows.filter((r) => r.problems.length).length} with problems (fix them or they are skipped)` : ''}
        </p>
      )}
      {res?.ok && res.rows.length > 0 && (
        <table className="bx-prev w-full text-sm">
          <thead className="text-xs text-apple-gray-500">
            <tr>
              <th scope="col" className="text-left font-medium py-1 w-6"><span className="sr-only">Status</span></th>
              <th scope="col" className="text-left font-medium">Date</th>
              <th scope="col" className="text-left font-medium">Account</th>
              <th scope="col" className="text-left font-medium">Type · outcome</th>
              <th scope="col" className="text-left font-medium">Title / problem</th>
            </tr>
          </thead>
          <tbody>
            {res.rows.map((r, i) => (
              <tr key={i} className="border-t border-apple-gray-100 align-top">
                <td className="py-1">
                  {r.problems.length
                    ? <><XCircle className="w-4 h-4 text-error" aria-hidden="true" /><span className="sr-only">Problem</span></>
                    : <><CheckCircle2 className="w-4 h-4 text-green-600" aria-hidden="true" /><span className="sr-only">OK</span></>}
                </td>
                <td className="py-1 pr-2 tabular-nums whitespace-nowrap">{r.date}</td>
                <td className="py-1 pr-2">{r.matched ?? r.account}</td>
                <td className="py-1 pr-2 text-apple-gray-600">{[r.type, r.outcome].filter(Boolean).join(' · ')}</td>
                <td className="py-1">{r.title}{(r.problems.length > 0 || r.warnings.length > 0) && <span className={`block text-xs ${r.problems.length ? 'text-error' : 'text-amber-700'}`}>{[...r.problems, ...r.warnings].join('; ')}</span>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {res?.ok && (res.ignored?.length ?? 0) > 0 && (
        <p className="text-xs text-apple-gray-500">Not used from your JSON: {res.ignored!.join(', ')}.</p>
      )}
    </div>
  );
}

function Field({ id, label, required, error, className = '', children }: {
  id: string; label: string; required?: boolean; error?: string; className?: string; children: ReactNode;
}) {
  return (
    <div className={className}>
      <label htmlFor={id} className="block text-xs font-medium text-apple-gray-700 mb-1">
        {label}{required && <span className="text-error" aria-hidden="true"> *</span>}
      </label>
      {children}
      {error && <p id={`${id}-error`} className="mt-1 text-xs text-error">{error}</p>}
    </div>
  );
}
