/**
 * AccountsSection Component (Account Team View)
 * =============================================
 *
 * Renders the team assigned to an account in the account detail view.
 * Replaces the old 9 hardcoded role-slot rows. The team now comes from
 * `account.assigned_persons`, where each person carries a nested `.role`.
 *
 * Responsibilities:
 *   1. List assigned persons, grouped/sorted by role, each rendered via
 *      <AssignedPersonRow> with an always-visible role label.
 *   2. Highlight the row matching the currently header-filtered person and
 *      show a count badge of how many accounts that person is assigned to.
 *   3. Account-centric assignment: add/remove people on the account. Writes
 *      `assigned_person_ids` via the accounts API (updateAccount).
 *
 * Mirrors the edit affordances used elsewhere in AccountDetail (inline
 * "Edit" toggle, multi-select, Save/Cancel) and the cluster pattern.
 */
import { useMemo, useState } from 'react';
import { Plus, Users } from 'lucide-react';
import type { Account, Person } from '../../types';
import { updateAccount } from '../../services/api';
import AssignedPersonRow from './AssignedPersonRow';
import BxSelect from '../common/BxSelect';

interface AccountsSectionProps {
  account: Account;
  /** All persons available for assignment (for the add multi-select). */
  allPersons: Person[];
  /** Currently header-filtered person id (from the account list filter), or null. */
  filteredPersonId?: number | null;
  /** Number of accounts the filtered person is assigned to. */
  filteredPersonAccountCount?: number | null;
  /** Called after a successful assignment change so the parent can reload. */
  onAccountUpdated: (account: Account) => void;
}

function AccountsSection({
  account,
  allPersons,
  filteredPersonId,
  filteredPersonAccountCount,
  onAccountUpdated,
}: AccountsSectionProps) {
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [personToAdd, setPersonToAdd] = useState<string>('');

  const assignedPersons = useMemo(() => account.assigned_persons || [], [account.assigned_persons]);

  // Group/sort assigned persons by role name for readability.
  const sortedPersons = useMemo(() => {
    return [...assignedPersons].sort((a, b) => {
      const roleA = a.role?.name || a.role_type || '￿'; // unassigned roles sort last
      const roleB = b.role?.name || b.role_type || '￿';
      if (roleA !== roleB) return roleA.localeCompare(roleB);
      return a.name.localeCompare(b.name);
    });
  }, [assignedPersons]);

  const assignedIds = useMemo(
    () => new Set(assignedPersons.map((p) => p.id)),
    [assignedPersons]
  );

  const availableToAdd = useMemo(
    () =>
      [...allPersons]
        .filter((p) => !assignedIds.has(p.id))
        .sort((a, b) => a.name.localeCompare(b.name)),
    [allPersons, assignedIds]
  );

  const persistAssignments = async (personIds: number[]) => {
    setSaving(true);
    setError(null);
    try {
      const updated = await updateAccount(account.id, { assigned_person_ids: personIds });
      onAccountUpdated(updated);
    } catch (err) {
      console.error('Failed to update account team:', err);
      setError('Failed to update team assignments.');
    } finally {
      setSaving(false);
    }
  };

  const handleAddPerson = async () => {
    const id = parseInt(personToAdd, 10);
    if (isNaN(id) || assignedIds.has(id)) return;
    const nextIds = [...assignedPersons.map((p) => p.id), id];
    setPersonToAdd('');
    await persistAssignments(nextIds);
  };

  const handleRemovePerson = async (personId: number) => {
    const nextIds = assignedPersons.map((p) => p.id).filter((pid) => pid !== personId);
    await persistAssignments(nextIds);
  };

  return (
    <div>
      <div className="flex items-center justify-between mb-2">
        <h3 className="text-xs font-semibold text-apple-gray-700 flex items-center gap-1.5">
          <Users className="w-3.5 h-3.5 text-apple-gray-500" />
          Team
        </h3>
        <button
          type="button"
          onClick={() => setEditing((prev) => !prev)}
          className="text-[11px] text-apple-gray-600 underline hover:text-apple-gray-800"
        >
          {editing ? 'Done' : 'Edit team'}
        </button>
      </div>

      <div className="border border-apple-gray-200 rounded-lg p-2">
        <div className="grid gap-0.5">
          {sortedPersons.length > 0 ? (
            sortedPersons.map((person) => (
              <AssignedPersonRow
                key={person.id}
                person={person}
                filteredPersonId={filteredPersonId}
                filteredPersonAccountCount={filteredPersonAccountCount}
                onRemove={editing ? handleRemovePerson : undefined}
              />
            ))
          ) : (
            <div className="text-[11px] text-apple-gray-400 px-2 py-1">Not assigned</div>
          )}
        </div>

        {editing && (
          <div className="mt-2 pt-2 border-t border-apple-gray-100 space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              <BxSelect
                value={personToAdd}
                onChange={(e) => setPersonToAdd(e.target.value)}
                disabled={saving || availableToAdd.length === 0}
                className="input text-[11px] py-1 max-w-[12rem] flex-1"
              >
                <option value="">
                  {availableToAdd.length === 0 ? 'No more people' : 'Add person...'}
                </option>
                {availableToAdd.map((person) => (
                  <option key={person.id} value={person.id}>
                    {person.name}
                    {person.role?.name ? ` — ${person.role.name}` : ''}
                  </option>
                ))}
              </BxSelect>
              <button
                type="button"
                onClick={handleAddPerson}
                disabled={saving || !personToAdd}
                className="bg-black text-white hover:bg-apple-gray-900 text-[11px] py-1 px-2 rounded whitespace-nowrap flex items-center gap-1 disabled:opacity-50"
              >
                <Plus className="w-3 h-3" />
                Add
              </button>
            </div>
            {error && <div className="text-[11px] text-error">{error}</div>}
          </div>
        )}
      </div>
    </div>
  );
}

export default AccountsSection;
