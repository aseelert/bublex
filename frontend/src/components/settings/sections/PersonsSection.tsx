import { useMemo, useState } from 'react';
import { Plus, X, Users, Edit2, Trash2, Check, Filter, Archive } from 'lucide-react';
import type { Person, Account, Role } from '../../../types';
import { getAccountBrand } from '../../../utils/account';
import { updatePersonMainFilter } from '../../../services/api';
import { SectionHeader, primaryActionClass, InitialsAvatar, StatTiles, ExpandableChips, DangerZone, SheetTitle } from './SectionHeader';
import BxSelect from '../../common/BxSelect';
import { FoldAllButtons, FoldGroup, WindowRoot, WindowedRow, shouldWindow, useFoldState } from './LongList';
import { groupByKeys, matchesQuery } from '../../../utils/settings/longLists';
import { ACCOUNT_NAME_CLASS } from '../../../utils/account/accountMask';
import { useUnsavedForm } from '../../../hooks/useUnsavedInput';

const NO_ROLE = 'No role';
/** Roles open when nobody folded or opened one yet. */
const OPEN_FIRST = 3;

interface PersonsSectionProps {
  persons: Person[];
  accounts: Account[];
  roles: Role[];
  onCreatePerson: (data: {
    name: string;
    roleId: number | undefined;
    accountIds: number[];
  }) => Promise<boolean>;
  onUpdatePerson: (person: Person, accountIds: number[]) => Promise<boolean>;
  onArchivePerson: (person: Person) => Promise<void>;
  onDeletePerson: (person: Person) => Promise<void>;
  onRefresh?: () => void;
}

export function PersonsSection({
  persons,
  accounts,
  roles,
  onCreatePerson,
  onUpdatePerson,
  onArchivePerson,
  onDeletePerson,
  onRefresh,
}: PersonsSectionProps) {
  const [personSearchQuery, setPersonSearchQuery] = useState('');
  const [selectedRoleFilter, setSelectedRoleFilter] = useState<string>('');
  const [showNewPersonForm, setShowNewPersonForm] = useState(false);
  const [editingPerson, setEditingPerson] = useState<Person | null>(null);

  // Resolve a display label for a person's role (nested role preferred, legacy text fallback)
  const personRoleName = (person: Person): string =>
    person.role?.name ?? person.role_type ?? '';

  // New person state
  const [newPersonName, setNewPersonName] = useState('');
  const [newPersonRoleId, setNewPersonRoleId] = useState<number | undefined>(roles[0]?.id);
  const [newPersonAccountIds, setNewPersonAccountIds] = useState<number[]>([]);
  
  // Editing person state
  const [editingPersonAccountIds, setEditingPersonAccountIds] = useState<number[]>([]);
  useUnsavedForm(showNewPersonForm ? 'new' : null, [newPersonName, newPersonRoleId, newPersonAccountIds]);
  useUnsavedForm(editingPerson?.id ?? null, [editingPerson, editingPersonAccountIds]);

  const handleToggleMainFilter = async (person: Person) => {
    try {
      await updatePersonMainFilter(person.id, !person.show_in_main_filter);
      onRefresh?.();
    } catch (error) {
      console.error('Failed to update main filter flag:', error);
    }
  };

  // Role names available for filtering (sourced from roles API, with any legacy values present on persons)
  const roleNames = Array.from(
    new Set([
      ...roles.map(r => r.name),
      ...persons.map(p => personRoleName(p)).filter(Boolean),
    ])
  ).sort();

  const filteredPersons = useMemo(
    () =>
      persons.filter((person) => {
        if (selectedRoleFilter && personRoleName(person) !== selectedRoleFilter) return false;
        return matchesQuery(personSearchQuery, [person.name, personRoleName(person), ...(person.accounts ?? []).map((acc) => acc.name)]);
      }),
    [persons, selectedRoleFilter, personSearchQuery],
  );

  // People grouped by role (A–Z, "No role" last); the groups fold and remember it, a search opens them all.
  const searching = personSearchQuery.trim() !== '' || selectedRoleFilter !== '';
  const fold = useFoldState('persons', { openFirst: OPEN_FIRST, forceOpen: searching });
  const groups = useMemo(
    () => groupByKeys(filteredPersons, (p) => [personRoleName(p)], NO_ROLE),
    [filteredPersons],
  );
  const groupNames = groups.map(([g]) => g);
  const roleColor = (group: string): string | null | undefined =>
    roles.find((r) => r.name === group)?.color ?? persons.find((p) => personRoleName(p) === group)?.role?.color;
  const visibleRows = groups.reduce((n, [g, list], i) => n + (fold.isOpen(g, i) ? list.length : 0), 0);
  const windowed = shouldWindow(visibleRows);

  const toggleAccountSelection = (accountId: number, isNew: boolean) => {
    if (isNew) {
      setNewPersonAccountIds(prev =>
        prev.includes(accountId) ? prev.filter(id => id !== accountId) : [...prev, accountId]
      );
    } else {
      setEditingPersonAccountIds(prev =>
        prev.includes(accountId) ? prev.filter(id => id !== accountId) : [...prev, accountId]
      );
    }
  };

  const handleCreate = async () => {
    if (!(await onCreatePerson({
      name: newPersonName,
      roleId: newPersonRoleId,
      accountIds: newPersonAccountIds,
    }))) return;
    // Reset form
    setShowNewPersonForm(false);
    setNewPersonName('');
    setNewPersonRoleId(roles[0]?.id);
    setNewPersonAccountIds([]);
  };

  const handleStartEdit = (person: Person) => {
    setEditingPerson(person);
    setEditingPersonAccountIds(person.accounts?.map(a => a.id) || []);
  };

  const handleUpdate = async () => {
    if (!editingPerson) return;
    if (!(await onUpdatePerson(editingPerson, editingPersonAccountIds))) return;
    setEditingPerson(null);
    setEditingPersonAccountIds([]);
  };

  const handleCancelEdit = () => {
    setEditingPerson(null);
    setEditingPersonAccountIds([]);
  };

  const handleCancelNew = () => {
    setShowNewPersonForm(false);
    setNewPersonName('');
    setNewPersonRoleId(roles[0]?.id);
    setNewPersonAccountIds([]);
  };

  let rowIndex = 0;
  return (
    <div className="space-y-6">
      <SectionHeader
        title={`People (${filteredPersons.length}${personSearchQuery ? ` / ${persons.length}` : ''})`}
        description="People on your side, grouped by role. Recommended setup order: Clusters → Accounts → People → Roles. Accounts can also be assigned from the Accounts section (bidirectional)."
        actions={
          <button data-opens="sc-new-person" onClick={() => setShowNewPersonForm(true)} className={primaryActionClass}>
            <Plus className="w-4 h-4" />
            New Person
          </button>
        }
      />

      <StatTiles
        items={[
          { label: 'People', value: persons.length, tone: 'acc' },
          { label: 'In the main filter', value: persons.filter((x) => x.show_in_main_filter).length, tone: 'mint' },
          { label: 'Without an account', value: persons.filter((x) => !x.accounts || x.accounts.length === 0).length, tone: 'sun' },
        ]}
      />

      {/* Search and role filter in one row */}
      <div className="bx-ll-toolbar">
        <div className="relative bx-sfind bx-ll-search">
          <input
            type="text"
            value={personSearchQuery}
            onChange={(e) => setPersonSearchQuery(e.target.value)}
            placeholder="Search by name, role, or account..."
            aria-label="Search people"
            className="w-full px-4 py-2.5 pl-10 text-sm border border-apple-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-apple-blue-500 focus:border-transparent"
          />
          <Users className="absolute left-3 top-1/2 transform -translate-y-1/2 w-4 h-4 text-apple-gray-400" />
          {personSearchQuery && (
            <button
              onClick={() => setPersonSearchQuery('')}
              aria-label="Clear the search"
              className="absolute right-3 top-1/2 transform -translate-y-1/2 text-apple-gray-400 hover:text-apple-gray-600"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>
        <BxSelect
          value={selectedRoleFilter}
          onChange={(e) => setSelectedRoleFilter(e.target.value)}
          aria-label="Filter by role"
          className="bx-ll-select px-3 py-2 text-sm border border-apple-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-apple-blue-500 focus:border-transparent"
        >
          <option value="">All roles ({persons.length})</option>
          {roleNames.map((roleName) => {
            const count = persons.filter(p => personRoleName(p) === roleName).length;
            return (
              <option key={roleName} value={roleName}>
                {roleName} ({count})
              </option>
            );
          })}
        </BxSelect>
        {groups.length > 1 && !searching && (
          <FoldAllButtons label="Fold the roles" onOpenAll={() => fold.setAll(groupNames, true)} onFoldAll={() => fold.setAll(groupNames, false)} />
        )}
      </div>

      {/* New Person Form */}
      {showNewPersonForm && (
        <div className="bx-sheet bg-surface rounded-xl shadow-sm border border-apple-gray-200 p-4">
          <h3 id="sc-new-person" className="text-base font-semibold text-apple-gray-900 mb-4">New Person</h3>
          <div className="space-y-4">
            <div className="flex flex-wrap gap-2">
              <input
                type="text"
                value={newPersonName}
                onChange={(e) => setNewPersonName(e.target.value)}
                className="flex-1 min-w-[200px] px-3 py-2 text-sm border border-apple-gray-300 rounded-lg"
                placeholder="Person name"
              />
              <BxSelect
                value={newPersonRoleId ?? ''}
                onChange={(e) => setNewPersonRoleId(e.target.value ? Number(e.target.value) : undefined)}
                className="px-3 py-2 text-sm border border-apple-gray-300 rounded-lg"
              >
                <option value="">No role</option>
                {roles.map((role) => (
                  <option key={role.id} value={role.id}>
                    {role.name}
                  </option>
                ))}
              </BxSelect>
            </div>
            <div>
              <label className="block text-xs font-medium text-apple-gray-600 mb-2">
                Assigned Accounts (optional)
              </label>
              <div className="flex flex-wrap gap-2 max-h-48 overflow-y-auto p-2 border border-apple-gray-200 rounded-lg bg-apple-gray-50">
                {accounts.map((account) => {
                  const brand = getAccountBrand(account);
                  const IconComponent = brand.Icon;
                  const isSelected = newPersonAccountIds.includes(account.id);
                  return (
                    <button
                      key={account.id}
                      type="button"
                      onClick={() => toggleAccountSelection(account.id, true)}
                      className={`inline-flex items-center px-3 py-1.5 text-xs rounded-lg transition-colors ${
                        isSelected
                          ? `${brand.bg} ${brand.text} ring-2 ring-offset-1 ring-current`
                          : 'bg-surface border border-apple-gray-300 text-apple-gray-700 hover:bg-apple-gray-100'
                      }`}
                    >
                      <IconComponent className="w-3 h-3 mr-1.5" />
                      {account.name}
                      {isSelected && <Check className="w-3 h-3 ml-1.5" />}
                    </button>
                  );
                })}
              </div>
            </div>
            <div className="flex gap-2">
              <button
                onClick={handleCreate}
                disabled={!newPersonName.trim()}
                className="px-4 py-2 text-sm font-medium bg-success text-white rounded-lg hover:bg-success-hover disabled:opacity-50 disabled:cursor-not-allowed"
              >
                Create
              </button>
              <button
                onClick={handleCancelNew}
                className="px-4 py-2 text-sm font-medium bg-apple-gray-100 text-apple-gray-700 rounded-lg hover:bg-apple-gray-200"
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}

      {/* People grouped by role */}
      <WindowRoot className="bx-ll-groups">
        {groups.map(([group, list], gi) => {
          const open = fold.isOpen(group, gi);
          const color = group === NO_ROLE ? null : roleColor(group);
          return (
            <FoldGroup
              key={group}
              id={`person-g-${gi}`}
              testId="person-group"
              open={open}
              onToggle={(o) => fold.setOpen(group, o)}
              icon={<span className="bx-ll-dot" style={color ? { background: color } : undefined} aria-hidden="true" />}
              title={group}
              count={list.length}
            >
              <div className="bx-ll-rows">
                {list.map((person) => {
                  const editing = editingPerson?.id === person.id;
                  const index = rowIndex++;
                  return (
                    <div key={person.id} className={editing ? 'bx-ll-span' : undefined}>
                      <WindowedRow index={index} enabled={windowed} forced={editing}>
                        {editing && editingPerson ? (
                          <div className="p-4 bx-srow bx-ll-edit">
                            <div className="space-y-4">
                              <SheetTitle>Edit {person.name}</SheetTitle>
                              <div className="flex flex-wrap gap-2">
                                <input
                                  type="text"
                                  value={editingPerson.name}
                                  onChange={(e) => setEditingPerson({ ...editingPerson, name: e.target.value })}
                                  className="flex-1 min-w-[200px] px-3 py-2 text-sm border border-apple-gray-300 rounded-lg"
                                />
                                <BxSelect
                                  value={editingPerson.role_id ?? ''}
                                  onChange={(e) => {
                                    const roleId = e.target.value ? Number(e.target.value) : undefined;
                                    const role = roles.find((r) => r.id === roleId);
                                    setEditingPerson({ ...editingPerson, role_id: roleId, role });
                                  }}
                                  className="px-3 py-2 text-sm border border-apple-gray-300 rounded-lg"
                                >
                                  <option value="">No role</option>
                                  {roles.map((role) => (
                                    <option key={role.id} value={role.id}>
                                      {role.name}
                                    </option>
                                  ))}
                                </BxSelect>
                              </div>
                              <div>
                                <label className="block text-xs font-medium text-apple-gray-600 mb-2">
                                  Assigned Accounts (optional)
                                </label>
                                <div className="flex flex-wrap gap-2 max-h-48 overflow-y-auto p-2 border border-apple-gray-200 rounded-lg bg-apple-gray-50">
                                  {accounts.map((account) => {
                                    const brand = getAccountBrand(account);
                                    const IconComponent = brand.Icon;
                                    const isSelected = editingPersonAccountIds.includes(account.id);
                                    return (
                                      <button
                                        key={account.id}
                                        type="button"
                                        onClick={() => toggleAccountSelection(account.id, false)}
                                        className={`inline-flex items-center px-3 py-1.5 text-xs rounded-lg transition-colors ${
                                          isSelected
                                            ? `${brand.bg} ${brand.text} ring-2 ring-offset-1 ring-current`
                                            : 'bg-surface border border-apple-gray-300 text-apple-gray-700 hover:bg-apple-gray-100'
                                        }`}
                                      >
                                        <IconComponent className="w-3 h-3 mr-1.5" />
                                        {account.name}
                                        {isSelected && <Check className="w-3 h-3 ml-1.5" />}
                                      </button>
                                    );
                                  })}
                                </div>
                              </div>
                              <div className="flex gap-2">
                                <button
                                  onClick={handleUpdate}
                                  disabled={!editingPerson.name.trim()}
                                  className="px-3 py-2 text-sm font-medium bg-success text-white rounded-lg hover:bg-success-hover disabled:opacity-50 disabled:cursor-not-allowed"
                                >
                                  Save
                                </button>
                                <button
                                  onClick={handleCancelEdit}
                                  className="px-3 py-2 text-sm font-medium bg-apple-gray-100 text-apple-gray-700 rounded-lg"
                                >
                                  Cancel
                                </button>
                              </div>
                                <DangerZone what="person" onArchive={() => onArchivePerson(person)} onDelete={() => onDeletePerson(person)} />
                            </div>
                          </div>
                        ) : (
                          <div className="bx-ll-row bx-ll-hoverrow" data-testid="person-row">
                            <InitialsAvatar name={person.name} color={person.role?.color} />
                            <div className="bx-ll-main">
                              <div className="bx-ll-line">
                                <b className="bx-ll-name">{person.name}</b>
                                <button
                                  onClick={() => handleToggleMainFilter(person)}
                                  aria-label={person.show_in_main_filter ? `Remove ${person.name} from main page filter` : `Add ${person.name} to main page filter`}
                                  aria-pressed={!!person.show_in_main_filter}
                                  className={`bx-ll-flt${person.show_in_main_filter ? ' is-on' : ''}`}
                                  title={person.show_in_main_filter ? 'Remove from main page filter' : 'Add to main page filter'}
                                >
                                  <Filter className="w-3 h-3" />
                                  {person.show_in_main_filter ? 'In Filter' : 'Add to Filter'}
                                </button>
                              </div>
                              {person.accounts && person.accounts.length > 0 ? (
                                <div className="bx-ll-line bx-ll-chips">
                                  <ExpandableChips limit={4} items={person.accounts.map((acc) => (
                                    <span key={acc.id} className={`bx-ll-chip ${ACCOUNT_NAME_CLASS}`}>{acc.name}</span>
                                  ))} />
                                </div>
                              ) : (
                                <div className="bx-ll-line bx-ll-sub">No accounts assigned</div>
                              )}
                            </div>
                            <div className="bx-ll-acts">
                              <button onClick={() => handleStartEdit(person)} aria-label={`Edit ${person.name}`} title="Edit" className="bx-ll-ib">
                                <Edit2 className="w-4 h-4" />
                              </button>
                              <button onClick={() => onArchivePerson(person)} aria-label={`Archive ${person.name}`} title="Archive (restorable)" className="bx-ll-ib">
                                <Archive className="w-4 h-4" />
                              </button>
                              <button onClick={() => onDeletePerson(person)} aria-label={`Delete ${person.name} permanently`} title="Delete permanently" className="bx-ll-ib is-del">
                                <Trash2 className="w-4 h-4" />
                              </button>
                            </div>
                          </div>
                        )}
                      </WindowedRow>
                    </div>
                  );
                })}
              </div>
            </FoldGroup>
          );
        })}
        {filteredPersons.length === 0 && (
          <div className="bx-empty p-8 text-center text-apple-gray-500">
            {personSearchQuery ? `No persons found matching "${personSearchQuery}"` : 'No persons found'}
          </div>
        )}
      </WindowRoot>
    </div>
  );
}