import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Check, Search, X } from 'lucide-react';
import { floatingLayerOpen, isOutside } from '../../utils/floatingLayer';

/** True in the Bubble layout (compact blocks: 5 rows, "Show all (n)", empty blocks as one line). */
export const isBubbleLayout = () => typeof document !== 'undefined' && document.documentElement.dataset.layout === 'bubble';
/** First page size of a list: 5 rows in Bubble, `normal` elsewhere. */
export const firstPage = (normal: number) => (isBubbleLayout() ? 5 : normal);

/** Card used by every block on the account page: icon + title + count, optional action, body. */
export function Card({
  id,
  title,
  icon,
  count,
  action,
  children,
  className = '',
}: {
  id?: string;
  title: string;
  icon: ReactNode;
  count?: number | string;
  action?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section id={id} className={`bx-acard bg-surface rounded-xl border border-apple-gray-200 shadow-sm scroll-mt-24 ${className}`}>
      <header className="bx-acard-h flex items-center gap-2.5 px-5 py-3.5 border-b border-apple-gray-100">
        <span className="bx-acard-ic text-apple-gray-400">{icon}</span>
        <h2 className="text-base font-semibold text-apple-gray-900">{title}</h2>
        {count !== undefined && (
          <span className="px-2 py-0.5 rounded-full bg-apple-gray-100 text-apple-gray-600 text-xs font-medium">{count}</span>
        )}
        <div className="ml-auto flex items-center gap-2">{action}</div>
      </header>
      <div className="bx-acard-b p-5">{children}</div>
    </section>
  );
}

export function EmptyState({ icon, text, hint }: { icon: ReactNode; text: string; hint?: string }) {
  if (isBubbleLayout()) {
    // One calm line; the "add" action stays in the card header next to it
    return (
      <p className="bx-empty-line">
        {text}
        {hint && <span className="bx-empty-hint"><span className="bx-empty-sep"> · </span>{hint}</span>}
      </p>
    );
  }
  return (
    <div className="flex flex-col items-center text-center py-8 text-apple-gray-400">
      <div className="mb-2">{icon}</div>
      <p className="text-sm font-medium text-apple-gray-600">{text}</p>
      {hint && <p className="text-xs mt-0.5">{hint}</p>}
    </div>
  );
}

export const buttonPrimary =
  'inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-primary text-white text-sm font-medium hover:bg-primary-hover transition-colors disabled:opacity-50 disabled:cursor-not-allowed';
export const buttonGhost =
  'inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-apple-gray-100 text-apple-gray-700 text-sm font-medium hover:bg-apple-gray-200 transition-colors disabled:opacity-50 disabled:cursor-not-allowed';
export const inputClass =
  'w-full px-3 py-2 text-sm rounded-lg border border-apple-gray-300 bg-surface focus:outline-none focus:ring-2 focus:ring-primary focus:border-transparent';

/** Remove button that asks for a second click on the same spot before acting. */
export function ConfirmRemove({
  label,
  onConfirm,
  busy,
}: {
  label: string;
  onConfirm: () => void;
  busy?: boolean;
}) {
  const [armed, setArmed] = useState(false);
  useEffect(() => {
    if (!armed) return;
    const t = setTimeout(() => setArmed(false), 3500);
    return () => clearTimeout(t);
  }, [armed]);

  if (armed) {
    return (
      <button
        onClick={() => { setArmed(false); onConfirm(); }}
        disabled={busy}
        className="px-2 py-1 rounded-md bg-error text-white text-xs font-medium hover:opacity-90 disabled:opacity-50"
      >
        Confirm remove
      </button>
    );
  }
  return (
    <button
      onClick={() => setArmed(true)}
      disabled={busy}
      title={label}
      aria-label={label}
      className="p-1.5 rounded-lg text-apple-gray-400 hover:text-error hover:bg-error-light transition-colors disabled:opacity-50"
    >
      <X className="w-4 h-4" />
    </button>
  );
}

export interface PickerOption {
  id: number;
  label: string;
  hint?: string;
  leading?: ReactNode;
}

/**
 * Dropdown with search to pick items that are not yet part of a list.
 * `footer` renders below the list (e.g. a "create new" form).
 */
export function PickerPopover({
  trigger,
  options,
  onPick,
  placeholder,
  emptyText,
  footer,
}: {
  trigger: (open: boolean, toggle: () => void) => ReactNode;
  options: PickerOption[];
  onPick: (id: number) => void | Promise<void>;
  placeholder: string;
  emptyText: string;
  footer?: (close: () => void) => ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [pickingId, setPickingId] = useState<number | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (rootRef.current && isOutside(rootRef.current, e.target)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && !floatingLayerOpen()) setOpen(false); };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return q ? options.filter((o) => `${o.label} ${o.hint ?? ''}`.toLowerCase().includes(q)) : options;
  }, [options, query]);

  const close = () => { setOpen(false); setQuery(''); };

  return (
    <div className="relative" ref={rootRef}>
      {trigger(open, () => setOpen((v) => !v))}
      {open && (
        <div className="absolute right-0 z-30 mt-2 w-80 rounded-xl border border-apple-gray-200 bg-surface shadow-xl">
          <div className="p-2 border-b border-apple-gray-100">
            <div className="relative">
              <Search className="w-4 h-4 text-apple-gray-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                autoFocus
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={placeholder}
                className="w-full pl-9 pr-3 py-2 text-sm rounded-lg border border-apple-gray-200 bg-surface focus:outline-none focus:ring-2 focus:ring-primary"
              />
            </div>
          </div>
          <ul className="max-h-64 overflow-y-auto py-1">
            {filtered.length === 0 && <li className="px-4 py-6 text-center text-sm text-apple-gray-500">{emptyText}</li>}
            {filtered.map((option) => (
              <li key={option.id}>
                <button
                  disabled={pickingId !== null}
                  onClick={async () => {
                    setPickingId(option.id);
                    try { await onPick(option.id); close(); } finally { setPickingId(null); }
                  }}
                  className="w-full flex items-center gap-3 px-3 py-2 text-left hover:bg-apple-gray-50 disabled:opacity-60"
                >
                  {option.leading}
                  <span className="flex-1 min-w-0">
                    <span className="block text-sm font-medium text-apple-gray-900 truncate">{option.label}</span>
                    {option.hint && <span className="block text-xs text-apple-gray-500 truncate">{option.hint}</span>}
                  </span>
                  {pickingId === option.id && <Check className="w-4 h-4 text-success" />}
                </button>
              </li>
            ))}
          </ul>
          {footer && <div className="border-t border-apple-gray-100 p-3">{footer(close)}</div>}
        </div>
      )}
    </div>
  );
}

/** Search box used above every list that can grow long. */
export function SearchField({
  value,
  onChange,
  placeholder,
  className = '',
}: {
  value: string;
  onChange: (value: string) => void;
  placeholder: string;
  className?: string;
}) {
  return (
    <div className={`relative ${className}`}>
      <Search className="w-4 h-4 text-apple-gray-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
      <input
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        aria-label={placeholder}
        className="w-full pl-9 pr-8 py-2 text-sm rounded-lg border border-apple-gray-200 bg-surface focus:outline-none focus:ring-2 focus:ring-primary focus:border-transparent"
      />
      {value && (
        <button
          onClick={() => onChange('')}
          aria-label="Clear search"
          className="absolute right-2 top-1/2 -translate-y-1/2 p-1 rounded text-apple-gray-400 hover:text-apple-gray-700"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      )}
    </div>
  );
}

/** Client-side paging for lists that are already in memory: render a slice, grow on demand. */
export function usePaged<T>(items: T[], initial = 10, step = 20, resetKey?: unknown) {
  const [count, setCount] = useState(initial);
  useEffect(() => setCount(initial), [resetKey, initial]);
  return {
    visible: items.slice(0, count),
    total: items.length,
    hasMore: items.length > count,
    remaining: Math.max(items.length - count, 0),
    more: () => setCount((c) => c + step),
    all: () => setCount(items.length),
    step,
  };
}

export function ShowMore({ paged, noun = 'more' }: { paged: Pick<ReturnType<typeof usePaged>, 'hasMore' | 'remaining' | 'more' | 'all' | 'step' | 'total'>; noun?: string }) {
  if (!paged.hasMore) return null;
  if (isBubbleLayout()) {
    return (
      <div className="bx-showall">
        <button onClick={paged.all} className="bx-showall-btn">Show all ({paged.total})</button>
      </div>
    );
  }
  return (
    <div className="flex items-center gap-4 pt-3">
      <button onClick={paged.more} className="text-sm font-medium text-primary hover:underline">
        Show {Math.min(paged.step, paged.remaining)} {noun}
      </button>
      {paged.remaining > paged.step && (
        <button onClick={paged.all} className="text-sm text-apple-gray-500 hover:text-apple-gray-800">
          Show all {paged.total}
        </button>
      )}
      <span className="ml-auto text-xs text-apple-gray-400">{paged.remaining} hidden</span>
    </div>
  );
}

/** Small segmented control (All / Open / Done ...). */
export function Segmented<T extends string>({
  value,
  onChange,
  options,
}: {
  value: T;
  onChange: (value: T) => void;
  options: Array<{ value: T; label: string; count?: number }>;
}) {
  return (
    <div className="inline-flex items-center gap-1 bg-apple-gray-100 rounded-lg p-1">
      {options.map((o) => (
        <button
          key={o.value}
          onClick={() => onChange(o.value)}
          aria-pressed={value === o.value}
          className={`px-3 py-1 rounded-md text-xs font-medium transition-colors ${
            value === o.value ? 'bg-surface text-apple-gray-900 shadow-sm' : 'text-apple-gray-600 hover:text-apple-gray-900'
          }`}
        >
          {o.label}
          {o.count !== undefined && <span className="ml-1 text-apple-gray-400">{o.count}</span>}
        </button>
      ))}
    </div>
  );
}
