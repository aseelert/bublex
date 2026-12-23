import { useMemo, useState } from 'react';
import { Plus, X, Contact, Edit2, Trash2, Check, Mail, Phone, MapPin, Archive } from 'lucide-react';
import type { CustomerWithAccounts, Account } from '../../../types';
import { getAccountBrand } from '../../../utils/account';
import { ACCOUNT_NAME_CLASS } from '../../../utils/account/accountMask';
import { PersonalLock } from '../../common/IncludePrivateChip';
import { SectionHeader, primaryActionClass, InitialsAvatar, StatTiles, ExpandableChips, DangerZone, SheetTitle } from './SectionHeader';
import { AccountBadge, FoldAllButtons, FoldGroup, WindowRoot, WindowedRow, shouldWindow, useFoldState } from './LongList';
import { groupByKeys, matchesQuery } from '../../../utils/settings/longLists';
import { useUnsavedForm } from '../../../hooks/useUnsavedInput';

interface CustomersSectionProps {
  customers: CustomerWithAccounts[];
  accounts: Account[];
  onCreateCustomer: (data: {
    name: string;
    title?: string;
    email?: string;
    phone?: string;
    address?: string;
    accountIds: number[];
  }) => Promise<boolean>;
  onUpdateCustomer: (
    customer: CustomerWithAccounts,
    accountIds: number[]
  ) => Promise<boolean>;
  onArchiveCustomer: (customer: CustomerWithAccounts) => Promise<void>;
  onDeleteCustomer: (customer: CustomerWithAccounts) => Promise<void>;
}

const NO_ACCOUNT = 'No account';
/** Accounts open when nobody folded or opened one yet. */
const OPEN_FIRST = 3;

/**
 * Customer contacts grouped by account (A–Z, a contact of two accounts is listed under both, "No account"
 * last). Groups fold and remember it; a search opens every group with a hit. Compact rows, windowed
 * from 60 visible rows. Edit, archive and delete appear on hover and on keyboard focus.
 */
export function CustomersSection({
  customers,
  accounts,
  onCreateCustomer,
  onUpdateCustomer,
  onArchiveCustomer,
  onDeleteCustomer,
}: CustomersSectionProps) {
  const [customerSearchQuery, setCustomerSearchQuery] = useState('');
  const [showNewCustomerForm, setShowNewCustomerForm] = useState(false);
  const [editingCustomer, setEditingCustomer] = useState<CustomerWithAccounts | null>(null);
  /** The group the edit sheet opened in (a contact can be listed under several accounts). */
  const [editingGroup, setEditingGroup] = useState<string | null>(null);

  // New customer state
  const [newName, setNewName] = useState('');
  const [newTitle, setNewTitle] = useState('');
  const [newEmail, setNewEmail] = useState('');
  const [newPhone, setNewPhone] = useState('');
  const [newAddress, setNewAddress] = useState('');
  const [newAccountIds, setNewAccountIds] = useState<number[]>([]);

  // Editing customer state
  const [editingAccountIds, setEditingAccountIds] = useState<number[]>([]);
  useUnsavedForm(showNewCustomerForm ? 'new' : null, [newName, newTitle, newEmail, newPhone, newAddress, newAccountIds]);
  useUnsavedForm(editingCustomer?.id ?? null, [editingCustomer, editingAccountIds]);

  const searching = customerSearchQuery.trim() !== '';
  const fold = useFoldState('customers', { openFirst: OPEN_FIRST, forceOpen: searching });

  const filteredCustomers = useMemo(
    () =>
      customers.filter((customer) =>
        matchesQuery(customerSearchQuery, [
          customer.name,
          customer.title,
          customer.email,
          customer.phone,
          ...(customer.accounts ?? []).map((acc) => acc.name),
        ]),
      ),
    [customers, customerSearchQuery],
  );
  const groups = useMemo(
    () => groupByKeys(filteredCustomers, (c) => (c.accounts ?? []).map((a) => a.name), NO_ACCOUNT),
    [filteredCustomers],
  );
  const accountByName = useMemo(() => new Map(accounts.map((a) => [a.name, a])), [accounts]);
  const groupNames = groups.map(([g]) => g);
  const visibleRows = groups.reduce((n, [g, list], i) => n + (fold.isOpen(g, i) ? list.length : 0), 0);
  const windowed = shouldWindow(visibleRows);

  const toggleAccountSelection = (accountId: number, isNew: boolean) => {
    if (isNew) {
      setNewAccountIds((prev) =>
        prev.includes(accountId) ? prev.filter((id) => id !== accountId) : [...prev, accountId]
      );
    } else {
      setEditingAccountIds((prev) =>
        prev.includes(accountId) ? prev.filter((id) => id !== accountId) : [...prev, accountId]
      );
    }
  };

  const resetNewForm = () => {
    setShowNewCustomerForm(false);
    setNewName('');
    setNewTitle('');
    setNewEmail('');
    setNewPhone('');
    setNewAddress('');
    setNewAccountIds([]);
  };

  const handleCreate = async () => {
    if (!(await onCreateCustomer({
      name: newName,
      title: newTitle.trim() || undefined,
      email: newEmail.trim() || undefined,
      phone: newPhone.trim() || undefined,
      address: newAddress.trim() || undefined,
      accountIds: newAccountIds,
    }))) return;
    resetNewForm();
  };

  const handleStartEdit = (customer: CustomerWithAccounts, group: string) => {
    setEditingCustomer(customer);
    setEditingGroup(group);
    setEditingAccountIds(customer.accounts?.map((a) => a.id) || []);
  };

  const handleUpdate = async () => {
    if (!editingCustomer) return;
    if (!(await onUpdateCustomer(editingCustomer, editingAccountIds))) return;
    setEditingCustomer(null);
    setEditingGroup(null);
    setEditingAccountIds([]);
  };

  const handleCancelEdit = () => {
    setEditingCustomer(null);
    setEditingGroup(null);
    setEditingAccountIds([]);
  };

  // Chip multi-select for account assignment (mirrors PersonsSection)
  const renderAccountChips = (selectedIds: number[], isNew: boolean) => (
    <div className="flex flex-wrap gap-2 max-h-48 overflow-y-auto p-2 border border-apple-gray-200 rounded-lg bg-apple-gray-50">
      {accounts.map((account) => {
        const brand = getAccountBrand(account);
        const IconComponent = brand.Icon;
        const isSelected = selectedIds.includes(account.id);
        return (
          <button
            key={account.id}
            type="button"
            onClick={() => toggleAccountSelection(account.id, isNew)}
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
  );

  const renderEdit = (customer: CustomerWithAccounts, editing: CustomerWithAccounts) => (
    <div className="p-4 bx-srow bx-ll-edit">
      <div className="space-y-4">
        <SheetTitle>Edit {customer.name}</SheetTitle>
        <div className="flex flex-wrap gap-2">
          <input
            type="text"
            value={editing.name}
            onChange={(e) => setEditingCustomer({ ...editing, name: e.target.value })}
            className="flex-1 min-w-[200px] px-3 py-2 text-sm border border-apple-gray-300 rounded-lg"
            placeholder="Customer name"
          />
          <input
            type="text"
            value={editing.title ?? ''}
            onChange={(e) => setEditingCustomer({ ...editing, title: e.target.value })}
            className="flex-1 min-w-[200px] px-3 py-2 text-sm border border-apple-gray-300 rounded-lg"
            placeholder="Title (e.g. CEO, DB Engineer)"
          />
        </div>
        <div className="flex flex-wrap gap-2">
          <input
            type="email"
            value={editing.email ?? ''}
            onChange={(e) => setEditingCustomer({ ...editing, email: e.target.value })}
            className="flex-1 min-w-[200px] px-3 py-2 text-sm border border-apple-gray-300 rounded-lg"
            placeholder="Email"
          />
          <input
            type="tel"
            value={editing.phone ?? ''}
            onChange={(e) => setEditingCustomer({ ...editing, phone: e.target.value })}
            className="flex-1 min-w-[200px] px-3 py-2 text-sm border border-apple-gray-300 rounded-lg"
            placeholder="Phone"
          />
        </div>
        <input
          type="text"
          value={editing.address ?? ''}
          onChange={(e) => setEditingCustomer({ ...editing, address: e.target.value })}
          className="w-full px-3 py-2 text-sm border border-apple-gray-300 rounded-lg"
          placeholder="Address"
        />
        <div>
          <label className="block text-xs font-medium text-apple-gray-600 mb-2">
            Assigned Accounts (optional)
          </label>
          {renderAccountChips(editingAccountIds, false)}
        </div>
        <div className="flex gap-2">
          <button
            onClick={handleUpdate}
            disabled={!editing.name.trim()}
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
        <DangerZone what="customer" onArchive={() => onArchiveCustomer(customer)} onDelete={() => onDeleteCustomer(customer)} />
      </div>
    </div>
  );

  const renderRow = (customer: CustomerWithAccounts, group: string) => {
    const others = (customer.accounts ?? []).filter((acc) => acc.name !== group);
    return (
      <div className="bx-ll-row bx-ll-hoverrow" data-testid="customer-row">
        <InitialsAvatar name={customer.name} />
        <div className="bx-ll-main">
          <div className="bx-ll-line">
            <b className="bx-ll-name">{customer.name}</b>
            {customer.title && <span className="bx-ll-sub">{customer.title}</span>}
          </div>
          {(customer.email || customer.phone || customer.address) && (
            <div className="bx-ll-line bx-ll-meta-line">
              {customer.email && (
                <a href={`mailto:${customer.email}`} className="bx-ll-contact" title={customer.email}>
                  <Mail className="w-3 h-3" aria-hidden="true" />
                  <span>{customer.email}</span>
                </a>
              )}
              {customer.phone && (
                <a href={`tel:${customer.phone}`} className="bx-ll-contact">
                  <Phone className="w-3 h-3" aria-hidden="true" />
                  <span>{customer.phone}</span>
                </a>
              )}
              {customer.address && (
                <span className="bx-ll-contact" title={customer.address}>
                  <MapPin className="w-3 h-3" aria-hidden="true" />
                  <span>{customer.address}</span>
                </span>
              )}
            </div>
          )}
          {others.length > 0 && (
            <div className="bx-ll-line bx-ll-chips">
              <span className="bx-ll-sub">Also</span>
              <ExpandableChips
                limit={3}
                items={others.map((acc) => (
                  <span key={acc.id} className={`bx-ll-chip ${ACCOUNT_NAME_CLASS}`}>
                    {acc.name}
                  </span>
                ))}
              />
            </div>
          )}
        </div>
        <div className="bx-ll-acts">
          <button onClick={() => handleStartEdit(customer, group)} aria-label={`Edit ${customer.name}`} title="Edit" className="bx-ll-ib">
            <Edit2 className="w-4 h-4" />
          </button>
          <button onClick={() => onArchiveCustomer(customer)} aria-label={`Archive ${customer.name}`} title="Archive (restorable)" className="bx-ll-ib">
            <Archive className="w-4 h-4" />
          </button>
          <button
            onClick={() => onDeleteCustomer(customer)}
            aria-label={`Delete ${customer.name} permanently`}
            title="Delete permanently"
            className="bx-ll-ib is-del"
          >
            <Trash2 className="w-4 h-4" />
          </button>
        </div>
      </div>
    );
  };

  let rowIndex = 0;
  return (
    <div className="space-y-6">
      <SectionHeader
        title={`Customers (${filteredCustomers.length}${customerSearchQuery ? ` / ${customers.length}` : ''})`}
        description="External customer contacts, grouped by account. Assign each contact to one or more accounts."
        actions={
          <button data-opens="sc-new-customer" onClick={() => setShowNewCustomerForm(true)} className={primaryActionClass}>
            <Plus className="w-4 h-4" />
            New Customer
          </button>
        }
      />

      <StatTiles
        items={[
          { label: 'Customer contacts', value: customers.length, tone: 'acc' },
          { label: 'With an e-mail', value: customers.filter((c) => c.email).length, tone: 'sky' },
          { label: 'Without an account', value: customers.filter((c) => !c.accounts || c.accounts.length === 0).length, tone: 'sun' },
        ]}
      />

      <div className="bx-ll-toolbar">
        {/* Search */}
        <div className="relative bx-sfind bx-ll-search">
          <input
            type="text"
            value={customerSearchQuery}
            onChange={(e) => setCustomerSearchQuery(e.target.value)}
            placeholder="Search by name, title, email, phone, or account..."
            aria-label="Search customers"
            className="w-full px-4 py-2.5 pl-10 text-sm border border-apple-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-apple-blue-500 focus:border-transparent"
          />
          <Contact className="absolute left-3 top-1/2 transform -translate-y-1/2 w-4 h-4 text-apple-gray-400" />
          {customerSearchQuery && (
            <button
              onClick={() => setCustomerSearchQuery('')}
              aria-label="Clear the search"
              className="absolute right-3 top-1/2 transform -translate-y-1/2 text-apple-gray-400 hover:text-apple-gray-600"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>
        {groups.length > 1 && !searching && (
          <FoldAllButtons label="Fold the accounts" onOpenAll={() => fold.setAll(groupNames, true)} onFoldAll={() => fold.setAll(groupNames, false)} />
        )}
      </div>

      {/* New Customer Form */}
      {showNewCustomerForm && (
        <div className="bx-sheet bg-surface rounded-xl shadow-sm border border-apple-gray-200 p-4">
          <h3 id="sc-new-customer" className="text-base font-semibold text-apple-gray-900 mb-4">New Customer</h3>
          <div className="space-y-4">
            <div className="flex flex-wrap gap-2">
              <input
                type="text"
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                className="flex-1 min-w-[200px] px-3 py-2 text-sm border border-apple-gray-300 rounded-lg"
                placeholder="Customer name"
              />
              <input
                type="text"
                value={newTitle}
                onChange={(e) => setNewTitle(e.target.value)}
                className="flex-1 min-w-[200px] px-3 py-2 text-sm border border-apple-gray-300 rounded-lg"
                placeholder="Title (e.g. CEO, DB Engineer)"
              />
            </div>
            <div className="flex flex-wrap gap-2">
              <input
                type="email"
                value={newEmail}
                onChange={(e) => setNewEmail(e.target.value)}
                className="flex-1 min-w-[200px] px-3 py-2 text-sm border border-apple-gray-300 rounded-lg"
                placeholder="Email"
              />
              <input
                type="tel"
                value={newPhone}
                onChange={(e) => setNewPhone(e.target.value)}
                className="flex-1 min-w-[200px] px-3 py-2 text-sm border border-apple-gray-300 rounded-lg"
                placeholder="Phone"
              />
            </div>
            <input
              type="text"
              value={newAddress}
              onChange={(e) => setNewAddress(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-apple-gray-300 rounded-lg"
              placeholder="Address"
            />
            <div>
              <label className="block text-xs font-medium text-apple-gray-600 mb-2">
                Assigned Accounts (optional)
              </label>
              {renderAccountChips(newAccountIds, true)}
            </div>
            <div className="flex gap-2">
              <button
                onClick={handleCreate}
                disabled={!newName.trim()}
                className="px-4 py-2 text-sm font-medium bg-success text-white rounded-lg hover:bg-success-hover disabled:opacity-50 disabled:cursor-not-allowed"
              >
                Create
              </button>
              <button
                onClick={resetNewForm}
                className="px-4 py-2 text-sm font-medium bg-apple-gray-100 text-apple-gray-700 rounded-lg hover:bg-apple-gray-200"
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Customers grouped by account */}
      <WindowRoot className="bx-ll-groups">
        {groups.map(([group, list], gi) => {
          const open = fold.isOpen(group, gi);
          const account = accountByName.get(group);
          const none = group === NO_ACCOUNT;
          return (
            <FoldGroup
              key={group}
              id={`cust-g-${gi}`}
              testId="customer-group"
              open={open}
              onToggle={(o) => fold.setOpen(group, o)}
              tone={none ? 'warn' : undefined}
              icon={none ? undefined : <AccountBadge account={account ?? { name: group }} />}
              title={
                none ? group : (
                  <>
                    <span className={ACCOUNT_NAME_CLASS}>{group}</span>
                    {account?.is_personal && <PersonalLock />}
                  </>
                )
              }
              count={list.length}
            >
              <div className="bx-ll-rows">
                {list.map((customer) => {
                  const editing = editingCustomer?.id === customer.id && editingGroup === group ? editingCustomer : null;
                  const index = rowIndex++;
                  return (
                    <div key={customer.id} className={editing ? 'bx-ll-span' : undefined}>
                      <WindowedRow index={index} enabled={windowed} forced={!!editing}>
                        {editing ? renderEdit(customer, editing) : renderRow(customer, group)}
                      </WindowedRow>
                    </div>
                  );
                })}
              </div>
            </FoldGroup>
          );
        })}
        {filteredCustomers.length === 0 && (
          <div className="bx-empty p-8 text-center text-apple-gray-500">
            {customerSearchQuery
              ? `No customers found matching "${customerSearchQuery}"`
              : 'No customers found'}
          </div>
        )}
      </WindowRoot>
    </div>
  );
}
