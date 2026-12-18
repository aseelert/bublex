import { useState } from 'react';
import { Plus, X, Contact, Edit2, Trash2, Check, Mail, Phone, MapPin, Archive } from 'lucide-react';
import type { CustomerWithAccounts, Account } from '../../../types';
import { getAccountBrand } from '../../../utils/account';
import { SectionHeader, primaryActionClass, InitialsAvatar, StatTiles, ExpandableChips, DangerZone, SheetTitle } from './SectionHeader';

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
  }) => Promise<void>;
  onUpdateCustomer: (
    customer: CustomerWithAccounts,
    accountIds: number[]
  ) => Promise<void>;
  onArchiveCustomer: (customer: CustomerWithAccounts) => Promise<void>;
  onDeleteCustomer: (customer: CustomerWithAccounts) => Promise<void>;
}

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

  // New customer state
  const [newName, setNewName] = useState('');
  const [newTitle, setNewTitle] = useState('');
  const [newEmail, setNewEmail] = useState('');
  const [newPhone, setNewPhone] = useState('');
  const [newAddress, setNewAddress] = useState('');
  const [newAccountIds, setNewAccountIds] = useState<number[]>([]);

  // Editing customer state
  const [editingAccountIds, setEditingAccountIds] = useState<number[]>([]);

  const filteredCustomers = customers.filter((customer) => {
    if (!customerSearchQuery.trim()) return true;
    const query = customerSearchQuery.toLowerCase();
    const nameMatch = customer.name.toLowerCase().includes(query);
    const titleMatch = customer.title?.toLowerCase().includes(query) ?? false;
    const emailMatch = customer.email?.toLowerCase().includes(query) ?? false;
    const phoneMatch = customer.phone?.toLowerCase().includes(query) ?? false;
    const accountMatch = customer.accounts?.some((acc) =>
      acc.name.toLowerCase().includes(query)
    );
    return nameMatch || titleMatch || emailMatch || phoneMatch || !!accountMatch;
  });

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
    await onCreateCustomer({
      name: newName,
      title: newTitle.trim() || undefined,
      email: newEmail.trim() || undefined,
      phone: newPhone.trim() || undefined,
      address: newAddress.trim() || undefined,
      accountIds: newAccountIds,
    });
    resetNewForm();
  };

  const handleStartEdit = (customer: CustomerWithAccounts) => {
    setEditingCustomer(customer);
    setEditingAccountIds(customer.accounts?.map((a) => a.id) || []);
  };

  const handleUpdate = async () => {
    if (!editingCustomer) return;
    await onUpdateCustomer(editingCustomer, editingAccountIds);
    setEditingCustomer(null);
    setEditingAccountIds([]);
  };

  const handleCancelEdit = () => {
    setEditingCustomer(null);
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

  return (
    <div className="space-y-6">
      <SectionHeader
        title={`Customers (${filteredCustomers.length}${customerSearchQuery ? ` / ${customers.length}` : ''})`}
        description="External customer contacts. Assign each contact to one or more accounts."
        actions={
          <button onClick={() => setShowNewCustomerForm(true)} className={primaryActionClass}>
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

      {/* Search */}
      <div className="relative bx-sfind">
        <input
          type="text"
          value={customerSearchQuery}
          onChange={(e) => setCustomerSearchQuery(e.target.value)}
          placeholder="Search by name, title, email, phone, or account..."
          className="w-full px-4 py-2.5 pl-10 text-sm border border-apple-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-apple-blue-500 focus:border-transparent"
        />
        <Contact className="absolute left-3 top-1/2 transform -translate-y-1/2 w-4 h-4 text-apple-gray-400" />
        {customerSearchQuery && (
          <button
            onClick={() => setCustomerSearchQuery('')}
            className="absolute right-3 top-1/2 transform -translate-y-1/2 text-apple-gray-400 hover:text-apple-gray-600"
          >
            <X className="w-4 h-4" />
          </button>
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

      {/* Customers List */}
      <div className="bx-slist bg-surface rounded-xl shadow-sm border border-apple-gray-200 divide-y divide-apple-gray-200">
        {filteredCustomers.map((customer) => (
          <div key={customer.id} className="p-4 bx-srow">
            {editingCustomer?.id === customer.id ? (
              <div className="space-y-4">
                <SheetTitle>Edit {customer.name}</SheetTitle>
                <div className="flex flex-wrap gap-2">
                  <input
                    type="text"
                    value={editingCustomer.name}
                    onChange={(e) =>
                      setEditingCustomer({ ...editingCustomer, name: e.target.value })
                    }
                    className="flex-1 min-w-[200px] px-3 py-2 text-sm border border-apple-gray-300 rounded-lg"
                    placeholder="Customer name"
                  />
                  <input
                    type="text"
                    value={editingCustomer.title ?? ''}
                    onChange={(e) =>
                      setEditingCustomer({ ...editingCustomer, title: e.target.value })
                    }
                    className="flex-1 min-w-[200px] px-3 py-2 text-sm border border-apple-gray-300 rounded-lg"
                    placeholder="Title (e.g. CEO, DB Engineer)"
                  />
                </div>
                <div className="flex flex-wrap gap-2">
                  <input
                    type="email"
                    value={editingCustomer.email ?? ''}
                    onChange={(e) =>
                      setEditingCustomer({ ...editingCustomer, email: e.target.value })
                    }
                    className="flex-1 min-w-[200px] px-3 py-2 text-sm border border-apple-gray-300 rounded-lg"
                    placeholder="Email"
                  />
                  <input
                    type="tel"
                    value={editingCustomer.phone ?? ''}
                    onChange={(e) =>
                      setEditingCustomer({ ...editingCustomer, phone: e.target.value })
                    }
                    className="flex-1 min-w-[200px] px-3 py-2 text-sm border border-apple-gray-300 rounded-lg"
                    placeholder="Phone"
                  />
                </div>
                <input
                  type="text"
                  value={editingCustomer.address ?? ''}
                  onChange={(e) =>
                    setEditingCustomer({ ...editingCustomer, address: e.target.value })
                  }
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
                    disabled={!editingCustomer.name.trim()}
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
            ) : (
              <div className="flex items-start justify-between">
                <InitialsAvatar name={customer.name} />
                <div className="flex-1">
                  <div className="flex items-center gap-2">
                    <div className="font-medium text-apple-gray-900">{customer.name}</div>
                    {customer.title && (
                      <span className="text-xs text-apple-gray-500">{customer.title}</span>
                    )}
                  </div>
                  {(customer.email || customer.phone || customer.address) && (
                    <div className="text-xs text-apple-gray-500 mt-1 space-y-0.5">
                      {customer.email && (
                        <div className="flex items-center gap-1.5">
                          <Mail className="w-3 h-3 text-apple-gray-400" />
                          <a href={`mailto:${customer.email}`} className="hover:text-apple-blue-600">
                            {customer.email}
                          </a>
                        </div>
                      )}
                      {customer.phone && (
                        <div className="flex items-center gap-1.5">
                          <Phone className="w-3 h-3 text-apple-gray-400" />
                          <a href={`tel:${customer.phone}`} className="hover:text-apple-blue-600">
                            {customer.phone}
                          </a>
                        </div>
                      )}
                      {customer.address && (
                        <div className="flex items-center gap-1.5">
                          <MapPin className="w-3 h-3 text-apple-gray-400" />
                          {customer.address}
                        </div>
                      )}
                    </div>
                  )}
                  {customer.accounts && customer.accounts.length > 0 ? (
                    <div className="flex flex-wrap gap-1 mt-2">
                      <ExpandableChips limit={8} items={customer.accounts.map((acc) => {
                        const fullAccount = accounts.find((a) => a.id === acc.id);
                        const brand = getAccountBrand(fullAccount ?? ({ id: acc.id, name: acc.name } as Account));
                        const IconComponent = brand.Icon;
                        return (
                          <span
                            key={acc.id}
                            className={`inline-flex items-center px-2 py-0.5 ${brand.bg} ${brand.text} text-xs rounded`}
                          >
                            <IconComponent className="w-3 h-3 mr-1" />
                            {acc.name}
                          </span>
                        );
                      })} />
                    </div>
                  ) : (
                    <div className="text-xs text-apple-gray-400 italic mt-2">
                      No accounts assigned
                    </div>
                  )}
                </div>
                <div className="flex items-center gap-2 ml-4">
                  <button
                    onClick={() => handleStartEdit(customer)}
                    aria-label={`Edit ${customer.name}`}
                    className="bx-ib p-2 text-apple-gray-500 hover:bg-apple-gray-100 rounded-lg"
                  >
                    <Edit2 className="w-4 h-4" />
                  </button>
                  <button
                    onClick={() => onArchiveCustomer(customer)}
                    aria-label={`Archive ${customer.name}`}
                    title="Archive (restorable)"
                    className="bx-ib p-2 text-apple-gray-500 hover:bg-apple-gray-100 rounded-lg"
                  >
                    <Archive className="w-4 h-4" />
                  </button>
                  <button
                    onClick={() => onDeleteCustomer(customer)}
                    aria-label={`Delete ${customer.name} permanently`}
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
        {filteredCustomers.length === 0 && (
          <div className="bx-empty p-8 text-center text-apple-gray-500">
            {customerSearchQuery
              ? `No customers found matching "${customerSearchQuery}"`
              : 'No customers found'}
          </div>
        )}
      </div>
    </div>
  );
}
