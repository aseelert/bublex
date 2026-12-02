/**
 * BubblePicker: a searchable pick list in the Bubble style, used instead of a native <select> (whose menu is
 * drawn by the operating system). The list opens in place, below the field, so a tile never clips it.
 * Keyboard: type to filter, ↑ ↓ to move, Enter to pick, Esc to close.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { Check, ChevronDown, Search } from 'lucide-react';

export interface PickItem {
  id: number;
  label: string;
  hint?: string;
}

/** Items whose label or hint contains every word of the query. Exported for tests. */
export function filterPickItems(items: PickItem[], query: string): PickItem[] {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return items;
  return items.filter(i => {
    const text = `${i.label} ${i.hint ?? ''}`.toLowerCase();
    return words.every(w => text.includes(w));
  });
}

export default function BubblePicker({ items, value, onChange, placeholder, emptyText = 'Nothing to pick' }: {
  items: PickItem[];
  value: number | '';
  onChange: (id: number | '') => void;
  placeholder: string;
  emptyText?: string;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [cursor, setCursor] = useState(0);
  const searchRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const shown = useMemo(() => filterPickItems(items, query), [items, query]);
  const selected = items.find(i => i.id === value);

  useEffect(() => { if (open) { setQuery(''); setCursor(0); window.setTimeout(() => searchRef.current?.focus(), 0); } }, [open]);
  useEffect(() => { setCursor(0); }, [query]);
  useEffect(() => {
    listRef.current?.querySelector<HTMLElement>(`[data-i="${cursor}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [cursor]);

  const pick = (item: PickItem) => { onChange(item.id); setOpen(false); };

  return (
    <div className={`bx-pick${open ? ' is-open' : ''}`}>
      <button type="button" className="bx-pick-field" onClick={() => setOpen(o => !o)} aria-haspopup="listbox" aria-expanded={open}>
        <span className={selected ? '' : 'is-ph'}>{selected ? selected.label : placeholder}</span>
        <ChevronDown className="w-3.5 h-3.5" aria-hidden="true" />
      </button>
      {open && (
        <div className="bx-pick-pop">
          <label className="bx-pick-search">
            <Search className="w-3.5 h-3.5" aria-hidden="true" />
            <input
              ref={searchRef}
              value={query}
              onChange={e => setQuery(e.target.value)}
              placeholder="Search…"
              aria-label="Search"
              onKeyDown={e => {
                if (e.key === 'ArrowDown') { e.preventDefault(); setCursor(c => Math.min(c + 1, shown.length - 1)); }
                else if (e.key === 'ArrowUp') { e.preventDefault(); setCursor(c => Math.max(c - 1, 0)); }
                else if (e.key === 'Enter') { e.preventDefault(); if (shown[cursor]) pick(shown[cursor]); }
                else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setOpen(false); }
              }}
            />
          </label>
          <ul className="bx-pick-list" role="listbox" ref={listRef}>
            {shown.map((item, i) => (
              <li key={item.id}>
                <button
                  type="button"
                  role="option"
                  data-i={i}
                  aria-selected={item.id === value}
                  className={`${i === cursor ? 'is-cur' : ''}${item.id === value ? ' is-sel' : ''}`}
                  onMouseEnter={() => setCursor(i)}
                  onClick={() => pick(item)}
                  title={item.label}
                >
                  <span className="bx-pick-t">{item.label}{item.hint && <i>{item.hint}</i>}</span>
                  {item.id === value && <Check className="w-3.5 h-3.5" aria-hidden="true" />}
                </button>
              </li>
            ))}
            {shown.length === 0 && <li className="bx-pick-empty">{items.length === 0 ? emptyText : 'No match'}</li>}
          </ul>
        </div>
      )}
    </div>
  );
}
