import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Check, ChevronDown, Search, X } from 'lucide-react';
import { isOutside } from '../../utils/floatingLayer';

export interface FilterOption {
  id: number;
  label: string;
  hint?: string;
  leading?: ReactNode;
}

interface FilterPickerProps {
  label: string;
  icon: ReactNode;
  options: FilterOption[];
  selectedIds: number[];
  onToggle: (id: number) => void;
  onClear: () => void;
  searchPlaceholder?: string;
}

/** Compact multi-select dropdown with search, used in the activity toolbar. */
function FilterPicker({ label, icon, options, selectedIds, onToggle, onClear, searchPlaceholder }: FilterPickerProps) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onClick = (e: MouseEvent) => {
      if (rootRef.current && isOutside(rootRef.current, e.target)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('mousedown', onClick);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onClick);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    return options.filter((o) => !q || o.label.toLowerCase().includes(q) || o.hint?.toLowerCase().includes(q));
  }, [options, query]);

  const selectedOptions = options.filter((o) => selectedIds.includes(o.id));
  const active = selectedIds.length > 0;
  const summary =
    selectedOptions.length === 1 ? selectedOptions[0].label : selectedOptions.length > 1 ? `${selectedOptions.length} selected` : null;

  return (
    <div className="relative" ref={rootRef}>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className={`inline-flex items-center gap-2 pl-3 pr-2 py-2 rounded-lg border text-sm transition-colors ${
          active
            ? 'bg-primary-light border-primary text-primary font-medium'
            : 'bg-surface border-apple-gray-300 text-apple-gray-700 hover:border-apple-gray-400'
        }`}
        aria-haspopup="listbox"
        aria-expanded={open}
      >
        {icon}
        <span>{label}</span>
        {summary && <span className="max-w-[10rem] truncate font-semibold">· {summary}</span>}
        <ChevronDown className="w-3.5 h-3.5 opacity-60" />
      </button>

      {open && (
        <div className="absolute left-0 top-full mt-1.5 z-40 w-72 bg-surface rounded-xl shadow-xl border border-apple-gray-200 overflow-hidden">
          <div className="p-2 border-b border-apple-gray-100">
            <div className="relative">
              <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-apple-gray-400" />
              <input
                autoFocus
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={searchPlaceholder ?? 'Search...'}
                className="w-full pl-8 pr-2 py-1.5 rounded-md border border-apple-gray-300 text-sm focus:outline-none focus:ring-2 focus:ring-primary focus:border-transparent"
              />
            </div>
          </div>
          <div className="max-h-72 overflow-y-auto p-1" role="listbox" aria-multiselectable="true">
            {visible.length === 0 ? (
              <div className="px-3 py-4 text-center text-xs text-apple-gray-500">Nothing found</div>
            ) : (
              visible.map((option) => {
                const selected = selectedIds.includes(option.id);
                return (
                  <button
                    key={option.id}
                    type="button"
                    role="option"
                    aria-selected={selected}
                    onClick={() => onToggle(option.id)}
                    className={`w-full flex items-center gap-2.5 px-2.5 py-1.5 rounded-md text-left transition-colors ${
                      selected ? 'bg-primary-light' : 'hover:bg-apple-gray-100'
                    }`}
                  >
                    {option.leading}
                    <div className="flex-1 min-w-0">
                      <div className="text-sm text-apple-gray-900 truncate">{option.label}</div>
                      {option.hint && <div className="text-[11px] text-apple-gray-500 truncate capitalize">{option.hint}</div>}
                    </div>
                    {selected && <Check className="w-4 h-4 text-primary flex-shrink-0" />}
                  </button>
                );
              })
            )}
          </div>
          {active && (
            <div className="p-1.5 border-t border-apple-gray-100">
              <button
                type="button"
                onClick={onClear}
                className="w-full inline-flex items-center justify-center gap-1.5 px-2 py-1.5 rounded-md text-xs font-medium text-apple-gray-600 hover:bg-apple-gray-100"
              >
                <X className="w-3 h-3" /> Clear selection
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export default FilterPicker;
