/**
 * Home dashboard grid: cards on a 12-column grid that you move by dragging and resize from every side and corner
 * (react-grid-layout). "Edit dashboard" switches moving and resizing on; each card's gear opens its settings
 * (view, design, tiles, filters) with Duplicate and Remove; "Add card" opens the gallery of card types.
 */
import { useMemo, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import GridLayout, { WidthProvider, type Layout } from 'react-grid-layout';
import 'react-grid-layout/css/styles.css';
import 'react-resizable/css/styles.css';
import { Copy, GripVertical, Plus, Settings2, Trash2, X } from 'lucide-react';
import { useEscapeClose } from '../../hooks/useDialogClose';
import { useFocusTrap } from '../../hooks/useFocusTrap';
import { ACCOUNT_NAME_CLASS } from '../../utils/account/accountMask';
import CardPreview from './CardPreview';
import {
  CARDS, COLS, addCard, applyPositions, duplicateCard, filterSummary, metaOf, removeCard, setSettings,
  type Card, type CardType, type Dashboard, type SettingField,
} from '../../utils/home/dashboard';

const Grid = WidthProvider(GridLayout);
const ROW = 40;
const HANDLES: Array<'s' | 'w' | 'e' | 'n' | 'sw' | 'nw' | 'se' | 'ne'> = ['s', 'w', 'e', 'n', 'sw', 'nw', 'se', 'ne'];

export interface AccountOption { id: number; name: string }

function Field({ f, value, onChange, accounts }: { f: SettingField; value: unknown; onChange: (v: unknown) => void; accounts: AccountOption[] }) {
  if (f.kind === 'toggle') {
    return (
      <label className="dash-f dash-f-toggle">
        <input type="checkbox" checked={Boolean(value)} onChange={(e) => onChange(e.target.checked)} />
        <span>{f.label}</span>
      </label>
    );
  }
  if (f.kind === 'text' || f.kind === 'lines') {
    return (
      <label className="dash-f">
        <span>{f.label}</span>
        {f.kind === 'text'
          ? <input value={String(value ?? '')} placeholder={f.placeholder} maxLength={300} onChange={(e) => onChange(e.target.value)} />
          : <textarea value={String(value ?? '')} placeholder={f.placeholder} rows={4} maxLength={1200} onChange={(e) => onChange(e.target.value)} />}
      </label>
    );
  }
  if (f.kind === 'multi') {
    const list = Array.isArray(value) ? (value as string[]) : [];
    return (
      <fieldset className="dash-f">
        <legend>{f.label}</legend>
        <div className="dash-f-multi">
          {f.options?.map((o) => (
            <label key={o.value}>
              <input type="checkbox" checked={list.includes(o.value)}
                onChange={(e) => onChange(e.target.checked ? [...list, o.value] : list.filter((x) => x !== o.value))} />
              <span>{o.label}</span>
            </label>
          ))}
        </div>
      </fieldset>
    );
  }
  const options = f.kind === 'account'
    ? [{ value: '', label: 'All accounts' }, ...accounts.map((a) => ({ value: String(a.id), label: a.name }))]
    : f.options ?? [];
  return (
    <label className="dash-f">
      <span>{f.label}</span>
      <select value={String(value ?? '')} onChange={(e) => onChange(e.target.value)} className={f.kind === 'account' ? ACCOUNT_NAME_CLASS : undefined}>
        {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
      </select>
    </label>
  );
}

function SettingsPanel({ card, accounts, onChange, onDuplicate, onRemove, onClose, anchor }: {
  card: Card; accounts: AccountOption[]; onChange: (c: Record<string, unknown>) => void; onDuplicate: () => void; onRemove: () => void; onClose: () => void;
  /** The gear's place on the screen: the panel opens below it, inside the window, above every card. */
  anchor: DOMRect | null;
}) {
  const meta = metaOf(card.type);
  const box = useRef<HTMLDivElement>(null);
  useEscapeClose(onClose);
  useFocusTrap(box);
  const width = Math.min(320, window.innerWidth - 24);
  const pos = anchor
    ? { position: 'fixed' as const, top: Math.min(anchor.bottom + 6, window.innerHeight - 120), left: Math.max(12, Math.min(anchor.right - width, window.innerWidth - width - 12)), width, maxHeight: window.innerHeight - Math.min(anchor.bottom + 6, window.innerHeight - 120) - 12 }
    : undefined;
  return createPortal(
    <>
    <div role="presentation" className="dash-panel-veil" onMouseDown={onClose} />
    <div className="dash-panel" ref={box} role="dialog" aria-label={`${meta.label} settings`} data-testid="card-settings" style={pos}
      onMouseDown={(e) => e.stopPropagation()}>
      <div className="dash-panel-h">
        <b>{meta.label}</b>
        <button type="button" onClick={onClose} aria-label="Close"><X /></button>
      </div>
      <label className="dash-f">
        <span>Title</span>
        <input value={String(card.settings.title ?? '')} placeholder={meta.label} maxLength={60} onChange={(e) => onChange({ title: e.target.value })} />
      </label>
      {meta.fields.map((f) => (
        <Field key={f.key} f={f} value={card.settings[f.key]} accounts={accounts} onChange={(v) => onChange({ [f.key]: v })} />
      ))}
      <div className="dash-panel-foot">
        <button type="button" onClick={onDuplicate}><Copy /> Duplicate</button>
        <button type="button" className="is-danger" onClick={onRemove}><Trash2 /> Remove</button>
      </div>
    </div>
    </>,
    document.body,
  );
}

export function AddCardDialog({ onAdd, onClose, present }: { onAdd: (t: CardType) => void; onClose: () => void; present: Set<CardType> }) {
  const box = useRef<HTMLDivElement>(null);
  useEscapeClose(onClose);
  useFocusTrap(box);
  const groups = [...new Set(CARDS.map((c) => c.group))];
  return createPortal(
    <div role="presentation" className="modal-backdrop dash-gallery-bd" onClick={onClose}>
      <div ref={box} className="modal-content dash-gallery" role="dialog" aria-modal="true" aria-label="Add a card" onClick={(e) => e.stopPropagation()} data-testid="card-gallery">
        <div className="dash-panel-h"><b>Add a card</b><button type="button" onClick={onClose} aria-label="Close"><X /></button></div>
        <p className="dash-gallery-sub">Pick what you want to see. You can add a card type more than once, for example one activity list per account, and set its filters with the gear.</p>
        {groups.map((g) => (
          <section key={g}>
            <h4>{g}</h4>
            <div className="dash-gallery-grid">
              {CARDS.filter((c) => c.group === g).map((c) => (
                <button key={c.type} type="button" className="dash-gallery-item" onClick={() => onAdd(c.type)} data-card-type={c.type}>
                  <span className="dash-prev-wrap"><CardPreview type={c.type} /></span>
                  <b>{c.label}{present.has(c.type) && <small> · on the board</small>}</b>
                  <span>{c.hint}</span>
                  <i><Plus /> Add</i>
                </button>
              ))}
            </div>
          </section>
        ))}
      </div>
    </div>,
    document.body,
  );
}

export default function DashboardGrid({ dashboard, editing, onChange, render, accounts, accountName }: {
  dashboard: Dashboard;
  editing: boolean;
  onChange: (d: Dashboard) => void;
  /** The content of one card (the card's own header and body). */
  render: (card: Card) => ReactNode;
  accounts: AccountOption[];
  accountName: (id: number) => string;
}) {
  const [open, setOpen] = useState<string | null>(null);
  const [anchor, setAnchor] = useState<DOMRect | null>(null);
  const layout: Layout[] = useMemo(() => dashboard.cards.map((c) => {
    const m = metaOf(c.type);
    return { i: c.i, x: c.x, y: c.y, w: c.w, h: c.h, minW: m.min.w, minH: m.min.h };
  }), [dashboard]);

  return (
    <Grid
      className={`dash-grid${editing ? ' is-editing' : ''}`}
      layout={layout}
      cols={COLS}
      rowHeight={ROW}
      margin={[12, 12]}
      containerPadding={[0, 0]}
      isDraggable={editing}
      isResizable={editing}
      resizeHandles={HANDLES}
      draggableHandle=".dash-grip"
      compactType="vertical"
      onLayoutChange={(next) => {
        const changed = next.some((l) => {
          const c = dashboard.cards.find((x) => x.i === l.i);
          return c && (c.x !== l.x || c.y !== l.y || c.w !== l.w || c.h !== l.h);
        });
        if (changed) onChange(applyPositions(dashboard, next));
      }}
    >
      {dashboard.cards.map((card) => {
        const meta = metaOf(card.type);
        const filters = filterSummary(card, accountName);
        const design = String(card.settings.design ?? 'card');
        return (
          <div key={card.i} className={`dash-cell design-${design}`} data-card={card.type} data-card-id={card.i}>
            {editing && (
              <button type="button" className="dash-grip" aria-label={`Drag ${meta.label}`} title="Drag to move. Pull an edge or corner to resize.">
                <GripVertical />
              </button>
            )}
            <button type="button" className={`dash-gear${open === card.i ? ' is-open' : ''}`}
              onClick={(e) => { setAnchor(e.currentTarget.getBoundingClientRect()); setOpen(open === card.i ? null : card.i); }}
              aria-label={`Settings of ${meta.label}`} aria-expanded={open === card.i} title="Settings and filters of this card" data-testid="card-gear">
              <Settings2 />
            </button>
            {filters && <span className={`dash-filters ${ACCOUNT_NAME_CLASS}`} title="Filters of this card">{filters}</span>}
            <div className="dash-body" {...(editing ? { inert: '' } : {})}>{render(card)}</div>
            {open === card.i && (
              <SettingsPanel card={card} accounts={accounts} anchor={anchor}
                onChange={(change) => onChange(setSettings(dashboard, card.i, change))}
                onDuplicate={() => { onChange(duplicateCard(dashboard, card.i)); setOpen(null); }}
                onRemove={() => { onChange(removeCard(dashboard, card.i)); setOpen(null); }}
                onClose={() => setOpen(null)} />
            )}
          </div>
        );
      })}
    </Grid>
  );
}

export { addCard };
