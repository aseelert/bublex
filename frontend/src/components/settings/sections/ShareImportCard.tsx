import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, Check, FileUp, Lock, PackageOpen, X } from 'lucide-react';
import { getAccounts, getClusters, getCustomers, getPersons, importShare, previewShareImport } from '../../../services/api';
import type { ShareImportOptions, ShareImportPreview, ShareImportResult, ShareKind, ShareLinkTarget, ShareRecord } from '../../../types';
import { formatBundleDate, passphraseProblem } from '../../../utils/accountExport';
import { ACCOUNT_NAME_CLASS, maskAccountText, useAccountMask } from '../../../utils/account/accountMask';
import { getErrorMessage } from '../../../utils/errorHandler';
import { KIND_TITLE, NO_OPTIONS, SHARE_KINDS, actionText, actionValue, countText, linksOf, searchRecords, withDecision, withLink } from '../../../utils/share/share';
import AiBubbles from '../../common/AiBubbles';
import BxSelect from '../../common/BxSelect';
import { Segmented, ShowMore, usePaged } from '../../account-page/ui';

type Named = { id: number; name: string };
type Mine = Record<ShareKind, Named[]>;

const NO_RECORDS: Mine = { groups: [], accounts: [], people: [], customers: [] };
const selectClass = 'px-2 py-1 text-xs rounded-lg border border-apple-gray-300 bg-surface max-w-full';
const linkKind = (kind: ShareKind): ShareKind => (kind === 'accounts' ? 'groups' : 'accounts');

/** Read a share file, decide for every record (use the existing one, create it, skip it) and who belongs to which account, then import. */
export function ShareImportCard() {
  const queryClient = useQueryClient();
  const masked = useAccountMask();
  const inputRef = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [mine, setMine] = useState<Mine>(NO_RECORDS);
  const [options, setOptions] = useState<ShareImportOptions>(NO_OPTIONS);
  const [preview, setPreview] = useState<ShareImportPreview | null>(null);
  const [upToDate, setUpToDate] = useState(false);
  const [typed, setTyped] = useState('');
  const [passphrase, setPassphrase] = useState('');
  const [askPassphrase, setAskPassphrase] = useState<'required' | 'wrong' | null>(null);
  const [kind, setKind] = useState<ShareKind>('accounts');
  const [query, setQuery] = useState('');
  const [error, setError] = useState('');
  const [importing, setImporting] = useState(false);
  const [result, setResult] = useState<ShareImportResult | null>(null);

  const choose = (chosen: File | null) => {
    setFile(chosen);
    setOptions(NO_OPTIONS);
    setPreview(null);
    setUpToDate(false);
    setTyped('');
    setPassphrase('');
    setAskPassphrase(null);
    setQuery('');
    setError('');
    setResult(null);
    if (inputRef.current) inputRef.current.value = '';
  };

  useEffect(() => {
    if (!file) return;
    let current = true;
    Promise.all([getClusters(), getAccounts(), getPersons(), getCustomers()])
      .then(([groups, accounts, people, customers]) => current && setMine({ groups, accounts, people, customers }))
      .catch((e) => current && setError(getErrorMessage(e)));
    return () => {
      current = false;
    };
  }, [file]);

  // Every decision is checked by the server again, so the screen always shows what Import will do.
  useEffect(() => {
    if (!file) return;
    let current = true;
    setUpToDate(false);
    const timer = setTimeout(() => {
      previewShareImport(file, options, passphrase)
        .then((data) => {
          if (!current) return;
          setPreview(data);
          setUpToDate(true);
          setAskPassphrase(null);
          setError('');
        })
        .catch((e) => {
          if (!current) return;
          const message = getErrorMessage(e);
          const problem = /backup/i.test(message) ? null : passphraseProblem(message, !!passphrase);
          setAskPassphrase(problem);
          setError(problem ? '' : message);
        });
    }, 250);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [file, options, passphrase]);

  const records = useMemo(() => preview?.records ?? [], [preview]);
  const ofKind = useMemo(() => records.filter((r) => r.kind === kind), [records, kind]);
  const shown = useMemo(() => searchRecords(ofKind, query), [ofKind, query]);
  const paged = usePaged(shown, 25, 25, `${kind}|${query}|${file?.name}`);
  const kinds = SHARE_KINDS.filter((k) => records.some((r) => r.kind === k));

  useEffect(() => {
    if (kinds.length && !kinds.includes(kind)) setKind(kinds[0]);
  }, [kinds, kind]);

  const label = useCallback((name: string, of: ShareKind) => (of === 'accounts' && masked ? maskAccountText(name, true) : name), [masked]);
  const linkName = (value: ShareLinkTarget, record: ShareRecord) => {
    const other = linkKind(record.kind);
    const inFile = typeof value === 'string' ? records.find((r) => r.ref === value) : undefined;
    if (inFile) return inFile.target?.name ?? inFile.new_name ?? inFile.name;
    return mine[other].find((r) => r.id === value)?.name ?? record.links.find((l) => l.id === value)?.name ?? String(value);
  };

  const other = linkKind(kind);
  const linkable = useMemo(() => {
    const fromFile = records.filter((r) => r.kind === other && actionValue(r, options) !== 'skip');
    const used = new Set(fromFile.map((r) => actionValue(r, options)));
    return { fromFile, existing: mine[other].filter((r) => !used.has(`use:${r.id}`)) };
  }, [records, options, mine, other]);
  const linkOptions = (
    <>
      <optgroup label="From the file">
        {linkable.fromFile.map((r) => <option key={r.ref} value={`ref:${r.ref}`}>{label(r.target?.name ?? r.new_name ?? r.name, other)}</option>)}
      </optgroup>
      <optgroup label="Already here">
        {linkable.existing.map((r) => <option key={r.id} value={`id:${r.id}`}>{label(r.name, other)}</option>)}
      </optgroup>
    </>
  );
  const addLink = (to: ShareRecord[], value: string) => {
    const [type, id] = value.split(':');
    if (id) setOptions((o) => withLink(o, to, type === 'id' ? Number(id) : id, true));
  };

  const run = async () => {
    if (!file) return;
    setImporting(true);
    setError('');
    try {
      setResult(await importShare(file, options, passphrase));
      void queryClient.invalidateQueries();
    } catch (e) {
      setError(getErrorMessage(e));
    }
    setImporting(false);
  };

  const skipAll = shown.length > 0 && shown.every((r) => actionValue(r, options) === 'skip');
  const linkWord = other === 'groups' ? 'group' : 'account';

  return (
    <div className="bg-surface rounded-xl shadow-sm border border-apple-gray-200 p-5 bz-card">
      <h3 id="sc-share-import" className="text-base font-semibold text-apple-gray-900 mb-1 flex items-center gap-2 bz-h3">
        <PackageOpen className="w-4 h-4" /> Import from a colleague
      </h3>
      <p className="text-sm text-apple-gray-600 mb-3">
        Reads a <code>.bublex-share</code> file. What you already have is used, not created twice, and nothing of yours is overwritten. You decide for
        every record before anything is written.
      </p>

      <div className="flex flex-wrap items-center gap-2">
        <input ref={inputRef} type="file" accept=".bublex-share,.enc,application/json,application/octet-stream" className="hidden" aria-label="Share file"
          onChange={(e) => choose(e.target.files?.[0] ?? null)} />
        <button type="button" disabled={importing} onClick={() => inputRef.current?.click()} className={`btn ${file ? 'btn-secondary' : 'btn-primary'} inline-flex items-center gap-1.5`}>
          <FileUp className="w-4 h-4" /> {file ? 'Choose another file' : 'Choose a file'}
        </button>
        {file && (
          <span className="inline-flex items-center gap-1.5 text-sm text-apple-gray-700 min-w-0">
            {passphrase && <Lock className="w-3.5 h-3.5 text-apple-gray-500" />}
            <span className="truncate">{file.name}</span>
            {preview?.file.exported_at && <span className="text-xs text-apple-gray-500">from {formatBundleDate(preview.file.exported_at)}</span>}
            <button type="button" disabled={importing} onClick={() => choose(null)} aria-label="Remove the file" className="p-1 rounded text-apple-gray-400 hover:text-apple-gray-800">
              <X className="w-3.5 h-3.5" />
            </button>
          </span>
        )}
      </div>

      {askPassphrase && (
        <form
          className="mt-3 flex flex-wrap items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            setPassphrase(typed);
          }}
        >
          <label className="flex-1 min-w-[14rem] text-sm text-apple-gray-700">
            {askPassphrase === 'wrong' ? 'That passphrase did not open the file. Try again.' : 'This file is encrypted. Enter its passphrase.'}
            <input type="password" autoComplete="off" value={typed} onChange={(e) => setTyped(e.target.value)} aria-label="Passphrase of the file"
              className="mt-1 w-full px-3 py-2 text-sm rounded-lg border border-apple-gray-300 bg-surface" />
          </label>
          <button type="submit" className="btn btn-primary" disabled={!typed}>Open</button>
        </form>
      )}
      {file && !preview && !error && !askPassphrase && <div className="mt-3"><AiBubbles variant="field" label="Reading the file" /></div>}

      {preview && !result && (
        <div className="mt-4 space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <Segmented<ShareKind>
              value={kind}
              onChange={(k) => {
                setKind(k);
                setQuery('');
              }}
              options={kinds.map((k) => ({ value: k, label: KIND_TITLE[k], count: records.filter((r) => r.kind === k).length }))}
            />
            <span className="text-xs text-apple-gray-500">{actionText(preview.summary, [kind])}</span>
            <span className="flex-1" />
            <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search" aria-label="Search in the file"
              className="px-2 py-1 text-sm rounded-lg border border-apple-gray-300 bg-surface w-40" />
          </div>
          <div className="flex flex-wrap items-center gap-2 text-xs text-apple-gray-600">
            <span>For the {shown.length} shown:</span>
            <button type="button" className="btn btn-secondary text-xs" disabled={!shown.length}
              onClick={() => setOptions((o) => (skipAll
                ? { ...o, decisions: Object.fromEntries(Object.entries(o.decisions).filter(([ref]) => !shown.some((r) => r.ref === ref))) }
                : shown.reduce((next, r) => withDecision(next, r.ref, 'skip'), o)))}>
              {skipAll ? 'Back to the proposal' : 'Skip all'}
            </button>
            {kind !== 'groups' && (
              <BxSelect value="" aria-label={`Add all shown to ${linkWord}`} className={selectClass} onChange={(e) => addLink(shown.filter((r) => actionValue(r, options) !== 'skip'), e.target.value)}>
                <option value="">Add all to {linkWord}…</option>
                {linkOptions}
              </BxSelect>
            )}
          </div>

          <div className="rounded-lg border border-apple-gray-200 overflow-hidden">
            <table className="w-full table-fixed text-sm">
              <thead className="bg-apple-gray-50 text-xs text-apple-gray-500">
                <tr>
                  <th className="text-left font-medium px-3 py-1.5">In the file</th>
                  <th className="text-left font-medium px-3 py-1.5">What happens</th>
                  {kind !== 'groups' && <th className="text-left font-medium px-3 py-1.5">{KIND_TITLE[other]}</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-apple-gray-100">
                {paged.visible.map((r) => {
                  const value = actionValue(r, options);
                  const nameClass = r.kind === 'accounts' ? ACCOUNT_NAME_CLASS : '';
                  const offered = new Set(r.candidates.map((c) => c.id));
                  const rest = mine[r.kind].filter((m) => !offered.has(m.id));
                  if (r.target && !offered.has(r.target.id) && !rest.some((m) => m.id === r.target?.id)) rest.unshift(r.target);
                  return (
                    <tr key={r.ref} className={`align-top ${value === 'skip' ? 'opacity-60' : ''}`}>
                      <td className="px-3 py-2">
                        <div className={`text-apple-gray-900 break-words ${nameClass}`}>{r.name}</div>
                        {r.detail && <div className="text-xs text-apple-gray-500 break-words">{r.detail}</div>}
                      </td>
                      <td className="px-3 py-2">
                        <BxSelect value={value} aria-label={`What happens with ${label(r.name, r.kind)}`} className={selectClass}
                          onChange={(e) => setOptions((o) => withDecision(o, r.ref, e.target.value))}>
                          <option value="create">Create as new</option>
                          <option value="skip">Do not import</option>
                          {r.candidates.length > 0 && (
                            <optgroup label="Same or similar here">
                              {r.candidates.map((c) => (
                                <option key={c.id} value={`use:${c.id}`}>
                                  {`Use ${label(c.name, r.kind)} (${c.reason}${c.archived ? ', archived' : ''})${c.detail ? ` · ${c.detail}` : ''}`}
                                </option>
                              ))}
                            </optgroup>
                          )}
                          <optgroup label="Use another one">
                            {rest.map((m) => <option key={m.id} value={`use:${m.id}`}>{`Use ${label(m.name, r.kind)}`}</option>)}
                          </optgroup>
                        </BxSelect>
                        {value === 'create' && r.new_name && r.new_name !== r.name && (
                          <div className="mt-1 text-xs text-apple-gray-500">Name taken, new name: <span className={nameClass}>{r.new_name}</span></div>
                        )}
                        {value.startsWith('use') && r.fills.length > 0 && (
                          <div className="mt-1 text-xs text-apple-gray-500">Fills empty: {r.fills.join(', ').replace(/_/g, ' ')}</div>
                        )}
                      </td>
                      {kind !== 'groups' && (
                        <td className="px-3 py-2">
                          {value !== 'skip' && (
                            <div className="flex flex-wrap items-center gap-1">
                              {linksOf(r, options).map((l) => (
                                <span key={l} className="inline-flex items-center gap-1 rounded-full bg-apple-gray-100 px-2 py-0.5 text-xs text-apple-gray-700">
                                  <span className={other === 'accounts' ? ACCOUNT_NAME_CLASS : ''}>{linkName(l, r)}</span>
                                  <button type="button" aria-label={`Remove ${label(linkName(l, r), other)} from ${label(r.name, r.kind)}`}
                                    onClick={() => setOptions((o) => withLink(o, [r], l, false))} className="text-apple-gray-400 hover:text-apple-gray-800">
                                    <X className="w-3 h-3" />
                                  </button>
                                </span>
                              ))}
                              <BxSelect value="" aria-label={`Add ${label(r.name, r.kind)} to ${linkWord}`} className={selectClass} onChange={(e) => addLink([r], e.target.value)}>
                                <option value="">Add {linkWord}…</option>
                                {linkOptions}
                              </BxSelect>
                            </div>
                          )}
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <ShowMore paged={paged} />

          <label className="flex items-start gap-2 text-sm text-apple-gray-700">
            <input type="checkbox" className="mt-0.5" checked={options.fill_empty} onChange={(e) => setOptions((o) => ({ ...o, fill_empty: e.target.checked }))} />
            <span>Fill empty fields of my records (e-mail, phone, title, ...). Filled ones never change.</span>
          </label>
          {preview.file.full && (
            <label className="flex items-start gap-2 text-sm text-apple-gray-700">
              <input type="checkbox" className="mt-0.5" checked={options.content} onChange={(e) => setOptions((o) => ({ ...o, content: e.target.checked }))} />
              <span>
                Also the notes, activities and opportunities in this file
                {preview.content && (
                  <span className="block text-xs text-apple-gray-500">
                    {Object.entries(preview.content).filter(([, n]) => n.new + n.existing > 0)
                      .map(([section, n]) => `${section.replace(/_/g, ' ')}: ${n.new} new${n.existing ? `, ${n.existing} already here` : ''}`).join(' · ')}
                  </span>
                )}
              </span>
            </label>
          )}
          {preview.new_roles.length > 0 && <p className="text-xs text-apple-gray-500">New roles: {preview.new_roles.join(', ')}</p>}
          {[...preview.file.export_warnings, ...preview.warnings].map((w, i) => (
            <p key={i} className="flex items-start gap-1.5 text-xs text-warning-dark">
              <AlertTriangle className="w-3.5 h-3.5 mt-0.5 flex-shrink-0" /> {w}
            </p>
          ))}
          {preview.blockers.map((b) => <p key={b} className="text-sm text-error-dark" role="alert">{b}</p>)}
        </div>
      )}
      {error && <p className="mt-3 text-sm text-error-dark" role="alert">{error}</p>}
      {preview && !result && (
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <button type="button" className="btn btn-primary" disabled={!upToDate || importing || !!error || preview.blockers.length > 0} onClick={() => void run()}>
            Import
          </button>
          {importing || (!upToDate && !error) ? <AiBubbles /> : <p className="text-sm text-apple-gray-700" role="status">{actionText(preview.summary)}.</p>}
        </div>
      )}

      {result && (
        <div className="mt-4 space-y-2" role="status">
          <p className="flex items-center gap-2 text-sm font-medium text-success-dark"><Check className="w-5 h-5" /> Imported: {actionText(result.summary)}.</p>
          <ul className="list-disc pl-5 text-sm text-apple-gray-700 space-y-0.5">
            {SHARE_KINDS.filter((k) => result.summary[k].create > 0).map((k) => <li key={k}>{countText(k, result.summary[k].create)} created</li>)}
            {result.links_added.people + result.links_added.customers > 0 && <li>{result.links_added.people + result.links_added.customers} links from people and contacts to accounts</li>}
            {result.links_added.accounts > 0 && <li>{result.links_added.accounts} links from accounts to groups</li>}
            {result.content?.map((c) => (
              <li key={c.account_id}><span className={ACCOUNT_NAME_CLASS}>{c.account_name}</span>: {c.created.notes ?? 0} notes and {c.created.activities ?? 0} activities added</li>
            ))}
          </ul>
          {result.warnings.map((w, i) => <p key={i} className="text-xs text-warning-dark">{w}</p>)}
          <button type="button" className="btn btn-secondary text-sm" onClick={() => choose(null)}>Import another file</button>
        </div>
      )}
    </div>
  );
}
