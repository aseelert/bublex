/**
 * ModelMenu: the model choice of the assistant chat as a Bubble-style menu that opens upward from the composer,
 * grouped into models on this computer and external ones, with hints. Replaces the operating system's select
 * menu. Embedding models are listed but cannot be picked (they cannot chat).
 */
import { useEffect, useRef, useState } from 'react';
import { Check, ChevronUp, Sparkles } from 'lucide-react';

export interface ModelOption {
  value: string;
  label: string;
  external: boolean;
  hint: string | null;
}

/** An embedding model cannot answer in the chat. Exported for tests. */
export const cannotChat = (o: ModelOption) => /embedding model/i.test(o.hint ?? '');

export default function ModelMenu({ options, value, onChange }: { options: ModelOption[]; value: string; onChange: (v: string) => void }) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLSpanElement>(null);
  const current = options.find(o => o.value === value);
  const pickable = options.filter(o => !cannotChat(o));
  const [cursor, setCursor] = useState(0);

  useEffect(() => {
    if (!open) return;
    setCursor(Math.max(0, pickable.findIndex(o => o.value === value)));
    const onDown = (e: MouseEvent) => { if (!rootRef.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  const choose = (o: ModelOption) => { if (cannotChat(o)) return; onChange(o.value); setOpen(false); };
  const onKey = (e: React.KeyboardEvent) => {
    if (!open) { if (e.key === 'ArrowUp' || e.key === 'ArrowDown') { e.preventDefault(); setOpen(true); } return; }
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setOpen(false); }
    else if (e.key === 'ArrowDown') { e.preventDefault(); setCursor(c => Math.min(c + 1, pickable.length - 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setCursor(c => Math.max(c - 1, 0)); }
    else if (e.key === 'Enter') { e.preventDefault(); if (pickable[cursor]) choose(pickable[cursor]); }
  };

  const group = (title: string, list: ModelOption[]) => list.length > 0 && (
    <div className="bx-mm-group" role="group" aria-label={title}>
      <small>{title}</small>
      {list.map(o => {
        const off = cannotChat(o);
        const idx = pickable.indexOf(o);
        return (
          <button
            key={o.value}
            type="button"
            role="option"
            aria-selected={o.value === value}
            aria-disabled={off}
            disabled={off}
            className={`${o.value === value ? 'is-sel' : ''}${idx === cursor ? ' is-cur' : ''}`}
            onMouseEnter={() => idx >= 0 && setCursor(idx)}
            onClick={() => choose(o)}
          >
            <span className="bx-mm-t">{o.label}{o.hint && <i>{o.hint}</i>}</span>
            {o.value === value && <Check className="h-3.5 w-3.5" aria-hidden="true" />}
          </button>
        );
      })}
    </div>
  );

  return (
    <span role="presentation" className={`bx-model-pick bx-mm${open ? ' is-open' : ''}`} ref={rootRef} onKeyDown={onKey}>
      <button type="button" className="bx-mm-btn" onClick={() => setOpen(o => !o)} aria-haspopup="listbox" aria-expanded={open} aria-label={`Model: ${current?.label ?? 'none'}`}>
        <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
        <span>{current?.label ?? 'Choose a model'}</span>
        <ChevronUp className="bx-mm-chev h-3 w-3" aria-hidden="true" />
      </button>
      {open && (
        <div className="bx-mm-pop" role="listbox" aria-label="Model">
          {group('On this computer', options.filter(o => !o.external))}
          {group('External (API)', options.filter(o => o.external))}
        </div>
      )}
    </span>
  );
}
