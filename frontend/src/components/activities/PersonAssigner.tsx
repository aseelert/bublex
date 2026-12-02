import { useMemo, useState } from 'react';
import { Check, Plus, Search, UserPlus, X } from 'lucide-react';
import type { Person } from '../../types';
import { Avatar, getRoleLabel } from './PersonAvatar';

interface PersonAssignerProps {
  persons: Person[];
  selectedIds: number[];
  loading?: boolean;
  onToggle: (personId: number) => void;
}

function PersonAssigner({ persons, selectedIds, loading, onToggle }: PersonAssignerProps) {
  const [query, setQuery] = useState('');

  const selected = useMemo(
    () => persons.filter((p) => selectedIds.includes(p.id)),
    [persons, selectedIds]
  );

  const available = useMemo(() => {
    const q = query.trim().toLowerCase();
    return persons
      .filter((p) => !selectedIds.includes(p.id))
      .filter((p) => !q || p.name.toLowerCase().includes(q) || getRoleLabel(p).toLowerCase().includes(q))
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [persons, selectedIds, query]);

  return (
    <div>
      <div className="flex items-center justify-between mb-1.5">
        <label className="block text-xs font-medium text-apple-gray-700">
          Owners
          {loading && <span className="ml-2 text-[10px] text-apple-gray-400">(Loading...)</span>}
        </label>
        {selected.length > 0 && (
          <span className="text-[10px] text-apple-gray-500">{selected.length} assigned</span>
        )}
      </div>

      {persons.length === 0 && !loading ? (
        <div className="p-3 text-xs text-apple-gray-500 border border-apple-gray-200 rounded-lg">
          No persons available for this account
        </div>
      ) : (
        <div className="border border-apple-gray-200 rounded-lg overflow-hidden">
          {/* Assigned owners */}
          <div className="p-2.5 bg-surface">
            {selected.length === 0 ? (
              <div className="flex items-center gap-2 px-3 py-2.5 rounded-lg border border-dashed border-apple-gray-300 text-xs text-apple-gray-500">
                <UserPlus className="w-4 h-4 text-apple-gray-400" />
                No owner assigned yet. Pick someone from the list below.
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {selected.map((person) => {
                  const role = getRoleLabel(person);
                  return (
                    <div
                      key={person.id}
                      className="flex items-center gap-2.5 px-2.5 py-2 rounded-lg border border-primary bg-info-light"
                    >
                      <Avatar name={person.name} size="md" />
                      <div className="flex-1 min-w-0">
                        <div className="text-xs font-semibold text-apple-gray-900 truncate">{person.name}</div>
                        {role && (
                          <div className="text-[10px] text-apple-gray-600 truncate capitalize">{role}</div>
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={() => onToggle(person.id)}
                        className="p-1 rounded-md text-apple-gray-500 hover:text-error-dark hover:bg-error-light transition-colors"
                        title={`Remove ${person.name}`}
                        aria-label={`Remove ${person.name}`}
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Pick more */}
          {(available.length > 0 || query) && (
            <div className="border-t border-apple-gray-200">
              {persons.length > 5 && (
                <div className="relative p-2 border-b border-apple-gray-100">
                  <Search className="absolute left-4 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-apple-gray-400" />
                  <input
                    type="text"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder="Search by name or role..."
                    className="w-full pl-8 pr-3 py-1.5 rounded-md border border-apple-gray-300 text-xs focus:outline-none focus:ring-2 focus:ring-primary focus:border-transparent"
                  />
                </div>
              )}
              <div className="max-h-48 overflow-y-auto p-1">
                {available.length === 0 ? (
                  <div className="px-3 py-3 text-center text-xs text-apple-gray-500">No matching persons</div>
                ) : (
                  available.map((person) => {
                    const role = getRoleLabel(person);
                    return (
                      <button
                        key={person.id}
                        type="button"
                        onClick={() => onToggle(person.id)}
                        className="group w-full flex items-center gap-2.5 px-2 py-1.5 rounded-md text-left hover:bg-apple-gray-100 transition-colors"
                      >
                        <Avatar name={person.name} size="sm" />
                        <div className="flex-1 min-w-0 flex items-baseline gap-2">
                          <span className="text-xs font-medium text-apple-gray-900 truncate">{person.name}</span>
                          {role && (
                            <span className="text-[10px] text-apple-gray-500 truncate capitalize">{role}</span>
                          )}
                        </div>
                        <span className="flex items-center gap-1 text-[10px] font-medium text-primary opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100 transition-opacity">
                          <Plus className="w-3 h-3" />
                          Assign
                        </span>
                      </button>
                    );
                  })
                )}
              </div>
            </div>
          )}

          {available.length === 0 && !query && selected.length > 0 && (
            <div className="px-3 py-1.5 border-t border-apple-gray-200 text-[10px] text-apple-gray-500 flex items-center gap-1">
              <Check className="w-3 h-3 text-success" /> Everyone on this account is assigned
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export default PersonAssigner;
