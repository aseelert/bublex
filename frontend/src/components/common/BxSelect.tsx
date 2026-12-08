/**
 * BxSelect: a drop-in for <select> that, in the Bubble layout, opens the app's own menu instead of the operating
 * system's (rounded list, search when there are many options, check mark, arrow keys, Enter, Esc, type to jump).
 * Same props as <select>: `value`, `onChange(e)` (e.target.value is the picked value), `disabled`, `className`,
 * `aria-label`, `title`, and <option> / <optgroup> children. Outside the Bubble layout, and for `multiple`, it
 * renders the native select unchanged (also outside a LayoutProvider, for example in unit tests).
 */
import {
  Children, isValidElement, useEffect, useLayoutEffect, useMemo, useRef, useState,
  type ChangeEvent, type ReactNode, type SelectHTMLAttributes,
} from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown, Search } from 'lucide-react';
import { useOptionalLayout } from '../../contexts/LayoutContext';
import { FLOATING_LAYER } from '../../utils/floatingLayer';

export interface BxOption {
  value: string;
  label: string;
  disabled: boolean;
  group?: string;
}

function textOf(node: ReactNode): string {
  if (node == null || typeof node === 'boolean') return '';
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(textOf).join('');
  if (isValidElement<{ children?: ReactNode }>(node)) return textOf(node.props.children);
  return '';
}

/** Read <option> and <optgroup> children (also inside fragments and arrays). Exported for tests. */
export function readOptions(children: ReactNode, group?: string): BxOption[] {
  const out: BxOption[] = [];
  Children.forEach(children, child => {
    if (!isValidElement<{ children?: ReactNode; value?: unknown; disabled?: boolean; label?: string }>(child)) return;
    if (child.type === 'option') {
      const label = textOf(child.props.children);
      const value = child.props.value === undefined ? label : String(child.props.value);
      out.push({ value, label, disabled: !!child.props.disabled, group });
    } else if (child.type === 'optgroup') {
      out.push(...readOptions(child.props.children, child.props.label));
    } else if (child.props.children !== undefined) {
      out.push(...readOptions(child.props.children, group));
    }
  });
  return out;
}

type Props = SelectHTMLAttributes<HTMLSelectElement> & { children?: ReactNode; triggerIcon?: ReactNode };

export default function BxSelect({ triggerIcon, ...props }: Props) {
  const bubble = useOptionalLayout() === 'bubble';
  if ((!bubble && !triggerIcon) || props.multiple) return <select {...props} />;
  return <BubbleMenuSelect {...props} triggerIcon={triggerIcon} />;
}

function BubbleMenuSelect({ value, defaultValue, onChange, disabled, className = '', children, title, id, style, triggerIcon, ...rest }: Props) {
  const options = useMemo(() => readOptions(children), [children]);
  const [inner, setInner] = useState(() => String(value ?? defaultValue ?? options[0]?.value ?? ''));
  const current = value !== undefined ? String(value) : inner;
  const selected = options.find(o => o.value === current) ?? (value === undefined ? options[0] : undefined);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [cursor, setCursor] = useState(0);
  const [pos, setPos] = useState<{ left: number; top?: number; bottom?: number; width: number; maxHeight: number } | null>(null);
  const btnRef = useRef<HTMLButtonElement>(null);
  const popRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const searchable = options.length > 8;
  const words = query.trim().toLowerCase();
  const shown = useMemo(() => (words ? options.filter(o => o.label.toLowerCase().includes(words)) : options), [options, words]);
  const pickable = shown.filter(o => !o.disabled);
  const ariaLabel = (rest as { 'aria-label'?: string })['aria-label'];
  // data-* and aria-* attributes stay on the button (tests and labels rely on them)
  const passThrough = Object.fromEntries(Object.entries(rest).filter(([k]) => k.startsWith('data-') || (k.startsWith('aria-') && k !== 'aria-label')));

  const place = () => {
    const r = btnRef.current?.getBoundingClientRect();
    if (!r) return;
    const below = window.innerHeight - r.bottom - 12;
    const above = r.top - 12;
    const width = Math.max(r.width, 200);
    const left = Math.min(r.left, window.innerWidth - width - 8);
    if (below >= 220 || below >= above) setPos({ left, top: r.bottom + 6, width, maxHeight: Math.min(340, below) });
    else setPos({ left, bottom: window.innerHeight - r.top + 6, width, maxHeight: Math.min(340, above) });
  };

  useLayoutEffect(() => { if (open) place(); }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!open) return;
    setQuery('');
    setCursor(Math.max(0, options.filter(o => !o.disabled).findIndex(o => o.value === current)));
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node;
      if (!btnRef.current?.contains(t) && !popRef.current?.contains(t)) setOpen(false);
    };
    const onScroll = (e: Event) => { if (!popRef.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener('mousedown', onDown);
    window.addEventListener('resize', place);
    window.addEventListener('scroll', onScroll, true);
    return () => { document.removeEventListener('mousedown', onDown); window.removeEventListener('resize', place); window.removeEventListener('scroll', onScroll, true); };
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { listRef.current?.querySelector<HTMLElement>('.is-cur')?.scrollIntoView({ block: 'nearest' }); }, [cursor, open]);
  useEffect(() => { setCursor(0); }, [words]);

  const choose = (o: BxOption) => {
    if (o.disabled) return;
    setOpen(false);
    btnRef.current?.focus();
    if (o.value === current) return;
    if (value === undefined) setInner(o.value);
    onChange?.({ target: { value: o.value, name: rest.name }, currentTarget: { value: o.value } } as unknown as ChangeEvent<HTMLSelectElement>);
  };

  const onKey = (e: React.KeyboardEvent) => {
    if (!open) {
      if (['ArrowDown', 'ArrowUp', 'Enter', ' '].includes(e.key)) { e.preventDefault(); setOpen(true); }
      return;
    }
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setOpen(false); btnRef.current?.focus(); }
    else if (e.key === 'ArrowDown') { e.preventDefault(); setCursor(c => Math.min(c + 1, pickable.length - 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setCursor(c => Math.max(c - 1, 0)); }
    else if (e.key === 'Enter') { e.preventDefault(); if (pickable[cursor]) choose(pickable[cursor]); }
    else if (e.key === 'Tab') setOpen(false);
    else if (!searchable && e.key.length === 1) {
      const k = e.key.toLowerCase();
      const i = pickable.findIndex(o => o.label.toLowerCase().startsWith(k));
      if (i >= 0) setCursor(i);
    }
  };

  let lastGroup: string | undefined;
  return (
    <>
      <button
        type="button"
        ref={btnRef}
        id={id}
        title={title}
        style={style}
        disabled={disabled}
        className={`bx-sel ${className}${open ? ' is-open' : ''}`}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={ariaLabel}
        {...passThrough}
        onClick={() => setOpen(o => !o)}
        onKeyDown={onKey}
      >
        {triggerIcon ?? <>
          <span className="bx-sel-v">{selected?.label ?? ''}</span>
          <ChevronDown className="bx-sel-chev" aria-hidden="true" />
        </>}
      </button>
      {open && pos && createPortal(
        <div role="presentation"
          ref={popRef}
          {...FLOATING_LAYER}
          className="bx-sel-pop"
          style={{ left: pos.left, top: pos.top, bottom: pos.bottom, minWidth: pos.width, maxHeight: pos.maxHeight }}
          onKeyDown={onKey}
        >
          {searchable && (
            <label className="bx-sel-search">
              <Search className="w-3.5 h-3.5" aria-hidden="true" />
              <input autoFocus value={query} onChange={e => setQuery(e.target.value)} placeholder="Search…" aria-label="Search options" />
            </label>
          )}
          <ul className="bx-sel-list" role="listbox" aria-label={ariaLabel} ref={listRef}>
            {shown.map(o => {
              const head = o.group && o.group !== lastGroup ? o.group : null;
              lastGroup = o.group;
              const idx = pickable.indexOf(o);
              return [
                head && <li key={`g-${head}`} className="bx-sel-group">{head}</li>,
                <li key={`o-${o.value}-${o.label}`}>
                  <button
                    type="button"
                    role="option"
                    aria-selected={o.value === current}
                    disabled={o.disabled}
                    className={`${o.value === current ? 'is-sel' : ''}${idx === cursor && idx >= 0 ? ' is-cur' : ''}`}
                    onMouseEnter={() => idx >= 0 && setCursor(idx)}
                    onClick={() => choose(o)}
                  >
                    <span>{o.label || ' '}</span>
                    {o.value === current && <Check className="w-3.5 h-3.5" aria-hidden="true" />}
                  </button>
                </li>,
              ];
            })}
            {shown.length === 0 && <li className="bx-sel-empty">No match</li>}
          </ul>
        </div>,
        document.body,
      )}
    </>
  );
}
