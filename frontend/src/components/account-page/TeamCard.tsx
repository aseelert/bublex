import { useMemo, useState } from 'react';
import { Check, Pencil, Plus, Trash2, UserPlus, Users, X } from 'lucide-react';
import { createPerson, deletePerson, getPerson, updateAccount, updatePerson } from '../../services/api';
import type { Account, Person, Role } from '../../types';
import { Avatar, getRoleLabel } from '../activities/PersonAvatar';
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
  firstPage,
  inputClass,
  usePaged,
} from './ui';
import BxSelect from '../common/BxSelect';

interface TeamCardProps {
  account: Account;
  allPersons: Person[];
  roles: Role[];
  onAccountChange: (account: Account) => void;
  /** Reload account + people after a change that happened outside the account (e.g. a role). */
  onReload: () => Promise<void>;
  onError: (message: string) => void;
  onPersonsChanged: () => Promise<void>;
}

const SEARCH_FROM = 8;

export default function TeamCard({ account, allPersons, roles, onAccountChange, onReload, onError, onPersonsChanged }: TeamCardProps) {
  const team = account.assigned_persons ?? [];
  const teamIds = useMemo(() => team.map((p) => p.id), [team]);
  const [busyId, setBusyId] = useState<number | null>(null);
  const [query, setQuery] = useState('');
  const [newName, setNewName] = useState('');
  const [newRoleId, setNewRoleId] = useState<number | ''>(roles[0]?.id ?? '');
  const [creating, setCreating] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [nameDraft, setNameDraft] = useState('');
  const [deleteTarget, setDeleteTarget] = useState<{ person: Person; otherAccounts: number } | null>(null);

  const available = allPersons.filter((p) => !teamIds.includes(p.id));

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return q ? team.filter((p) => `${p.name} ${getRoleLabel(p)}`.toLowerCase().includes(q)) : team;
  }, [team, query]);
  const paged = usePaged(filtered, firstPage(12), 20, query);

  const setTeam = async (ids: number[]) => {
    const updated = await updateAccount(account.id, { assigned_person_ids: ids });
    onAccountChange(updated);
  };

  const run = async (personId: number | null, action: () => Promise<void>, failure: string) => {
    setBusyId(personId);
    try {
      await action();
    } catch (error) {
      console.error(failure, error);
      onError(failure);
    } finally {
      setBusyId(null);
    }
  };

  const changeRole = (person: Person, roleId: number) =>
    run(person.id, async () => {
      await updatePerson(person.id, { role_id: roleId });
      await onReload();
    }, `Could not change the role of ${person.name}`);

  const startEdit = (person: Person) => {
    setEditingId(person.id);
    setNameDraft(person.name);
  };

  const saveName = (person: Person) => {
    const name = nameDraft.trim();
    if (!name || name === person.name) { setEditingId(null); return; }
    return run(person.id, async () => {
      await updatePerson(person.id, { name });
      await onReload();
      await onPersonsChanged();
      setEditingId(null);
    }, `Could not rename ${person.name}`);
  };

  // Deleting a person is global, so show how far it reaches before asking.
  const askDelete = async (person: Person) => {
    let otherAccounts = 0;
    try {
      const full = await getPerson(person.id);
      otherAccounts = (full.accounts ?? []).filter((a) => a.id !== account.id).length;
    } catch {
      /* the dialog still works without the number */
    }
    setDeleteTarget({ person, otherAccounts });
  };

  const confirmDelete = () => {
    if (!deleteTarget) return;
    const { person } = deleteTarget;
    setDeleteTarget(null);
    return run(person.id, async () => {
      await deletePerson(person.id);
      setEditingId(null);
      await Promise.all([onReload(), onPersonsChanged()]);
    }, `Could not delete ${person.name}`);
  };

  const confirmArchive = () => {
    if (!deleteTarget) return;
    const { person } = deleteTarget;
    setDeleteTarget(null);
    return run(person.id, async () => {
      await archiveWithUndo('person', person.id, person.name, () => Promise.all([onReload(), onPersonsChanged()]).then(() => undefined));
      setEditingId(null);
    }, `Could not archive ${person.name}`);
  };

  const createAndAdd = async (close: () => void) => {
    const name = newName.trim();
    if (!name) return;
    setCreating(true);
    try {
      const person = await createPerson({ name, role_id: newRoleId === '' ? undefined : newRoleId });
      await setTeam([...teamIds, person.id]);
      await onPersonsChanged();
      setNewName('');
      close();
    } catch (error) {
      console.error('Failed to create person', error);
      onError('Could not create the person');
    } finally {
      setCreating(false);
    }
  };

  return (
    <Card
      id="team"
      title="Team"
      icon={<Users className="w-4 h-4" />}
      count={team.length}
      action={
        <PickerPopover
          placeholder="Search people…"
          emptyText="Everyone is already on the team."
          options={available.map((p) => ({
            id: p.id,
            label: p.name,
            hint: getRoleLabel(p) || undefined,
            leading: <Avatar name={p.name} size="sm" />,
          }))}
          onPick={(id) => run(id, () => setTeam([...teamIds, id]), 'Could not add the person')}
          trigger={(_open, toggle) => (
            <button onClick={toggle} className={buttonPrimary}>
              <Plus className="w-4 h-4" /> Add person
            </button>
          )}
          footer={(close) => (
            <div className="space-y-2">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-apple-gray-500 uppercase tracking-wide">
                <UserPlus className="w-3.5 h-3.5" /> New person
              </div>
              <input
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter') createAndAdd(close); }}
                placeholder="Full name"
                className={inputClass}
              />
              <BxSelect value={newRoleId} onChange={(e) => setNewRoleId(e.target.value ? Number(e.target.value) : '')} className={inputClass}>
                <option value="">No role</option>
                {roles.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
              </BxSelect>
              <button onClick={() => createAndAdd(close)} disabled={!newName.trim() || creating} className={`${buttonGhost} w-full justify-center`}>
                {creating ? 'Creating…' : 'Create and add to team'}
              </button>
            </div>
          )}
        />
      }
    >
      {team.length > SEARCH_FROM && <SearchField value={query} onChange={setQuery} placeholder={`Search ${team.length} people…`} className="mb-3" />}

      {team.length === 0 ? (
        <EmptyState icon={<Users className="w-8 h-8" />} text="Nobody is on this account yet" hint="Use “Add person” to build the team." />
      ) : filtered.length === 0 ? (
        <p className="py-6 text-center text-sm text-apple-gray-500">No one matches “{query}”.</p>
      ) : (
        <>
          <ul className="divide-y divide-apple-gray-100 -my-2">
            {paged.visible.map((person) => (
              <li key={person.id} className="flex items-center gap-3 py-2.5">
                <Avatar name={person.name} size="md" />
                {editingId === person.id ? (
                  <>
                    <input
                      autoFocus
                      value={nameDraft}
                      onChange={(e) => setNameDraft(e.target.value)}
                      onKeyDown={(e) => { if (e.key === 'Enter') saveName(person); if (e.key === 'Escape') setEditingId(null); }}
                      aria-label={`Name of ${person.name}`}
                      className={`${inputClass} flex-1 min-w-0`}
                    />
                    <button onClick={() => saveName(person)} disabled={busyId === person.id || !nameDraft.trim()} aria-label="Save name" className="p-2 rounded-lg bg-primary text-white hover:bg-primary-hover disabled:opacity-50"><Check className="w-4 h-4" /></button>
                    <button onClick={() => setEditingId(null)} aria-label="Cancel" className="p-2 rounded-lg bg-apple-gray-100 text-apple-gray-700 hover:bg-apple-gray-200"><X className="w-4 h-4" /></button>
                    <button onClick={() => askDelete(person)} disabled={busyId === person.id} title="Archive or delete this person" className="inline-flex items-center gap-1 px-2 py-1.5 rounded-lg text-xs font-medium text-error-dark bg-error-light hover:opacity-90 disabled:opacity-50">
                      <Trash2 className="w-3.5 h-3.5" /> Archive or delete
                    </button>
                  </>
                ) : (
                  <>
                    <div className="flex-1 min-w-0">
                      <div className="text-sm font-medium text-apple-gray-900 truncate">{person.name}</div>
                    </div>
                    <BxSelect
                      aria-label={`Role of ${person.name}`}
                      title="The role belongs to the person and applies on every account they are on"
                      value={person.role_id ?? person.role?.id ?? ''}
                      disabled={busyId === person.id || roles.length === 0}
                      onChange={(e) => e.target.value && changeRole(person, Number(e.target.value))}
                      className="text-sm rounded-lg border border-apple-gray-200 bg-surface px-2 py-1.5 text-apple-gray-700 hover:border-apple-gray-300 focus:outline-none focus:ring-2 focus:ring-primary w-56 max-w-[55%]"
                    >
                      {!(person.role_id ?? person.role?.id) && <option value="">{getRoleLabel(person) || 'No role'}</option>}
                      {roles.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
                    </BxSelect>
                    <button onClick={() => startEdit(person)} title={`Edit ${person.name}`} aria-label={`Edit ${person.name}`} className="p-1.5 rounded-lg text-apple-gray-400 hover:text-apple-gray-800 hover:bg-apple-gray-100">
                      <Pencil className="w-4 h-4" />
                    </button>
                    <ConfirmRemove
                      label={`Remove ${person.name} from this account`}
                      busy={busyId === person.id}
                      onConfirm={() => run(person.id, () => setTeam(teamIds.filter((id) => id !== person.id)), 'Could not remove the person')}
                    />
                  </>
                )}
              </li>
            ))}
          </ul>
          <ShowMore paged={paged} noun="more people" />
        </>
      )}

      {deleteTarget && (
        <ModalDialog
          title={`Archive ${deleteTarget.person.name}?`}
          message={`Archive hides ${deleteTarget.person.name} from pickers and lists${
            deleteTarget.otherAccounts > 0 ? ` on this and ${deleteTarget.otherAccounts} other account${deleteTarget.otherAccounts === 1 ? '' : 's'}` : ''
          }, but keeps the name on existing notes and activities (greyed). You can restore the person under Settings, Archive. Delete permanently removes them from every note and activity and cannot be undone. To only take them off this account, use the X instead.`}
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
