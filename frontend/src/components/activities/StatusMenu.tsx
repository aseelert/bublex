/**
 * StatusMenu: the state pill of an activity ("Open", "In progress", ...). A click opens a small menu with
 * every state, so one click changes it directly (Open to In progress, or straight to Completed).
 */
import { useEffect, useRef, useState } from 'react';
import { Check, ChevronDown } from 'lucide-react';
import type { ActionItemStatus } from '../../types';
import { STATUS_META, STATUS_ORDER } from './activityUtils';

interface Props {
  status: ActionItemStatus;
  onChange: (status: ActionItemStatus) => void;
}

export default function StatusMenu({ status, onChange }: Props) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLSpanElement>(null);
  const meta = STATUS_META[status];

  useEffect(() => {
    if (!open) return undefined;
    const close = (e: MouseEvent | KeyboardEvent) => {
      if (e instanceof KeyboardEvent) { if (e.key === 'Escape') setOpen(false); return; }
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', close);
    return () => { document.removeEventListener('mousedown', close); document.removeEventListener('keydown', close); };
  }, [open]);

  return (
    <span ref={ref} className="relative inline-flex">
      <button type="button" onClick={() => setOpen(!open)} aria-haspopup="menu" aria-expanded={open}
        title="Change the state"
        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full border text-[11px] font-medium transition-shadow hover:shadow-sm ${meta.tint} ${meta.text}`}>
        {meta.label}
        <ChevronDown className="w-3 h-3 opacity-60" aria-hidden="true" />
      </button>
      {open && (
        <div role="menu" className="absolute left-0 top-full z-30 mt-1 min-w-[150px] rounded-xl border border-apple-gray-200 bg-surface p-1 shadow-lg">
          {STATUS_ORDER.map((s) => (
            <button key={s} type="button" role="menuitem"
              onClick={() => { setOpen(false); if (s !== status) onChange(s); }}
              className={`flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs hover:bg-apple-gray-100 ${STATUS_META[s].text}`}>
              <span className={`h-2 w-2 rounded-full ${STATUS_META[s].tint.split(' ')[0]} border ${STATUS_META[s].tint.split(' ')[1]}`} />
              <span className="flex-1">{STATUS_META[s].label}</span>
              {s === status && <Check className="h-3.5 w-3.5" aria-hidden="true" />}
            </button>
          ))}
        </div>
      )}
    </span>
  );
}
