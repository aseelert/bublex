import { useMemo, useState } from 'react';
import { Check, Contact, Mail, MapPin, Pencil, Phone, Plus, Trash2, UserPlus, X } from 'lucide-react';
import { createCustomer, deleteCustomer, getCustomer, updateAccount, updateCustomer } from '../../services/api';
import type { Account, Customer } from '../../types';
import { Avatar } from '../activities/PersonAvatar';
import ModalDialog from '../common/ModalDialog';
import { archiveWithUndo } from '../archive/archiveWithUndo';
import {
  Card,
  ConfirmRemove,
  EmptyState,
  PickerPopover,
  SearchField,
  ShowMore,
  buttonGhost,
  buttonPrimary,
  inputClass,
  firstPage,
  usePaged,
} from './ui';

interface CustomersCardProps {
  account: Account;
  allCustomers: Customer[];
  onAccountChange: (account: Account) => void;
  onCustomersChanged: () => Promise<void>;
  /** Reload the account after a contact was edited or deleted. */
  onReload: () => Promise<void>;
  onError: (message: string) => void;
}

const SEARCH_FROM = 8;

interface Draft {
  name: string;
  title: string;
  email: string;
  phone: string;
  address: string;
}

const toDraft = (c: Customer): Draft => ({ name: c.name, title: c.title ?? '', email: c.email ?? '', phone: c.phone ?? '', address: c.address ?? '' });

export default function CustomersCard({ account, allCustomers, onAccountChange, onCustomersChanged, onReload, onError }: CustomersCardProps) {
  const contacts = account.assigned_customers ?? [];
  const contactIds = useMemo(() => contacts.map((c) => c.id), [contacts]);
  const [busyId, setBusyId] = useState<number | null>(null);
  const [query, setQuery] = useState('');
  const [form, setForm] = useState({ name: '', title: '', email: '' });
  const [creating, setCreating] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [draft, setDraft] = useState<Draft>({ name: '', title: '', email: '', phone: '', address: '' });
  const [deleteTarget, setDeleteTarget] = useState<{ contact: Customer; otherAccounts: number } | null>(null);

  const available = allCustomers.filter((c) => !contactIds.includes(c.id));

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return q ? contacts.filter((c) => `${c.name} ${c.title ?? ''} ${c.email ?? ''} ${c.phone ?? ''}`.toLowerCase().includes(q)) : contacts;
  }, [contacts, query]);
  const paged = usePaged(filtered, firstPage(10), 20, query);

  const setContacts = async (ids: number[]) => {
    const updated = await updateAccount(account.id, { assigned_customer_ids: ids });
    onAccountChange(updated);
  };

  const run = async (customerId: number, action: () => Promise<void>, failure: string) => {
    setBusyId(customerId);
    try {
      await action();
    } catch (error) {
      console.error(failure, error);
      onError(failure);
    } finally {
      setBusyId(null);
    }
  };

  const startEdit = (contact: Customer) => {
    setEditingId(contact.id);
    setDraft(toDraft(contact));
  };

  const saveEdit = (contact: Customer) => {
    if (!draft.name.trim()) return;
    return run(contact.id, async () => {
      await updateCustomer(contact.id, {
        name: draft.name.trim(),
        title: draft.title.trim() || undefined,
        email: draft.email.trim() || undefined,
        phone: draft.phone.trim() || undefined,
        address: draft.address.trim() || undefined,
      });
      await Promise.all([onReload(), onCustomersChanged()]);
      setEditingId(null);
    }, `Could not save ${contact.name}`);
  };

  const askDelete = async (contact: Customer) => {
    let otherAccounts = 0;
    try {
      const full = await getCustomer(contact.id);
      otherAccounts = (full.accounts ?? []).filter((a) => a.id !== account.id).length;
    } catch {
      /* the dialog still works without the number */
    }
    setDeleteTarget({ contact, otherAccounts });
  };

  const confirmDelete = () => {
    if (!deleteTarget) return;
    const { contact } = deleteTarget;
    setDeleteTarget(null);
    return run(contact.id, async () => {
      await deleteCustomer(contact.id);
      setEditingId(null);
      await Promise.all([onReload(), onCustomersChanged()]);
    }, `Could not delete ${contact.name}`);
  };

  const confirmArchive = () => {
    if (!deleteTarget) return;
    const { contact } = deleteTarget;
    setDeleteTarget(null);
    return run(contact.id, async () => {
      await archiveWithUndo('customer', contact.id, contact.name, () => Promise.all([onReload(), onCustomersChanged()]).then(() => undefined));
      setEditingId(null);
    }, `Could not archive ${contact.name}`);
  };

  const createAndAdd = async (close: () => void) => {
    const name = form.name.trim();
    if (!name) return;
    setCreating(true);
    try {
      const customer = await createCustomer({
        name,
        title: form.title.trim() || undefined,
        email: form.email.trim() || undefined,
      });
      await setContacts([...contactIds, customer.id]);
      await onCustomersChanged();
      setForm({ name: '', title: '', email: '' });
      close();
    } catch (error) {
      console.error('Failed to create customer contact', error);
      onError('Could not create the contact');
    } finally {
      setCreating(false);
    }
  };

  const field = (key: keyof Draft, placeholder: string, icon?: React.ReactNode) => (
    <div className="relative">
      {icon && <span className="absolute left-3 top-1/2 -translate-y-1/2 text-apple-gray-400">{icon}</span>}
      <input
        value={draft[key]}
        onChange={(e) => setDraft({ ...draft, [key]: e.target.value })}
        placeholder={placeholder}
        aria-label={placeholder}
        className={`${inputClass} ${icon ? 'pl-9' : ''}`}
      />
    </div>
  );

  return (
    <Card
      id="customers"
      title="Customer contacts"
      icon={<Contact className="w-4 h-4" />}
      count={contacts.length}
      action={
        <PickerPopover
          placeholder="Search contacts…"
          emptyText="No other contacts available."
          options={available.map((c) => ({
            id: c.id,
            label: c.name,
            hint: [c.title, c.email].filter(Boolean).join(' · ') || undefined,
            leading: <Avatar name={c.name} size="sm" />,
          }))}
          onPick={(id) => run(id, () => setContacts([...contactIds, id]), 'Could not add the contact')}
          trigger={(_open, toggle) => (
            <button onClick={toggle} className={buttonPrimary}>
              <Plus className="w-4 h-4" /> Add contact
            </button>
          )}
          footer={(close) => (
            <div className="space-y-2">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-apple-gray-500 uppercase tracking-wide">
                <UserPlus className="w-3.5 h-3.5" /> New contact
              </div>
              <input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="Full name" className={inputClass} />
              <input value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} placeholder="Title (optional)" className={inputClass} />
              <input
                value={form.email}
                onChange={(e) => setForm({ ...form, email: e.target.value })}
                onKeyDown={(e) => { if (e.key === 'Enter') createAndAdd(close); }}
                placeholder="Email (optional)"
                className={inputClass}
              />
              <button onClick={() => createAndAdd(close)} disabled={!form.name.trim() || creating} className={`${buttonGhost} w-full justify-center`}>
                {creating ? 'Creating…' : 'Create and add'}
              </button>
            </div>
          )}
        />
      }
    >
      {contacts.length > SEARCH_FROM && <SearchField value={query} onChange={setQuery} placeholder={`Search ${contacts.length} contacts…`} className="mb-3" />}

      {contacts.length === 0 ? (
        <EmptyState icon={<Contact className="w-8 h-8" />} text="No customer contacts yet" hint="Add the people you work with on the customer side." />
      ) : filtered.length === 0 ? (
        <p className="py-6 text-center text-sm text-apple-gray-500">No contact matches “{query}”.</p>
      ) : (
        <>
          <ul className="divide-y divide-apple-gray-100 -my-2">
            {paged.visible.map((contact) =>
              editingId === contact.id ? (
                <li key={contact.id} className="py-3">
                  <div className="rounded-xl border border-apple-gray-200 bg-apple-gray-50 p-3 space-y-2">
                    <div className="grid gap-2 sm:grid-cols-2">
                      {field('name', 'Full name')}
                      {field('title', 'Title')}
                      {field('email', 'Email', <Mail className="w-4 h-4" />)}
                      {field('phone', 'Phone', <Phone className="w-4 h-4" />)}
                    </div>
                    {field('address', 'Address', <MapPin className="w-4 h-4" />)}
                    <div className="flex items-center gap-2">
                      <button onClick={() => askDelete(contact)} disabled={busyId === contact.id} title="Archive or delete this contact" className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-medium text-error-dark bg-error-light hover:opacity-90 disabled:opacity-50">
                        <Trash2 className="w-3.5 h-3.5" /> Archive or delete
                      </button>
                      <div className="ml-auto flex items-center gap-2">
                        <button onClick={() => setEditingId(null)} className={buttonGhost}><X className="w-4 h-4" /> Cancel</button>
                        <button onClick={() => saveEdit(contact)} disabled={busyId === contact.id || !draft.name.trim()} className={buttonPrimary}><Check className="w-4 h-4" /> Save</button>
                      </div>
                    </div>
                  </div>
                </li>
              ) : (
                <li key={contact.id} className="flex items-center gap-3 py-2.5">
                  <Avatar name={contact.name} size="md" />
                  <div className="flex-1 min-w-0">
                    <div className="text-sm font-medium text-apple-gray-900 truncate">{contact.name}</div>
                    <div className="flex flex-wrap items-center gap-x-3 text-xs text-apple-gray-500">
                      {contact.title && <span className="truncate">{contact.title}</span>}
                      {contact.email && (
                        <a href={`mailto:${contact.email}`} className="inline-flex items-center gap-1 hover:text-primary truncate">
                          <Mail className="w-3 h-3" /> {contact.email}
                        </a>
                      )}
                      {contact.phone && (
                        <span className="inline-flex items-center gap-1">
                          <Phone className="w-3 h-3" /> {contact.phone}
                        </span>
                      )}
                    </div>
                  </div>
                  <button onClick={() => startEdit(contact)} title={`Edit ${contact.name}`} aria-label={`Edit ${contact.name}`} className="p-1.5 rounded-lg text-apple-gray-400 hover:text-apple-gray-800 hover:bg-apple-gray-100">
                    <Pencil className="w-4 h-4" />
                  </button>
                  <ConfirmRemove
                    label={`Remove ${contact.name} from this account`}
                    busy={busyId === contact.id}
                    onConfirm={() => run(contact.id, () => setContacts(contactIds.filter((id) => id !== contact.id)), 'Could not remove the contact')}
                  />
                </li>
              )
            )}
          </ul>
          <ShowMore paged={paged} noun="more contacts" />
        </>
      )}

      {deleteTarget && (
        <ModalDialog
          title={`Archive ${deleteTarget.contact.name}?`}
          message={`Archive hides ${deleteTarget.contact.name} from pickers and lists${
            deleteTarget.otherAccounts > 0 ? ` on this and ${deleteTarget.otherAccounts} other account${deleteTarget.otherAccounts === 1 ? '' : 's'}` : ''
          }, but keeps the name on existing notes and activities (greyed). You can restore the contact under Settings, Archive. Delete permanently removes them from every note and activity and cannot be undone. To only take them off this account, use the X instead.`}
          confirmLabel="Archive"
          secondaryLabel="Delete permanently"
          onSecondary={confirmDelete}
          cancelLabel="Cancel"
          onConfirm={confirmArchive}
          onCancel={() => setDeleteTarget(null)}
        />
      )}
    </Card>
  );
}
