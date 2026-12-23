import { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, Download, Search, Share2 } from 'lucide-react';
import { exportShare, getAccounts, getClusters, getCustomers, getPersons, previewShareExport } from '../../../services/api';
import type { ShareExportRequest, ShareExportSummary, ShareKind } from '../../../types';
import { checkPassphrase } from '../../../utils/accountExport';
import { ACCOUNT_NAME_CLASS } from '../../../utils/account/accountMask';
import { getErrorMessage } from '../../../utils/errorHandler';
import { KIND_TITLE, SHARE_KINDS, countsText, exportSelection, searchRecords } from '../../../utils/share/share';
import AiBubbles from '../../common/AiBubbles';
import { showToast } from '../../common/Toast';
import { Segmented } from '../../account-page/ui';
import { PassphraseFields } from '../../account-export/PassphraseFields';
import { saveBlob } from '../../account-export/download';

interface Item {
  id: number;
  name: string;
  detail: string;
}
type Lists = Record<ShareKind, Item[]>;
type Picked = Record<ShareKind, Set<number>>;

const nothing = (): Picked => ({ groups: new Set(), accounts: new Set(), people: new Set(), customers: new Set() });
const line = (...parts: Array<string | null | undefined>) => parts.filter(Boolean).join(' · ');

async function loadLists(personal: boolean): Promise<Lists> {
  const [groups, accounts, people, customers] = await Promise.all([getClusters(), getAccounts({ exclude_personal: !personal }), getPersons(), getCustomers()]);
  const names = (list?: Array<{ name: string }>) => list?.map((a) => a.name).join(', ');
  const byName = (list: Item[]) => list.sort((a, b) => a.name.localeCompare(b.name));
  return {
    groups: byName(groups.map((g) => ({ id: g.id, name: g.name, detail: g.description ?? '' }))),
    accounts: byName(accounts.map((a) => ({ id: a.id, name: a.name, detail: line(a.regional_zuordnung, a.location_city) }))),
    people: byName(people.map((p) => ({ id: p.id, name: p.name, detail: line(p.role?.name ?? p.role_type, p.title, names(p.accounts)) }))),
    customers: byName(customers.map((c) => ({ id: c.id, name: c.name, detail: line(c.title, names(c.accounts)) }))),
  };
}

/** Choose groups, accounts, people and customer contacts and download them as one file for a colleague. */
export function ShareExportCard({ fullEnabled }: { fullEnabled: boolean }) {
  const [lists, setLists] = useState<Lists | null>(null);
  const [picked, setPicked] = useState<Picked>(nothing);
  const [kind, setKind] = useState<ShareKind>('accounts');
  const [query, setQuery] = useState('');
  const [linked, setLinked] = useState(true);
  const [personal, setPersonal] = useState(false);
  const [wantFull, setWantFull] = useState(false);
  const [sensitive, setSensitive] = useState(false);
  const [attachments, setAttachments] = useState(true);
  const [encrypt, setEncrypt] = useState(false);
  const [passphrase, setPassphrase] = useState('');
  const [confirm, setConfirm] = useState('');
  const [summary, setSummary] = useState<ShareExportSummary | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let current = true;
    loadLists(personal)
      .then((loaded) => current && setLists(loaded))
      .catch((e) => current && setError(getErrorMessage(e)));
    return () => {
      current = false;
    };
  }, [personal]);

  const full = wantFull && fullEnabled;
  const request = useMemo<ShareExportRequest | null>(() => {
    const selection = lists ? exportSelection(picked, lists) : {};
    if (!Object.keys(selection).length) return null;
    return { ...selection, include_linked: linked || full, include_personal: personal, full, include_sensitive: full && encrypt && sensitive, include_attachments: attachments };
  }, [lists, picked, linked, personal, full, encrypt, sensitive, attachments]);

  useEffect(() => {
    setError('');
    if (!request) {
      setSummary(null);
      return;
    }
    const abort = new AbortController();
    const timer = setTimeout(() => {
      previewShareExport(request, abort.signal)
        .then(setSummary)
        .catch((e) => {
          if (abort.signal.aborted) return;
          setSummary(null);
          setError(getErrorMessage(e));
        });
    }, 250);
    return () => {
      clearTimeout(timer);
      abort.abort();
    };
  }, [request]);

  const pickAll = () => lists && setPicked(Object.fromEntries(SHARE_KINDS.map((k) => [k, new Set(lists[k].map((r) => r.id))])) as Picked);
  const setTicks = (ids: number[], on: boolean) =>
    setPicked((p) => {
      const next = new Set(p[kind]);
      ids.forEach((id) => (on ? next.add(id) : next.delete(id)));
      return { ...p, [kind]: next };
    });

  const download = async () => {
    if (!request) return;
    setBusy(true);
    setError('');
    try {
      const { blob, filename } = await exportShare(encrypt ? { ...request, passphrase } : request);
      saveBlob(blob, filename);
      setPassphrase('');
      setConfirm('');
      showToast(`${filename} was downloaded.`, 'success');
    } catch (e) {
      setError(getErrorMessage(e));
    }
    setBusy(false);
  };

  const shown = lists ? searchRecords(lists[kind], query) : [];
  const ready = !!request && !!summary && !!countsText(summary.counts) && !busy && (!encrypt || checkPassphrase(passphrase, confirm).ok);
  const check = 'flex items-start gap-2 text-sm text-apple-gray-700';

  return (
    <div className="bg-surface rounded-xl shadow-sm border border-apple-gray-200 p-5 bz-card">
      <h3 id="sc-share-export" className="text-base font-semibold text-apple-gray-900 mb-1 flex items-center gap-2 bz-h3">
        <Share2 className="w-4 h-4" /> Share with a colleague
      </h3>
      <p className="text-sm text-apple-gray-600 mb-3">
        Put groups, accounts, people and customer contacts into one file, so a colleague does not have to type them again. Notes and activities stay
        here unless you add them below.
      </p>

      <div className="flex flex-wrap items-center gap-2 mb-2">
        <Segmented<ShareKind>
          value={kind}
          onChange={(k) => {
            setKind(k);
            setQuery('');
          }}
          options={SHARE_KINDS.map((k) => ({ value: k, label: KIND_TITLE[k], count: picked[k].size || undefined }))}
        />
        <span className="flex-1" />
        <button type="button" className="btn btn-secondary text-sm" disabled={!lists} onClick={pickAll}>Select everything</button>
        <button type="button" className="btn btn-secondary text-sm" disabled={!request} onClick={() => setPicked(nothing())}>Clear</button>
      </div>

      {lists === null && !error ? (
        <AiBubbles variant="field" label="Loading your records" />
      ) : (
        <div className="rounded-lg border border-apple-gray-200">
          <div className="flex items-center gap-2 px-3 py-2 border-b border-apple-gray-200">
            <Search className="w-4 h-4 text-apple-gray-400" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={`Search ${KIND_TITLE[kind].toLowerCase()}`}
              aria-label={`Search ${KIND_TITLE[kind].toLowerCase()}`}
              className="flex-1 min-w-0 text-sm bg-transparent focus:outline-none"
            />
            <label className="flex items-center gap-2 text-xs text-apple-gray-600">
              <input
                type="checkbox"
                checked={shown.length > 0 && shown.every((r) => picked[kind].has(r.id))}
                disabled={!shown.length}
                onChange={(e) => setTicks(shown.map((r) => r.id), e.target.checked)}
              />
              All {shown.length}
            </label>
          </div>
          <ul className="max-h-60 overflow-y-auto py-1">
            {shown.map((r) => (
              <li key={r.id}>
                <label className="flex items-center gap-2 px-3 py-1.5 text-sm cursor-pointer hover:bg-apple-gray-50">
                  <input type="checkbox" checked={picked[kind].has(r.id)} onChange={(e) => setTicks([r.id], e.target.checked)} />
                  <span className={`text-apple-gray-900 ${kind === 'accounts' ? ACCOUNT_NAME_CLASS : ''}`}>{r.name}</span>
                  <span className="min-w-0 truncate text-xs text-apple-gray-500">{r.detail}</span>
                </label>
              </li>
            ))}
            {!shown.length && <li className="px-3 py-2 text-sm text-apple-gray-500">{query ? 'No match.' : 'Nothing here yet.'}</li>}
          </ul>
        </div>
      )}

      <div className="mt-3 grid gap-2 sm:grid-cols-2">
        <label className={check}>
          <input type="checkbox" className="mt-0.5" checked={linked || full} disabled={full} onChange={(e) => setLinked(e.target.checked)} />
          <span>Also what belongs to them: the accounts of a group or person, the team, contacts and groups of an account</span>
        </label>
        <label className={check}>
          <input type="checkbox" className="mt-0.5" checked={personal} onChange={(e) => setPersonal(e.target.checked)} />
          <span>Include personal accounts</span>
        </label>
        <label className={check}>
          <input type="checkbox" className="mt-0.5" checked={full} disabled={!fullEnabled} onChange={(e) => setWantFull(e.target.checked)} />
          <span>
            Everything, 1:1: with notes, activities, opportunities, versions and all links
            {!fullEnabled && <span className="block text-xs text-apple-gray-500">Needs &quot;Account export and import&quot; (Settings, Admin, Features).</span>}
          </span>
        </label>
        <label className={check}>
          <input type="checkbox" className="mt-0.5" checked={encrypt} onChange={(e) => setEncrypt(e.target.checked)} />
          <span>Encrypt the file with a passphrase</span>
        </label>
        {full && (
          <>
            <label className={check}>
              <input type="checkbox" className="mt-0.5" checked={attachments} onChange={(e) => setAttachments(e.target.checked)} />
              <span>With attachments (up to 25 MB each)</span>
            </label>
            <label className={check}>
              <input type="checkbox" className="mt-0.5" checked={encrypt && sensitive} disabled={!encrypt} onChange={(e) => setSensitive(e.target.checked)} />
              <span>With the content of sensitive notes (encrypted files only)</span>
            </label>
          </>
        )}
      </div>
      {encrypt && (
        <div className="mt-3">
          <PassphraseFields passphrase={passphrase} confirm={confirm} onPassphrase={setPassphrase} onConfirm={setConfirm} />
        </div>
      )}

      {summary?.warnings.map((w) => (
        <p key={w} className="mt-2 flex items-start gap-1.5 text-xs text-warning-dark">
          <AlertTriangle className="w-3.5 h-3.5 mt-0.5 flex-shrink-0" /> {w}
        </p>
      ))}
      {error && <p className="mt-3 text-sm text-error-dark" role="alert">{error}</p>}
      <div className="mt-3 flex flex-wrap items-center gap-3">
        <button type="button" className="btn btn-primary inline-flex items-center gap-1.5" disabled={!ready} onClick={() => void download()}>
          <Download className="w-4 h-4" /> Download the file
        </button>
        {busy ? (
          <AiBubbles />
        ) : (
          <p className="text-sm text-apple-gray-700" role="status">
            {request && summary
              ? `In the file: ${countsText(summary.counts) || 'nothing'}${
                  summary.content ? `, with ${summary.content.notes} notes and ${summary.content.activities} activities (about ${summary.content.size_mb} MB)` : ''
                }.`
              : 'Tick at least one record.'}
          </p>
        )}
      </div>
    </div>
  );
}
