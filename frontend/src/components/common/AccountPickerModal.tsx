import { useEffect, useMemo, useState } from 'react';
import { Check, Search, X } from 'lucide-react';
import type { Account } from '../../types';
import { getAccountBrand } from '../../utils/account';

interface AccountPickerModalProps {
  accounts: Account[];
  selectedIds: number[];
  onToggle: (id: number) => void;
  onClear: () => void;
  /** When provided, shows a "Select all" button. */
  onSelectAll?: () => void;
  onClose: () => void;
  title?: string;
}

/** Centered multi-select account picker with search, shared by Search and Manager Report. */
function AccountPickerModal({ accounts, selectedIds, onToggle, onClear, onSelectAll, onClose, title = 'Select accounts' }: AccountPickerModalProps) {
  const [query, setQuery] = useState('');

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    return accounts
      .filter((a) => !q || a.name.toLowerCase().includes(q))
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [accounts, query]);

  return (
    <>
      <div role="presentation" className="fixed inset-0 bg-black/30 backdrop-blur-[1px] z-40" onClick={onClose} />
      <div
        role="dialog"
        aria-label={title}
        className="fixed left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 z-50 w-[480px] max-w-[92vw] max-h-[80vh] bg-surface rounded-2xl shadow-2xl border border-apple-gray-200 flex flex-col"
      >
        <div className="px-5 pt-4 pb-3 border-b border-apple-gray-200">
          <div className="flex items-center justify-between mb-3">
            <div>
              <h4 className="text-sm font-semibold text-apple-gray-900">{title}</h4>
              <p className="text-xs text-apple-gray-500">
                {selectedIds.length === 0 ? `None selected — all ${accounts.length} accounts included` : `${selectedIds.length} of ${accounts.length} selected`}
              </p>
            </div>
            <button
              onClick={onClose}
              aria-label="Close"
              className="p-1.5 rounded-lg text-apple-gray-500 hover:text-apple-gray-800 hover:bg-apple-gray-100 transition-colors"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
          <div className="relative">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-apple-gray-400" />
            <input
              type="text"
              autoFocus
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search accounts..."
              className="w-full pl-9 pr-3 py-2 rounded-lg border border-apple-gray-300 bg-surface text-sm focus:outline-none focus:ring-2 focus:ring-primary focus:border-transparent"
            />
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-2">
          {visible.length === 0 && (
            <p className="text-center text-sm text-apple-gray-500 py-8">No accounts match "{query}"</p>
          )}
          {visible.map((account) => {
            const brand = getAccountBrand(account);
            const selected = selectedIds.includes(account.id);
            return (
              <button
                key={account.id}
                onClick={() => onToggle(account.id)}
                aria-pressed={selected}
                className={`w-full text-left px-3 py-2 rounded-lg text-sm transition-colors flex items-center gap-3 ${
                  selected ? 'bg-primary-light text-primary font-medium' : 'text-apple-gray-700 hover:bg-apple-gray-100'
                }`}
              >
                <div
                  className="p-1.5 rounded-md flex-shrink-0"
                  style={{ backgroundColor: brand.bgColor ? `${brand.bgColor}20` : undefined }}
                >
                  <brand.Icon className="w-4 h-4" style={{ color: brand.iconColor || brand.bgColor || undefined }} />
                </div>
                <span className="flex-1 truncate">{account.name}</span>
                {selected && <Check className="w-4 h-4 flex-shrink-0" />}
              </button>
            );
          })}
        </div>

        <div className="px-5 py-3 border-t border-apple-gray-200 flex items-center justify-between">
          <div className="flex items-center gap-1">
            {onSelectAll && (
              <button
                onClick={onSelectAll}
                disabled={selectedIds.length === accounts.length}
                className="px-3 py-1.5 text-sm font-medium text-apple-gray-600 hover:bg-apple-gray-100 rounded-lg transition-colors disabled:opacity-40 disabled:hover:bg-transparent"
              >
                Select all
              </button>
            )}
            <button
              onClick={onClear}
              disabled={selectedIds.length === 0}
              className="px-3 py-1.5 text-sm font-medium text-apple-gray-600 hover:bg-apple-gray-100 rounded-lg transition-colors disabled:opacity-40 disabled:hover:bg-transparent"
            >
              Clear all
            </button>
          </div>
          <button
            onClick={onClose}
            className="px-4 py-2 text-sm font-medium bg-primary text-white rounded-lg hover:bg-primary-hover transition-colors shadow-sm"
          >
            Done
          </button>
        </div>
      </div>
    </>
  );
}

export default AccountPickerModal;
