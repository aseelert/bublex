import { useState } from 'react';
import { Plus, X, Building2, Edit2, Trash2, Check, Users, Archive } from 'lucide-react';
import PersonalAccountSwitch from '../../common/PersonalAccountSwitch';
import { PersonalLock } from '../../common/IncludePrivateChip';
import AccountLifecycleDialog from '../../account-page/AccountLifecycleDialog';
import type { Account, Cluster, Person } from '../../../types';
import IconColorSelector from '../../accounts/IconColorSelectorLazy';
import { getAccountBrand } from '../../../utils/account';
import { SectionHeader, primaryActionClass, StatTiles, ExpandableChips, DangerZone, SheetTitle } from './SectionHeader';

interface AccountsSectionProps {
  accounts: Account[];
  clusters: Cluster[];
  persons: Person[];
  onCreateAccount: (data: {
    name: string;
    iconName: string;
    color: string;
    iconColor: string;
    clusterIds: number[];
    assignedPersonIds?: number[];
    isPersonal?: boolean;
  }) => Promise<void>;
  onUpdateAccount: (account: Account, data: {
    iconName: string;
    color: string;
    iconColor: string;
    clusterIds: number[];
    assignedPersonIds?: number[];
    isPersonal?: boolean;
  }) => Promise<void>;
  /** Called after the archive / delete dialog changed something, so the lists reload. */
  onAccountChanged: () => void;
}

export function AccountsSection({
  accounts,
  clusters,
  persons,
  onCreateAccount,
  onUpdateAccount,
  onAccountChanged,
}: AccountsSectionProps) {
  const [accountSearchQuery, setAccountSearchQuery] = useState('');
  const [showNewAccountForm, setShowNewAccountForm] = useState(false);
  const [editingAccount, setEditingAccount] = useState<Account | null>(null);
  const [lifecycleAccount, setLifecycleAccount] = useState<Account | null>(null);
  
  // New account state
  const [newAccountName, setNewAccountName] = useState('');
  const [newAccountIconName, setNewAccountIconName] = useState<string>('');
  const [newAccountColor, setNewAccountColor] = useState<string>('');
  const [newAccountIconColor, setNewAccountIconColor] = useState<string>('');
  const [newAccountClusterIds, setNewAccountClusterIds] = useState<number[]>([]);
  const [newAccountPersonIds, setNewAccountPersonIds] = useState<number[]>([]);

  // Editing account state
  const [editingAccountIconName, setEditingAccountIconName] = useState<string>('');
  const [editingAccountColor, setEditingAccountColor] = useState<string>('');
  const [editingAccountIconColor, setEditingAccountIconColor] = useState<string>('');
  const [editingAccountClusterIds, setEditingAccountClusterIds] = useState<number[]>([]);
  const [editingAccountPersonIds, setEditingAccountPersonIds] = useState<number[]>([]);
  const [editingAccountPersonal, setEditingAccountPersonal] = useState(false);
  const [newAccountPersonal, setNewAccountPersonal] = useState(false);

  const filteredAccounts = accounts.filter(account => {
    if (!accountSearchQuery.trim()) return true;
    const query = accountSearchQuery.toLowerCase();
    const nameMatch = account.name.toLowerCase().includes(query);
    const regionMatch = account.regional_zuordnung?.toLowerCase().includes(query);
    return nameMatch || regionMatch;
  });

  const handleCreate = async () => {
    await onCreateAccount({
      name: newAccountName,
      iconName: newAccountIconName,
      color: newAccountColor,
      iconColor: newAccountIconColor,
      clusterIds: newAccountClusterIds,
      assignedPersonIds: newAccountPersonIds,
      isPersonal: newAccountPersonal,
    });
    setNewAccountPersonal(false);
    // Reset form
    setShowNewAccountForm(false);
    setNewAccountName('');
    setNewAccountIconName('');
    setNewAccountColor('');
    setNewAccountIconColor('');
    setNewAccountClusterIds([]);
    setNewAccountPersonIds([]);
  };

  const handleStartEdit = (account: Account) => {
    setEditingAccount(account);
    setEditingAccountIconName(account.icon_name || '');
    setEditingAccountColor(account.color || '');
    setEditingAccountIconColor(account.icon_color || '');
    setEditingAccountClusterIds(account.clusters?.map(c => c.id) || []);
    setEditingAccountPersonIds(account.assigned_persons?.map(p => p.id) || []);
    setEditingAccountPersonal(!!account.is_personal);
  };

  const handleUpdate = async () => {
    if (!editingAccount) return;
    await onUpdateAccount(editingAccount, {
      iconName: editingAccountIconName,
      color: editingAccountColor,
      iconColor: editingAccountIconColor,
      clusterIds: editingAccountClusterIds,
      assignedPersonIds: editingAccountPersonIds,
      isPersonal: editingAccountPersonal,
    });
    // Reset editing state
    setEditingAccount(null);
    setEditingAccountIconName('');
    setEditingAccountColor('');
    setEditingAccountIconColor('');
    setEditingAccountClusterIds([]);
    setEditingAccountPersonIds([]);
  };

  const handleCancelEdit = () => {
    setEditingAccount(null);
    setEditingAccountIconName('');
    setEditingAccountColor('');
    setEditingAccountIconColor('');
    setEditingAccountClusterIds([]);
    setEditingAccountPersonIds([]);
  };

  const handleCancelNew = () => {
    setShowNewAccountForm(false);
    setNewAccountName('');
    setNewAccountIconName('');
    setNewAccountColor('');
    setNewAccountIconColor('');
    setNewAccountClusterIds([]);
    setNewAccountPersonIds([]);
  };

  return (
    <div className="space-y-6">
      <SectionHeader
        title={`Accounts (${filteredAccounts.length}${accountSearchQuery ? ` / ${accounts.length}` : ''})`}
        description="Recommended order: Cluster → Account → Person → Role. Assign people to accounts here, or assign accounts to people from the People section — it works both ways."
        actions={
          <button onClick={() => setShowNewAccountForm(true)} className={primaryActionClass}>
            <Plus className="w-4 h-4" />
            New Account
          </button>
        }
      />

      <StatTiles
        items={[
          { label: 'Accounts', value: accounts.length, tone: 'acc' },
          { label: 'Notes in total', value: accounts.reduce((n, a) => n + (a.notes_count ?? 0), 0), tone: 'sky' },
          { label: 'Without a cluster', value: accounts.filter((a) => !a.clusters || a.clusters.length === 0).length, tone: 'sun' },
          { label: 'Without people', value: accounts.filter((a) => !a.assigned_persons || a.assigned_persons.length === 0).length, tone: 'lilac' },
        ]}
      />

      {/* Search Input */}
      <div className="relative bx-sfind">
        <input
          type="text"
          value={accountSearchQuery}
          onChange={(e) => setAccountSearchQuery(e.target.value)}
          placeholder="Search by name or region..."
          className="w-full px-4 py-2.5 pl-10 text-sm border border-apple-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-apple-blue-500 focus:border-transparent"
        />
        <Building2 className="absolute left-3 top-1/2 transform -translate-y-1/2 w-4 h-4 text-apple-gray-400" />
        {accountSearchQuery && (
          <button
            onClick={() => setAccountSearchQuery('')}
            className="absolute right-3 top-1/2 transform -translate-y-1/2 text-apple-gray-400 hover:text-apple-gray-600"
          >
            <X className="w-4 h-4" />
          </button>
        )}
      </div>

      {/* New Account Form */}
      {showNewAccountForm && (
        <div className="bx-sheet bg-surface rounded-xl shadow-sm border border-apple-gray-200 p-6">
          <h3 id="sc-new-account" className="text-base font-semibold text-apple-gray-900 mb-4">Create New Account</h3>
          <div className="space-y-4">
            <div>
              <label className="block text-sm font-medium text-apple-gray-700 mb-2">
                Name <span className="text-error">*</span>
              </label>
              <input
                type="text"
                value={newAccountName}
                onChange={(e) => setNewAccountName(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-apple-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-apple-blue-500"
                placeholder="Account name"
              />
            </div>

            {/* Icon & Color Selector */}
            <div>
              <label className="block text-sm font-medium text-apple-gray-700 mb-2">
                Icon & Color (Optional)
              </label>
              <IconColorSelector
                iconName={newAccountIconName}
                color={newAccountColor}
                iconColor={newAccountIconColor}
                onIconChange={setNewAccountIconName}
                onColorChange={setNewAccountColor}
                onIconColorChange={setNewAccountIconColor}
              />
            </div>

            {/* Cluster Selection */}
            {clusters.length > 0 && (
              <div>
                <label className="block text-sm font-medium text-apple-gray-700 mb-2">
                  Clusters / Groups (Optional)
                </label>
                <div className="flex flex-wrap gap-2 max-h-48 overflow-y-auto p-3 border border-apple-gray-200 rounded-lg bg-apple-gray-50">
                  {clusters.map((cluster) => {
                    const isSelected = newAccountClusterIds.includes(cluster.id);
                    return (
                      <button
                        key={cluster.id}
                        type="button"
                        onClick={() => {
                          setNewAccountClusterIds(prev =>
                            prev.includes(cluster.id)
                              ? prev.filter(id => id !== cluster.id)
                              : [...prev, cluster.id]
                          );
                        }}
                        className={`inline-flex items-center px-3 py-1.5 text-xs rounded-lg transition-colors ${
                          isSelected
                            ? 'bg-apple-blue-600 text-white ring-2 ring-offset-1 ring-apple-blue-500'
                            : 'bg-surface border border-apple-gray-300 text-apple-gray-700 hover:bg-apple-gray-100'
                        }`}
                      >
                        {cluster.name}
                        {isSelected && <Check className="w-3 h-3 ml-1.5" />}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {/* People Selection */}
            {persons.length > 0 && (
              <div>
                <label className="block text-sm font-medium text-apple-gray-700 mb-2">
                  Assigned People (Optional)
                </label>
                <div className="flex flex-wrap gap-2 max-h-48 overflow-y-auto p-3 border border-apple-gray-200 rounded-lg bg-apple-gray-50">
                  {persons.map((person) => {
                    const isSelected = newAccountPersonIds.includes(person.id);
                    return (
                      <button
                        key={person.id}
                        type="button"
                        onClick={() => {
                          setNewAccountPersonIds(prev =>
                            prev.includes(person.id)
                              ? prev.filter(id => id !== person.id)
                              : [...prev, person.id]
                          );
                        }}
                        className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs rounded-lg transition-colors ${
                          isSelected
                            ? 'bg-apple-blue-600 text-white ring-2 ring-offset-1 ring-apple-blue-500'
                            : 'bg-surface border border-apple-gray-300 text-apple-gray-700 hover:bg-apple-gray-100'
                        }`}
                      >
                        {person.role?.color && (
                          <span
                            className="w-2 h-2 rounded-full flex-shrink-0"
                            style={{ backgroundColor: person.role.color }}
                          />
                        )}
                        <span>{person.name}</span>
                        {person.role?.name && (
                          <span className={isSelected ? 'text-apple-blue-100' : 'text-apple-gray-400'}>
                            · {person.role.name}
                          </span>
                        )}
                        {isSelected && <Check className="w-3 h-3" />}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            <PersonalAccountSwitch checked={newAccountPersonal} onChange={setNewAccountPersonal} id="personal-new" />

            <div className="flex gap-2 pt-2">
              <button
                onClick={handleCreate}
                disabled={!newAccountName.trim()}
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

      {/* Accounts List */}
      <div className="bx-slist bg-surface rounded-xl shadow-sm border border-apple-gray-200 divide-y divide-apple-gray-200">
        {filteredAccounts.map((account) => {
          const brand = getAccountBrand(account);
          const IconComponent = brand.Icon;
          return (
            <div key={account.id} className="p-4 bx-srow">
              {editingAccount?.id === account.id ? (
                <div className="space-y-4">
                <SheetTitle>Edit {account.name}</SheetTitle>
                  <div>
                    <label className="block text-sm font-medium text-apple-gray-700 mb-2">
                      Name <span className="text-error">*</span>
                    </label>
                    <input
                      type="text"
                      value={editingAccount.name}
                      onChange={(e) => setEditingAccount({ ...editingAccount, name: e.target.value })}
                      className="w-full px-3 py-2 text-sm border border-apple-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-apple-blue-500"
                    />
                  </div>

                  {/* Icon & Color Selector */}
                  <div>
                    <label className="block text-sm font-medium text-apple-gray-700 mb-2">
                      Icon & Color (Optional)
                    </label>
                    <IconColorSelector
                      iconName={editingAccountIconName}
                      color={editingAccountColor}
                      iconColor={editingAccountIconColor}
                      onIconChange={setEditingAccountIconName}
                      onColorChange={setEditingAccountColor}
                      onIconColorChange={setEditingAccountIconColor}
                    />
                  </div>

                  {/* Cluster Selection */}
                  {clusters.length > 0 && (
                    <div>
                      <label className="block text-sm font-medium text-apple-gray-700 mb-2">
                        Clusters / Groups (Optional)
                      </label>
                      <div className="flex flex-wrap gap-2 max-h-48 overflow-y-auto p-3 border border-apple-gray-200 rounded-lg bg-apple-gray-50">
                        {clusters.map((cluster) => {
                          const isSelected = editingAccountClusterIds.includes(cluster.id);
                          return (
                            <button
                              key={cluster.id}
                              type="button"
                              onClick={() => {
                                setEditingAccountClusterIds(prev =>
                                  prev.includes(cluster.id)
                                    ? prev.filter(id => id !== cluster.id)
                                    : [...prev, cluster.id]
                                );
                              }}
                              className={`inline-flex items-center px-3 py-1.5 text-xs rounded-lg transition-colors ${
                                isSelected
                                  ? 'bg-apple-blue-600 text-white ring-2 ring-offset-1 ring-apple-blue-500'
                                  : 'bg-surface border border-apple-gray-300 text-apple-gray-700 hover:bg-apple-gray-100'
                              }`}
                            >
                              {cluster.name}
                              {isSelected && <Check className="w-3 h-3 ml-1.5" />}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {/* People Selection */}
                  {persons.length > 0 && (
                    <div>
                      <label className="block text-sm font-medium text-apple-gray-700 mb-2">
                        Assigned People (Optional)
                      </label>
                      <div className="flex flex-wrap gap-2 max-h-48 overflow-y-auto p-3 border border-apple-gray-200 rounded-lg bg-apple-gray-50">
                        {persons.map((person) => {
                          const isSelected = editingAccountPersonIds.includes(person.id);
                          return (
                            <button
                              key={person.id}
                              type="button"
                              onClick={() => {
                                setEditingAccountPersonIds(prev =>
                                  prev.includes(person.id)
                                    ? prev.filter(id => id !== person.id)
                                    : [...prev, person.id]
                                );
                              }}
                              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs rounded-lg transition-colors ${
                                isSelected
                                  ? 'bg-apple-blue-600 text-white ring-2 ring-offset-1 ring-apple-blue-500'
                                  : 'bg-surface border border-apple-gray-300 text-apple-gray-700 hover:bg-apple-gray-100'
                              }`}
                            >
                              {person.role?.color && (
                                <span
                                  className="w-2 h-2 rounded-full flex-shrink-0"
                                  style={{ backgroundColor: person.role.color }}
                                />
                              )}
                              <span>{person.name}</span>
                              {person.role?.name && (
                                <span className={isSelected ? 'text-apple-blue-100' : 'text-apple-gray-400'}>
                                  · {person.role.name}
                                </span>
                              )}
                              {isSelected && <Check className="w-3 h-3" />}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  <PersonalAccountSwitch checked={editingAccountPersonal} onChange={setEditingAccountPersonal} id={`personal-edit-${account.id}`} />

                  <div className="flex gap-2 pt-2">
                    <button
                      onClick={handleUpdate}
                      className="px-3 py-2 text-sm font-medium bg-success text-white rounded-lg hover:bg-success-hover"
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
                  <DangerZone what="account" onArchive={() => setLifecycleAccount(account)} onDelete={() => setLifecycleAccount(account)} />
                </div>
              ) : (
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-3 flex-1">
                    <div className={`p-2 rounded-lg flex-shrink-0 ${brand.bg}`}>
                      <IconComponent className={`w-5 h-5 ${brand.text}`} />
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="font-medium text-apple-gray-900">{account.name}{account.is_personal && <PersonalLock />}</div>
                      <div className="text-xs text-apple-gray-500">
                        {account.regional_zuordnung && <span>{account.regional_zuordnung} • </span>}
                        {account.notes_count ?? 0} notes
                        {account.clusters && account.clusters.length > 0 && (
                          <span> • {account.clusters.length} cluster{account.clusters.length !== 1 ? 's' : ''}</span>
                        )}
                        {account.assigned_persons && account.assigned_persons.length > 0 && (
                          <span> • {account.assigned_persons.length} {account.assigned_persons.length !== 1 ? 'people' : 'person'}</span>
                        )}
                      </div>
                      {account.clusters && account.clusters.length > 0 && (
                        <div className="flex flex-wrap gap-1 mt-1">
                          {account.clusters.map((cluster) => (
                            <span
                              key={cluster.id}
                              className="inline-flex items-center px-2 py-0.5 bg-apple-blue-50 text-apple-blue-700 text-xs rounded border border-apple-blue-200"
                            >
                              {cluster.name}
                            </span>
                          ))}
                        </div>
                      )}
                      {account.assigned_persons && account.assigned_persons.length > 0 ? (
                        <div className="flex flex-wrap items-center gap-1 mt-1">
                          <Users className="w-3 h-3 text-apple-gray-400 flex-shrink-0" />
                          <ExpandableChips limit={6} items={account.assigned_persons.map((person) => (
                            <span
                              key={person.id}
                              className="inline-flex items-center gap-1 px-2 py-0.5 bg-apple-gray-50 text-apple-gray-700 text-xs rounded border border-apple-gray-200"
                            >
                              {person.role?.color && (
                                <span
                                  className="w-2 h-2 rounded-full flex-shrink-0"
                                  style={{ backgroundColor: person.role.color }}
                                />
                              )}
                              {person.name}
                              {person.role?.name && (
                                <span className="text-apple-gray-400">· {person.role.name}</span>
                              )}
                            </span>
                          ))} />
                        </div>
                      ) : (
                        <div className="text-xs text-apple-gray-400 mt-1">No people assigned</div>
                      )}
                    </div>
                  </div>
                  <div className="flex items-center gap-2 ml-4">
                    <button
                      onClick={() => handleStartEdit(account)}
                      aria-label={`Edit account ${account.name}`}
                      className="bx-ib p-2 text-apple-gray-500 hover:bg-apple-gray-100 rounded-lg"
                    >
                      <Edit2 className="w-4 h-4" />
                    </button>
                    <button
                      onClick={() => setLifecycleAccount(account)}
                      aria-label={`Archive account ${account.name}`}
                      title="Archive (restorable)"
                      className="bx-ib p-2 text-apple-gray-500 hover:bg-apple-gray-100 rounded-lg"
                    >
                      <Archive className="w-4 h-4" />
                    </button>
                    <button
                      onClick={() => setLifecycleAccount(account)}
                      aria-label={`Delete account ${account.name} permanently`}
                      title="Delete permanently"
                      className="bx-ib bx-ib--del p-2 text-error hover:bg-error-light rounded-lg"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              )}
            </div>
          );
        })}
        {filteredAccounts.length === 0 && (
          <div className="bx-empty p-8 text-center text-apple-gray-500">
            {accountSearchQuery ? `No accounts found matching "${accountSearchQuery}"` : 'No accounts found'}
          </div>
        )}
      </div>
      {lifecycleAccount && (
        <AccountLifecycleDialog
          accountId={lifecycleAccount.id}
          accountName={lifecycleAccount.name}
          onClose={() => setLifecycleAccount(null)}
          onChanged={() => { onAccountChanged(); }}
        />
      )}
    </div>
  );
}