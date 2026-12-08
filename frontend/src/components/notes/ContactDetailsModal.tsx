import { useEffect, useState } from 'react';
import { X, Pencil, Trash2, Archive, ArchiveRestore } from 'lucide-react';
import { archiveWithUndo } from '../archive/archiveWithUndo';
import { restoreEntity } from '../../services/api/archive.api';
import { useEscapeClose } from '../../hooks/useDialogClose';
import { updatePerson, deletePerson } from '../../services/api/persons.api';
import { getRoles } from '../../services/api/roles.api';
import type { Role } from '../../types';
import { updateCustomer, deleteCustomer } from '../../services/api/customers.api';
import BxSelect from '../common/BxSelect';

export interface ContactEntity {
  kind: 'person' | 'customer';
  id: number;
  name: string;
  title?: string | null;
  email?: string | null;
  phone?: string | null;
  address?: string | null;
  /** Person only: current role id (null = no role). */
  roleId?: number | null;
  /** Read-only context line, e.g. the person's role. */
  context?: string;
  /** True while the person or customer is archived (still shown on old notes, greyed). */
  archived?: boolean;
}

interface Props {
  contact: ContactEntity;
  onClose: () => void;
  /** Called after a save or delete so the caller can reload the note. */
  onChanged: () => void;
}

const FIELDS = ['title', 'email', 'phone', 'address'] as const;
const LABEL: Record<(typeof FIELDS)[number], string> = { title: 'Title', email: 'Email', phone: 'Phone', address: 'Address' };

/** Details of a team member or customer contact, with edit and delete. */
export default function ContactDetailsModal({ contact, onClose, onChanged }: Props) {
  useEscapeClose(onClose);
  const [editing, setEditing] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [form, setForm] = useState({
    name: contact.name, title: contact.title ?? '', email: contact.email ?? '', phone: contact.phone ?? '', address: contact.address ?? '',
  });
  const [roles, setRoles] = useState<Role[]>([]);
  const [roleId, setRoleId] = useState<number | ''>(contact.roleId ?? '');
  useEffect(() => {
    if (contact.kind === 'person') getRoles().then(setRoles).catch(() => {});
  }, [contact.kind]);
  const noun = contact.kind === 'person' ? 'team member' : 'customer contact';

  const save = async () => {
    if (!form.name.trim()) { setError('Name is required.'); return; }
    setBusy(true); setError('');
    const body = {
      name: form.name.trim(),
      title: form.title.trim() || null, email: form.email.trim() || null,
      phone: form.phone.trim() || null, address: form.address.trim() || null,
    };
    try {
      if (contact.kind === 'person') await updatePerson(contact.id, { ...body, role_id: roleId === '' ? null : roleId } as never);
      else await updateCustomer(contact.id, body as never);
      onChanged(); onClose();
    } catch { setError('Could not save.'); setBusy(false); }
  };

  const archive = async () => {
    setBusy(true); setError('');
    const ok = await archiveWithUndo(contact.kind, contact.id, contact.name, () => onChanged());
    if (ok) onClose(); else { setError('Could not archive.'); setBusy(false); }
  };

  const restore = async () => {
    setBusy(true); setError('');
    try { await restoreEntity(contact.kind, contact.id); onChanged(); onClose(); } catch { setError('Could not restore.'); setBusy(false); }
  };

  const remove = async () => {
    setBusy(true); setError('');
    try {
      if (contact.kind === 'person') await deletePerson(contact.id); else await deleteCustomer(contact.id);
      onChanged(); onClose();
    } catch { setError('Could not delete.'); setBusy(false); }
  };

  const link = (f: (typeof FIELDS)[number], v: string) =>
    f === 'email' ? `mailto:${v}` : f === 'phone' ? `tel:${v.replace(/\s+/g, '')}` : undefined;

  return (
    <div role="presentation" className="modal-backdrop" onClick={onClose}>
      <div role="presentation" className="modal-content max-w-md" onClick={e => e.stopPropagation()}>
        <div className="flex items-start justify-between gap-4 mb-4">
          <div className="min-w-0">
            <h3 className="text-xl font-semibold text-apple-gray-900 truncate">{contact.name}{contact.archived && <span className="archived-pill">archived</span>}</h3>
            <p className="text-sm text-apple-gray-600">{contact.kind === 'person' ? 'Team member' : 'Customer contact'}{contact.context ? ` · ${contact.context}` : ''}</p>
          </div>
          <button onClick={onClose} className="p-2 hover:bg-apple-gray-100 rounded-lg" aria-label="Close"><X className="w-5 h-5 text-apple-gray-600" /></button>
        </div>

        {editing ? (
          <div className="space-y-2">
            <label className="block text-sm text-apple-gray-600">Name
              <input className="input w-full" value={form.name} onChange={e => setForm({ ...form, name: e.target.value })} autoFocus />
            </label>
            {contact.kind === 'person' && (
              <label className="block text-sm text-apple-gray-600">Role
                <BxSelect className="input w-full" value={roleId} onChange={e => setRoleId(e.target.value ? Number(e.target.value) : '')}>
                  <option value="">No role</option>
                  {roles.map(r => <option key={r.id} value={r.id}>{r.name}</option>)}
                </BxSelect>
              </label>
            )}
            {FIELDS.map(f => (
              <label key={f} className="block text-sm text-apple-gray-600">{LABEL[f]}
                {f === 'address'
                  ? <textarea className="input w-full" rows={2} value={form[f]} onChange={e => setForm({ ...form, [f]: e.target.value })} />
                  : <input className="input w-full" type={f === 'email' ? 'email' : 'text'} value={form[f]} onChange={e => setForm({ ...form, [f]: e.target.value })} />}
              </label>
            ))}
          </div>
        ) : (
          <dl className="space-y-2">
            {FIELDS.map(f => {
              const v = contact[f];
              const href = v ? link(f, v) : undefined;
              return (
                <div key={f} className="grid grid-cols-[6rem_1fr] gap-2 text-sm">
                  <dt className="text-apple-gray-600">{LABEL[f]}</dt>
                  <dd className="text-apple-gray-900 break-words whitespace-pre-wrap">
                    {v ? (href ? <a className="text-blue-600 hover:underline" href={href}>{v}</a> : v) : '—'}
                  </dd>
                </div>
              );
            })}
          </dl>
        )}

        {confirmDelete && (
          <p className="text-sm text-red-700 mt-3">
            Delete this {noun} permanently? Archive is the reversible choice. They are removed from every account, note and activity, not just this note.
          </p>
        )}
        {error && <p className="text-sm text-red-600 mt-2">{error}</p>}

        <div className="flex justify-between gap-3 mt-5">
          {confirmDelete ? (
            <>
              <button className="btn btn-secondary" disabled={busy} onClick={() => setConfirmDelete(false)}>Keep</button>
              <button className="btn btn-primary" style={{ background: '#dc2626' }} disabled={busy} onClick={remove}>Delete permanently</button>
            </>
          ) : editing ? (
            <>
              <button className="btn btn-secondary" disabled={busy} onClick={() => setEditing(false)}>Cancel</button>
              <button className="btn btn-primary" disabled={busy} onClick={save}>{busy ? 'Saving…' : 'Save'}</button>
            </>
          ) : (
            <>
              <span className="flex gap-2">
                {contact.archived
                  ? <button className="btn btn-secondary inline-flex items-center gap-1" disabled={busy} onClick={restore}><ArchiveRestore className="w-4 h-4" />Restore</button>
                  : <button className="btn btn-secondary inline-flex items-center gap-1" disabled={busy} onClick={archive}><Archive className="w-4 h-4" />Archive</button>}
                <button className="btn btn-secondary inline-flex items-center gap-1 text-red-700" onClick={() => setConfirmDelete(true)}><Trash2 className="w-4 h-4" />Delete permanently</button>
              </span>
              <span className="flex gap-3">
                <button className="btn btn-secondary" onClick={onClose}>Close</button>
                <button className="btn btn-primary inline-flex items-center gap-1" onClick={() => setEditing(true)}><Pencil className="w-4 h-4" />Edit</button>
              </span>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
