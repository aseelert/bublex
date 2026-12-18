/**
 * Settings -> Archive: everything that was archived (accounts, people, customer contacts, clusters),
 * with Restore and permanent delete. For an archived account you can also remove just its content
 * (notes, activities, opportunities, files) and keep the account with its team and contacts.
 */
import AiBubbles from '../../common/AiBubbles';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Archive, ArchiveRestore, Search, Trash2, Eraser } from 'lucide-react';
import {
  deleteCluster, deleteCustomer, deletePerson, getArchive, restoreEntity,
  type ArchiveKind, type ArchiveOverview,
} from '../../../services/api';
import { SectionHeader } from './SectionHeader';
import AccountLifecycleDialog from '../../account-page/AccountLifecycleDialog';
import ModalDialog from '../../common/ModalDialog';
import { showToast } from '../../common/Toast';
import { deleteNote, unarchiveNote } from '../../../services/api/notes.api';
import { deleteActionItem, unarchiveActionItem } from '../../../services/api/action-items.api';
import { Link } from 'react-router-dom';
import { ACCOUNT_NAME_CLASS, maskAccountText } from '../../../utils/account/accountMask';
import { contentSummary, formatArchiveDate } from '../../../utils/account/archivePlan';
import { KIND_LABEL } from '../../archive/archiveWithUndo';

interface ArchiveSectionProps {
  /** Called after something was restored or deleted, so the parent can reload its lists. */
  onChanged?: () => void;
}

type Row = { kind: ArchiveKind; id: number; name: string; archived_at: string; sub?: string };

export function ArchiveSection({ onChanged }: ArchiveSectionProps) {
  const [data, setData] = useState<ArchiveOverview | null>(null);
  const [error, setError] = useState('');
  const [query, setQuery] = useState('');
  const [busyKey, setBusyKey] = useState('');
  const [lifecycle, setLifecycle] = useState<{ id: number; name: string } | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<Row | null>(null);
  const [confirmNoteDelete, setConfirmNoteDelete] = useState<{ id: number; title: string } | null>(null);
  const [confirmActDelete, setConfirmActDelete] = useState<{ id: number; title: string } | null>(null);

  const load = useCallback(async () => {
    try {
      setData(await getArchive());
      setError('');
    } catch (e) {
      console.error('Archive load failed', e);
      setError('Could not load the archive.');
    }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const changed = useCallback(async () => { await load(); onChanged?.(); }, [load, onChanged]);

  const restore = async (row: Row) => {
    const key = `${row.kind}-${row.id}`;
    setBusyKey(key);
    try {
      await restoreEntity(row.kind, row.id);
      showToast(`${KIND_LABEL[row.kind]} “${row.kind === 'account' ? maskAccountText(row.name) : row.name}” restored.`, 'success');
      await changed();
    } catch {
      showToast('Could not restore. Try again.', 'error');
    }
    setBusyKey('');
  };

  const doDelete = async () => {
    const row = confirmDelete;
    if (!row) return;
    setConfirmDelete(null);
    setBusyKey(`${row.kind}-${row.id}`);
    try {
      if (row.kind === 'person') await deletePerson(row.id);
      else if (row.kind === 'customer') await deleteCustomer(row.id);
      else if (row.kind === 'cluster') await deleteCluster(row.id);
      showToast(`${KIND_LABEL[row.kind]} deleted permanently.`, 'success');
      await changed();
    } catch {
      showToast('Could not delete. Try again.', 'error');
    }
    setBusyKey('');
  };

  // Archived notes: Restore = unarchive, Delete permanently = the normal note delete
  const restoreNote = async (id: number, title: string) => {
    setBusyKey(`note-${id}`);
    try { await unarchiveNote(id); showToast(`Note “${title}” restored.`, 'success'); await changed(); }
    catch { showToast('Could not restore the note. Try again.', 'error'); }
    setBusyKey('');
  };
  const doDeleteNote = async () => {
    const n = confirmNoteDelete;
    if (!n) return;
    setConfirmNoteDelete(null);
    setBusyKey(`note-${n.id}`);
    try { await deleteNote(n.id); showToast('Note deleted permanently.', 'success'); await changed(); }
    catch { showToast('Could not delete the note. Try again.', 'error'); }
    setBusyKey('');
  };

  // Archived activities: Restore = unarchive, Delete permanently = the normal activity delete
  const restoreActivity = async (id: number, title: string) => {
    setBusyKey(`act-${id}`);
    try { await unarchiveActionItem(id); showToast(`Activity “${title}” restored.`, 'success'); await changed(); }
    catch { showToast('Could not restore the activity. Try again.', 'error'); }
    setBusyKey('');
  };
  const doDeleteActivity = async () => {
    const a = confirmActDelete;
    if (!a) return;
    setConfirmActDelete(null);
    setBusyKey(`act-${a.id}`);
    try { await deleteActionItem(a.id); showToast('Activity deleted permanently.', 'success'); await changed(); }
    catch { showToast('Could not delete the activity. Try again.', 'error'); }
    setBusyKey('');
  };

  const q = query.trim().toLowerCase();
  const match = (name: string) => !q || name.toLowerCase().includes(q);

  const groups = useMemo(() => {
    if (!data) return null;
    const accounts = data.accounts.filter((a) => match(a.name));
    const rows = (kind: ArchiveKind, list: Array<{ id: number; name: string; archived_at: string; accounts?: number }>): Row[] =>
      list.filter((x) => match(x.name)).map((x) => ({
        kind, id: x.id, name: x.name, archived_at: x.archived_at,
        sub: kind === 'cluster' && typeof x.accounts === 'number' ? `${x.accounts} account${x.accounts === 1 ? '' : 's'}` : undefined,
      }));
    return {
      accounts,
      persons: rows('person', data.persons),
      customers: rows('customer', data.customers),
      clusters: rows('cluster', data.clusters),
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, q]);

  const notes = (data?.notes ?? []).filter((n) => !q || n.title.toLowerCase().includes(q) || n.account_name.toLowerCase().includes(q));
  const activities = (data?.activities ?? []).filter((a) => !q || a.title.toLowerCase().includes(q) || (a.account_name ?? '').toLowerCase().includes(q));
  const total = data ? data.accounts.length + data.persons.length + data.customers.length + data.clusters.length + (data.notes?.length ?? 0) + (data.activities?.length ?? 0) : 0;

  const simpleGroup = (title: string, rows: Row[]) => rows.length === 0 ? null : (
    <div className="arc-group" key={title}>
      <h3>{title} <span className="bx-count">{rows.length}</span></h3>
      <div className="arc-list">
        {rows.map((r) => (
          <div key={`${r.kind}-${r.id}`} className="arc-row">
            <div className="arc-main">
              <div className="arc-name">{r.name}</div>
              <div className="arc-sub">Archived {formatArchiveDate(r.archived_at)}{r.sub ? ` · ${r.sub}` : ''}</div>
            </div>
            <div className="arc-btns">
              <button type="button" className="alc-btn alc-btn-pri" disabled={busyKey === `${r.kind}-${r.id}`} onClick={() => void restore(r)}>
                <ArchiveRestore className="w-4 h-4" /> Restore
              </button>
              <button type="button" className="alc-btn" disabled={busyKey === `${r.kind}-${r.id}`} onClick={() => setConfirmDelete(r)}>
                <Trash2 className="w-4 h-4" /> Delete permanently
              </button>
            </div>
          </div>
        ))}
      </div>
    </div>
  );

  return (
    <div className="space-y-6">
      <SectionHeader
        title={`Archive${data ? ` (${total})` : ''}`}
        description="Archived accounts, notes, activities, people, customer contacts and groups. They are hidden everywhere else but nothing is lost: restore brings them back exactly as they were."
      />

      <div className="arc-search">
        <Search className="w-4 h-4" />
        <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search the archive..." aria-label="Search the archive" />
      </div>

      {error && <div className="alc-msg alc-msg-err" role="alert">{error}</div>}
      {!data && !error && <div className="arc-empty"><AiBubbles variant="field" label="Loading the archive…" /></div>}

      {data && total === 0 && (
        <div className="arc-list"><div className="arc-empty">
          <Archive className="w-6 h-6 mx-auto mb-2" />
          Nothing is archived. Use Archive instead of Delete on an account, person, customer or group and it will show up here.
        </div></div>
      )}
      {data && total > 0 && groups && groups.accounts.length + groups.persons.length + groups.customers.length + groups.clusters.length + notes.length + activities.length === 0 && (
        <div className="arc-list"><div className="arc-empty">Nothing in the archive matches “{query}”.</div></div>
      )}

      {groups && groups.accounts.length > 0 && (
        <div className="arc-group">
          <h3 id="sc-archived-accounts">Accounts <span className="bx-count">{groups.accounts.length}</span></h3>
          <div className="arc-list">
            {groups.accounts.map((a) => (
              <div key={a.id} className="arc-row">
                <div className="arc-main">
                  <div className={`arc-name ${ACCOUNT_NAME_CLASS}`}>{a.name}</div>
                  <div className="arc-sub">Archived {formatArchiveDate(a.archived_at)} · {contentSummary(a.counts)}</div>
                </div>
                <div className="arc-btns">
                  <button type="button" className="alc-btn alc-btn-pri" disabled={busyKey === `account-${a.id}`}
                    onClick={() => void restore({ kind: 'account', id: a.id, name: a.name, archived_at: a.archived_at })}>
                    <ArchiveRestore className="w-4 h-4" /> Restore
                  </button>
                  <button type="button" className="alc-btn" onClick={() => setLifecycle({ id: a.id, name: a.name })}>
                    <Eraser className="w-4 h-4" /> Remove content…
                  </button>
                  <button type="button" className="alc-btn" onClick={() => setLifecycle({ id: a.id, name: a.name })}>
                    <Trash2 className="w-4 h-4" /> Delete permanently…
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
      {groups && simpleGroup('People (internal team)', groups.persons)}
      {groups && simpleGroup('Customer contacts', groups.customers)}
      {groups && simpleGroup('Clusters / groups', groups.clusters)}
      {notes.length > 0 && (
        <div className="arc-group">
          <h3 id="sc-archived-notes">Notes <span className="bx-count">{notes.length}</span></h3>
          <div className="arc-list">
            {notes.map((n) => (
              <div key={`note-${n.id}`} className="arc-row">
                <div className="arc-main">
                  <div className="arc-name"><Link to={`/?account=${n.account_id}&note=${n.id}`}>#{n.id} {n.title}</Link></div>
                  <div className="arc-sub"><span className={ACCOUNT_NAME_CLASS}>{n.account_name}</span> · archived or changed {formatArchiveDate(n.archived_at)}{n.is_sensitive ? ' · sensitive' : ''}</div>
                </div>
                <div className="arc-btns">
                  <button type="button" className="alc-btn alc-btn-pri" disabled={busyKey === `note-${n.id}`} onClick={() => void restoreNote(n.id, n.title)}>
                    <ArchiveRestore className="w-4 h-4" /> Restore
                  </button>
                  <button type="button" className="alc-btn" disabled={busyKey === `note-${n.id}`} onClick={() => setConfirmNoteDelete({ id: n.id, title: n.title })}>
                    <Trash2 className="w-4 h-4" /> Delete permanently
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
      {activities.length > 0 && (
        <div className="arc-group">
          <h3 id="sc-archived-activities">Activities <span className="bx-count">{activities.length}</span></h3>
          <div className="arc-list">
            {activities.map((a) => (
              <div key={`act-${a.id}`} className="arc-row">
                <div className="arc-main">
                  <div className="arc-name">{a.title}</div>
                  <div className="arc-sub">
                    {a.account_name ? <span className={ACCOUNT_NAME_CLASS}>{a.account_name}</span> : 'No account'}
                    {a.archived_at ? ` · archived ${formatArchiveDate(a.archived_at)}` : ''}{a.archived_by === 'auto' ? ' automatically (done for a while)' : ''}
                  </div>
                </div>
                <div className="arc-btns">
                  <button type="button" className="alc-btn alc-btn-pri" disabled={busyKey === `act-${a.id}`} onClick={() => void restoreActivity(a.id, a.title)}>
                    <ArchiveRestore className="w-4 h-4" /> Restore
                  </button>
                  <button type="button" className="alc-btn" disabled={busyKey === `act-${a.id}`} onClick={() => setConfirmActDelete({ id: a.id, title: a.title })}>
                    <Trash2 className="w-4 h-4" /> Delete permanently
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
      {confirmActDelete && (
        <ModalDialog
          title={`Delete activity “${confirmActDelete.title}” permanently?`}
          message="The activity and its links to notes, people and opportunities are deleted for good. This cannot be undone. Restore is only possible while it is archived."
          confirmLabel="Delete permanently"
          cancelLabel="Cancel"
          onConfirm={() => void doDeleteActivity()}
          onCancel={() => setConfirmActDelete(null)}
        />
      )}
      {confirmNoteDelete && (
        <ModalDialog
          title={`Delete note “${confirmNoteDelete.title}” permanently?`}
          message="The note, its versions and its files are deleted for good. This cannot be undone. Restore is only possible while it is archived."
          confirmLabel="Delete permanently"
          cancelLabel="Cancel"
          onConfirm={() => void doDeleteNote()}
          onCancel={() => setConfirmNoteDelete(null)}
        />
      )}

      {lifecycle && (
        <AccountLifecycleDialog
          accountId={lifecycle.id}
          accountName={lifecycle.name}
          onClose={() => setLifecycle(null)}
          onChanged={changed}
        />
      )}
      {confirmDelete && (
        <ModalDialog
          title={`Delete ${confirmDelete.name} permanently?`}
          message={`${confirmDelete.name} will be deleted for good${confirmDelete.kind === 'cluster' ? '; its accounts stay but lose the group' : ' and removed from every note and activity'}. This cannot be undone. Restore is only possible while it is archived.`}
          confirmLabel="Delete permanently"
          cancelLabel="Cancel"
          onConfirm={() => void doDelete()}
          onCancel={() => setConfirmDelete(null)}
        />
      )}
    </div>
  );
}

export default ArchiveSection;
