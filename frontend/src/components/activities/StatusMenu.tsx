/**
 * StatusMenu: the state pill of an activity ("Open", "In progress", ...). A click opens a small menu with
 * every state, so one click changes it directly (Open to In progress, or straight to Completed).
 */
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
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
  const menuRef = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  const meta = STATUS_META[status];

  useEffect(() => {
    if (!open) return undefined;
    const close = (e: MouseEvent | KeyboardEvent) => {
      if (e instanceof KeyboardEvent) { if (e.key === 'Escape') setOpen(false); return; }
      const t = e.target as Node;
      if (ref.current && !ref.current.contains(t) && !menuRef.current?.contains(t)) setOpen(false);
    };
    const away = () => setOpen(false);
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', close);
    window.addEventListener('scroll', away, true);
    window.addEventListener('resize', away);
    return () => { document.removeEventListener('mousedown', close); document.removeEventListener('keydown', close); window.removeEventListener('scroll', away, true); window.removeEventListener('resize', away); };
  }, [open]);

  return (
    <span ref={ref} className="relative inline-flex">
      <button type="button" onClick={(e) => { e.stopPropagation(); const r = e.currentTarget.getBoundingClientRect(); setPos({ left: r.left, top: r.bottom + 4 }); setOpen(!open); }} aria-haspopup="menu" aria-expanded={open}
        title="Change the state"
        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full border text-[11px] font-medium transition-shadow hover:shadow-sm ${meta.tint} ${meta.text}`}>
        {meta.label}
        <ChevronDown className="w-3 h-3 opacity-60" aria-hidden="true" />
      </button>
      {open && pos && createPortal(
        <div ref={menuRef} role="menu" style={{ position: 'fixed', left: pos.left, top: pos.top, zIndex: 1000 }} className="min-w-[150px] rounded-xl border border-apple-gray-200 bg-surface p-1 shadow-lg">
          {STATUS_ORDER.map((s) => (
            <button key={s} type="button" role="menuitem"
              onClick={() => { setOpen(false); if (s !== status) onChange(s); }}
              className={`flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs hover:bg-apple-gray-100 ${STATUS_META[s].text}`}>
              <span className={`h-2 w-2 rounded-full ${STATUS_META[s].tint.split(' ')[0]} border ${STATUS_META[s].tint.split(' ')[1]}`} />
              <span className="flex-1">{STATUS_META[s].label}</span>
              {s === status && <Check className="h-3.5 w-3.5" aria-hidden="true" />}
            </button>
          ))}
        </div>,
        document.body,
      )}
    </span>
  );
}
