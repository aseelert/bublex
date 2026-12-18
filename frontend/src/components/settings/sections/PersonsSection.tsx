import { useState } from 'react';
import { Plus, X, Users, Edit2, Trash2, Check, Filter, Archive } from 'lucide-react';
import type { Person, Account, Role } from '../../../types';
import { getAccountBrand } from '../../../utils/account';
import { updatePersonMainFilter } from '../../../services/api';
import { SectionHeader, primaryActionClass, InitialsAvatar, StatTiles, ExpandableChips, DangerZone, SheetTitle } from './SectionHeader';
import BxSelect from '../../common/BxSelect';

interface PersonsSectionProps {
  persons: Person[];
  accounts: Account[];
  roles: Role[];
  onCreatePerson: (data: {
    name: string;
    roleId: number | undefined;
    accountIds: number[];
  }) => Promise<void>;
  onUpdatePerson: (person: Person, accountIds: number[]) => Promise<void>;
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

  const filteredPersons = persons.filter(person => {
    // Role filter
    if (selectedRoleFilter && personRoleName(person) !== selectedRoleFilter) {
      return false;
    }

    // Search filter
    if (!personSearchQuery.trim()) return true;
    const query = personSearchQuery.toLowerCase();
    const nameMatch = person.name.toLowerCase().includes(query);
    const roleMatch = personRoleName(person).toLowerCase().includes(query);
    const accountMatch = person.accounts?.some(acc => acc.name.toLowerCase().includes(query));
    return nameMatch || roleMatch || accountMatch;
  });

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
    await onCreatePerson({
      name: newPersonName,
      roleId: newPersonRoleId,
      accountIds: newPersonAccountIds,
    });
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
    await onUpdatePerson(editingPerson, editingPersonAccountIds);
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

  return (
    <div className="space-y-6">
      <SectionHeader
        title={`People (${filteredPersons.length}${personSearchQuery ? ` / ${persons.length}` : ''})`}
        description="Recommended setup order: Clusters → Accounts → People → Roles. Accounts can also be assigned from the Accounts section (bidirectional)."
        actions={
          <button onClick={() => setShowNewPersonForm(true)} className={primaryActionClass}>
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

      {/* Search and Filter */}
      <div className="space-y-3">
        {/* Role Filter Dropdown */}
        <div>
          <label className="block text-xs font-medium text-apple-gray-600 mb-1.5">
            Filter by Role
          </label>
          <BxSelect
            value={selectedRoleFilter}
            onChange={(e) => setSelectedRoleFilter(e.target.value)}
            className="w-full px-3 py-2 text-sm border border-apple-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-apple-blue-500 focus:border-transparent"
          >
            <option value="">All Roles ({persons.length})</option>
            {roleNames.map((roleName) => {
              const count = persons.filter(p => personRoleName(p) === roleName).length;
              return (
                <option key={roleName} value={roleName}>
                  {roleName} ({count})
                </option>
              );
            })}
          </BxSelect>
        </div>

        {/* Search Input */}
        <div className="relative">
          <input
            type="text"
            value={personSearchQuery}
            onChange={(e) => setPersonSearchQuery(e.target.value)}
            placeholder="Search by name, role, or account..."
            className="w-full px-4 py-2.5 pl-10 text-sm border border-apple-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-apple-blue-500 focus:border-transparent"
          />
          <Users className="absolute left-3 top-1/2 transform -translate-y-1/2 w-4 h-4 text-apple-gray-400" />
          {personSearchQuery && (
            <button
              onClick={() => setPersonSearchQuery('')}
              className="absolute right-3 top-1/2 transform -translate-y-1/2 text-apple-gray-400 hover:text-apple-gray-600"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>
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

      {/* Persons List */}
      <div className="bx-slist bg-surface rounded-xl shadow-sm border border-apple-gray-200 divide-y divide-apple-gray-200">
        {filteredPersons.map((person) => (
          <div key={person.id} className="p-4 bx-srow">
            {editingPerson?.id === person.id ? (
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
            ) : (
              <div className="flex items-start justify-between">
                <InitialsAvatar name={person.name} color={person.role?.color} />
                <div className="flex-1">
                  <div className="flex items-center gap-2">
                    <div className="font-medium text-apple-gray-900">{person.name}</div>
                    <button
                      onClick={() => handleToggleMainFilter(person)}
                      aria-label={person.show_in_main_filter ? `Remove ${person.name} from main page filter` : `Add ${person.name} to main page filter`}
                      className={`inline-flex items-center gap-1 px-2 py-0.5 text-xs rounded transition-colors ${
                        person.show_in_main_filter
                          ? 'bg-success text-white hover:bg-success-hover'
                          : 'bg-apple-gray-200 text-apple-gray-600 hover:bg-apple-gray-300'
                      }`}
                      title={person.show_in_main_filter ? 'Remove from main page filter' : 'Add to main page filter'}
                    >
                      <Filter className="w-3 h-3" />
                      {person.show_in_main_filter ? 'In Filter' : 'Add to Filter'}
                    </button>
                  </div>
                  <div className="text-xs text-apple-gray-500 mb-2 flex items-center gap-1.5">
                    {person.role?.color && (
                      <span
                        className="inline-block w-2.5 h-2.5 rounded-full border border-apple-gray-300"
                        style={{ backgroundColor: person.role.color }}
                      />
                    )}
                    {personRoleName(person) || 'No role'}
                  </div>
                  {person.accounts && person.accounts.length > 0 && (
                    <div className="flex flex-wrap gap-1">
                      <ExpandableChips limit={8} items={person.accounts.map((acc) => {
                        const brand = getAccountBrand(acc);
                        const IconComponent = brand.Icon;
                        return (
                          <span key={acc.id} className={`inline-flex items-center px-2 py-0.5 ${brand.bg} ${brand.text} text-xs rounded`}>
                            <IconComponent className="w-3 h-3 mr-1" />
                            {acc.name}
                          </span>
                        );
                      })} />
                    </div>
                  )}
                  {(!person.accounts || person.accounts.length === 0) && (
                    <div className="text-xs text-apple-gray-400 italic">No accounts assigned</div>
                  )}
                </div>
                <div className="flex items-center gap-2 ml-4">
                  <button
                    onClick={() => handleStartEdit(person)}
                    aria-label={`Edit ${person.name}`}
                    className="bx-ib p-2 text-apple-gray-500 hover:bg-apple-gray-100 rounded-lg"
                  >
                    <Edit2 className="w-4 h-4" />
                  </button>
                  <button
                    onClick={() => onArchivePerson(person)}
                    aria-label={`Archive ${person.name}`}
                    title="Archive (restorable)"
                    className="bx-ib p-2 text-apple-gray-500 hover:bg-apple-gray-100 rounded-lg"
                  >
                    <Archive className="w-4 h-4" />
                  </button>
                  <button
                    onClick={() => onDeletePerson(person)}
                    aria-label={`Delete ${person.name} permanently`}
                    title="Delete permanently"
                    className="bx-ib bx-ib--del p-2 text-error hover:bg-error-light rounded-lg"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>
            )}
          </div>
        ))}
        {filteredPersons.length === 0 && (
          <div className="bx-empty p-8 text-center text-apple-gray-500">
            {personSearchQuery ? `No persons found matching "${personSearchQuery}"` : 'No persons found'}
          </div>
        )}
      </div>
    </div>
  );
}