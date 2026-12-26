/**
 * Home dashboard grid: cards on a 12-column grid that you move by dragging and resize from every side and corner
 * (react-grid-layout). "Edit dashboard" switches moving and resizing on; each card's gear opens its settings
 * (grouped into Display, Data, Size and style) with Duplicate, Reset and Remove; "Add card" opens the gallery of card types.
 * Controls of a card (move, settings, duplicate, remove) show on hover and on keyboard focus; Remove offers Undo.
 */
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import GridLayout, { WidthProvider, type Layout } from 'react-grid-layout';
import 'react-grid-layout/css/styles.css';
import 'react-resizable/css/styles.css';
import {
  AreaChart, BarChart3, CalendarRange, Check, ChartColumn, Circle, CircleDot, Columns3, Copy, Filter, Gauge, GripVertical, Hash, Layers, LayoutDashboard,
  LayoutGrid, LineChart, List, ListOrdered, MessageSquare, PanelTop, Plus, PieChart, RotateCcw, Rows3, Search, Settings2, Trash2, TrendingUp, Users, X,
} from 'lucide-react';
import { showUndoToast } from '../common/UndoToast';
import { useEscapeClose } from '../../hooks/useDialogClose';
import { useFocusTrap } from '../../hooks/useFocusTrap';
import { ACCOUNT_NAME_CLASS } from '../../utils/account/accountMask';
import CardPreview from './CardPreview';
import {
  ACCENTS, COLS, SIZE_PRESETS, accentColor, addCard, applyPositions, cardGroups, duplicateCard, filterCards, filterSummary, metaOf, removeCard,
  resetCard, resolveOverlaps, restoreCard, setSettings, setSize,
  type Card, type CardType, type Dashboard, type SettingField,
} from '../../utils/home/dashboard';

const Grid = WidthProvider(GridLayout);
const ROW = 40;
const HANDLES: Array<'s' | 'w' | 'e' | 'n' | 'sw' | 'nw' | 'se' | 'ne'> = ['s', 'w', 'e', 'n', 'sw', 'nw', 'se', 'ne'];

export interface AccountOption { id: number; name: string }

/** Little pictures for the choices of a card's view / chart, so the choice is a tile and not a plain list. */
const TILE_ICONS: Record<string, typeof List> = {
  bubbles: CircleDot, list: List, grid: LayoutGrid, board: Columns3, tiles: LayoutGrid, compact: Rows3, grouped: Layers, bars: BarChart3,
  donut: PieChart, trend: TrendingUp, numbers: Hash, area: AreaChart, line: LineChart,
  gauge: Gauge, funnel: Filter, top: ListOrdered, timeline: CalendarRange, columns: ChartColumn, stacked: ChartColumn, accounts: Users,
  summary: LayoutDashboard, card: PanelTop, chips: MessageSquare, round: Circle, row: Rows3,
};
/** Settings that change how a card looks (tab "Display"); everything else filters the data (tab "Data"). */
const DISPLAY_KEYS = new Set(['view', 'chart', 'design', 'tiles', 'series', 'metrics', 'drop', 'suggestions', 'hot', 'competitors']);

function ViewTiles({ f, value, onChange }: { f: SettingField; value: unknown; onChange: (v: unknown) => void }) {
  return (
    <div className="dash-f" role="radiogroup" aria-label={f.label}>
      <span>{f.label}</span>
      <div className="dash-tiles">
        {f.options?.map((o) => {
          const Icon = TILE_ICONS[o.value] ?? LayoutGrid;
          const on = String(value ?? '') === o.value;
          return (
            <button key={o.value} type="button" role="radio" aria-checked={on} className={`dash-tile${on ? ' is-on' : ''}`} onClick={() => onChange(o.value)}>
              <Icon aria-hidden="true" /><span>{o.label}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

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
          ? <input value={String(value ?? '')} placeholder={f.placeholder} data-suggest={f.key === 'prompt' || undefined} maxLength={300} onChange={(e) => onChange(e.target.value)} />
          : <textarea value={String(value ?? '')} placeholder={f.placeholder} data-suggest={f.key === 'own' || undefined} rows={4} maxLength={1200} onChange={(e) => onChange(e.target.value)} />}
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
  if (f.kind === 'select' && (f.key === 'view' || f.key === 'chart') && (f.options?.length ?? 0) <= 8) return <ViewTiles f={f} value={value} onChange={onChange} />;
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

type Tab = 'display' | 'data' | 'style';

function SettingsPanel({ card, accounts, onChange, onSize, onReset, onDuplicate, onRemove, onClose, anchor }: {
  card: Card; accounts: AccountOption[]; onChange: (c: Record<string, unknown>) => void; onSize: (w: number, h: number) => void; onReset: () => void;
  onDuplicate: () => void; onRemove: () => void; onClose: () => void;
  /** The gear's place on the screen: the panel opens below it, inside the window, above every card. */
  anchor: DOMRect | null;
}) {
  const meta = metaOf(card.type);
  const box = useRef<HTMLDivElement>(null);
  const [tab, setTab] = useState<Tab>('display');
  useEscapeClose(onClose);
  useFocusTrap(box);
  const display = meta.fields.filter((f) => DISPLAY_KEYS.has(f.key));
  const data = meta.fields.filter((f) => !DISPLAY_KEYS.has(f.key));
  const tabs: { id: Tab; label: string }[] = [{ id: 'display', label: 'Display' }, ...(data.length ? [{ id: 'data' as Tab, label: 'Data' }] : []), { id: 'style', label: 'Size & style' }];
  const width = Math.min(340, window.innerWidth - 24);
  // opens below the gear; a gear low on the screen moves the panel up so that it keeps room (about 440 px) and stays in the window
  const top = anchor ? Math.max(12, Math.min(anchor.bottom + 6, window.innerHeight - 12 - Math.min(440, window.innerHeight - 24))) : 0;
  const pos = anchor
    ? { position: 'fixed' as const, top, left: Math.max(12, Math.min(anchor.right - width, window.innerWidth - width - 12)), width, maxHeight: window.innerHeight - top - 12 }
    : undefined;
  const preset = SIZE_PRESETS.find((p) => p.w === card.w && p.h === card.h)?.id;
  const accent = String(card.settings.accent ?? '');
  const field = (f: SettingField) => <Field key={f.key} f={f} value={card.settings[f.key]} accounts={accounts} onChange={(v) => onChange({ [f.key]: v })} />;
  return createPortal(
    <>
    <div role="presentation" className="dash-panel-veil" onMouseDown={onClose} />
    <div className="dash-panel" ref={box} role="dialog" aria-label={`${meta.label} settings`} data-testid="card-settings" style={pos}
      onMouseDown={(e) => e.stopPropagation()}>
      <div className="dash-panel-h">
        <span className="dash-prev-wrap dash-prev-sm"><CardPreview type={card.type} /></span>
        <span className="dash-panel-t"><b>{meta.label}</b><small>Changes show on the card at once</small></span>
        <button type="button" onClick={onClose} aria-label="Close"><X /></button>
      </div>
      <div className="dash-tabs" role="tablist" aria-label="Settings sections">
        {tabs.map((t) => (
          <button key={t.id} type="button" role="tab" aria-selected={tab === t.id} className={tab === t.id ? 'is-on' : ''} onClick={() => setTab(t.id)}>{t.label}</button>
        ))}
      </div>
      <div className="dash-panel-body">
        {tab === 'display' && (
          <>
            <label className="dash-f">
              <span>Title</span>
              <input value={String(card.settings.title ?? '')} placeholder={meta.label} data-suggest maxLength={60} onChange={(e) => onChange({ title: e.target.value })} />
            </label>
            {display.map(field)}
          </>
        )}
        {tab === 'data' && data.map(field)}
        {tab === 'style' && (
          <>
            <div className="dash-f">
              <span>Size · {card.w} wide, {card.h} high</span>
              <div className="dash-chips">
                {SIZE_PRESETS.map((p) => (
                  <button key={p.id} type="button" className={`dash-chip${preset === p.id ? ' is-on' : ''}`} onClick={() => onSize(p.w, p.h)} title={`${p.w} columns, ${p.h} rows`}>
                    {p.label}<small>{p.w}×{p.h}</small>
                  </button>
                ))}
              </div>
            </div>
            <div className="dash-f" role="radiogroup" aria-label="Accent colour">
              <span>Accent colour</span>
              <div className="dash-swatches">
                <button type="button" role="radio" aria-checked={!accent} className={`dash-swatch is-none${!accent ? ' is-on' : ''}`} onClick={() => onChange({ accent: '' })} title="No accent"><X aria-hidden="true" /></button>
                {ACCENTS.map((a) => (
                  <button key={a.id} type="button" role="radio" aria-checked={accent === a.id} className={`dash-swatch${accent === a.id ? ' is-on' : ''}`}
                    style={{ background: a.color }} onClick={() => onChange({ accent: a.id })} title={a.label} aria-label={a.label}>
                    {accent === a.id && <Check aria-hidden="true" />}
                  </button>
                ))}
              </div>
            </div>
            <div className="dash-f" role="radiogroup" aria-label="Padding">
              <span>Padding</span>
              <div className="dash-seg">
                {[['normal', 'Normal'], ['compact', 'Compact']].map(([v, l]) => (
                  <button key={v} type="button" role="radio" aria-checked={(card.settings.pad ?? 'normal') === v} className={(card.settings.pad ?? 'normal') === v ? 'is-on' : ''} onClick={() => onChange({ pad: v })}>{l}</button>
                ))}
              </div>
            </div>
            <label className="dash-f dash-f-toggle">
              <input type="checkbox" checked={Boolean(card.settings.hideHeader)} onChange={(e) => onChange({ hideHeader: e.target.checked })} />
              <span>Hide the card header</span>
            </label>
          </>
        )}
      </div>
      <div className="dash-panel-foot">
        <button type="button" onClick={onDuplicate}><Copy /> Duplicate</button>
        <button type="button" onClick={onReset} title="Back to the settings this card started with"><RotateCcw /> Reset</button>
        <button type="button" className="is-danger" onClick={onRemove}><Trash2 /> Remove</button>
      </div>
    </div>
    </>,
    document.body,
  );
}

export function AddCardDialog({ onAdd, onClose, present, counts }: { onAdd: (t: CardType) => void; onClose: () => void; present: Set<CardType>; counts?: Map<CardType, number> }) {
  const box = useRef<HTMLDivElement>(null);
  const [q, setQ] = useState('');
  const [group, setGroup] = useState<string | null>(null);
  useEscapeClose(onClose);
  useFocusTrap(box);
  const shown = filterCards(q, group);
  const groups = cardGroups().filter((g) => shown.some((c) => c.group === g));
  return createPortal(
    <div role="presentation" className="modal-backdrop dash-gallery-bd" onClick={onClose}>
      <div ref={box} className="modal-content dash-gallery" role="dialog" aria-modal="true" aria-label="Add a card" onClick={(e) => e.stopPropagation()} data-testid="card-gallery">
        <div className="dash-panel-h"><b>Add a card</b><button type="button" onClick={onClose} aria-label="Close"><X /></button></div>
        <p className="dash-gallery-sub">Pick what you want to see. You can add a card type more than once, for example one activity list per account, and set its filters with the gear. A new card takes the first free place.</p>
        <div className="dash-gallery-tools">
          <label className="dash-search"><Search aria-hidden="true" />
            <input type="search" autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search cards, e.g. overdue, chart, pipeline" aria-label="Search cards" data-testid="card-search" />
          </label>
          <div className="dash-chips" role="group" aria-label="Category">
            {[null, ...cardGroups()].map((g) => (
              <button key={g ?? 'all'} type="button" className={`dash-chip${group === g ? ' is-on' : ''}`} aria-pressed={group === g} onClick={() => setGroup(g)}>{g ?? 'All'}</button>
            ))}
          </div>
        </div>
        {groups.length === 0 && <p className="dash-gallery-empty">No card matches "{q}". Try another word or clear the category.</p>}
        {groups.map((g) => (
          <section key={g}>
            <h4>{g}</h4>
            <div className="dash-gallery-grid">
              {shown.filter((c) => c.group === g).map((c) => (
                <button key={c.type} type="button" className="dash-gallery-item" onClick={() => onAdd(c.type)} data-card-type={c.type}>
                  <span className="dash-prev-wrap"><CardPreview type={c.type} /></span>
                  <b>{c.label}{present.has(c.type) && <em className="dash-added"><Check aria-hidden="true" /> On the board{(counts?.get(c.type) ?? 0) > 1 ? ` ×${counts?.get(c.type)}` : ''}</em>}</b>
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
  // Undo of a removal runs seconds later: it must work on the board as it is then, not as it was
  const latest = useRef(dashboard);
  latest.current = dashboard;
  useEffect(() => { if (!editing) setOpen(null); }, [editing]);
  const layout: Layout[] = useMemo(() => dashboard.cards.map((c) => {
    const m = metaOf(c.type);
    return { i: c.i, x: c.x, y: c.y, w: c.w, h: c.h, minW: m.min.w, minH: m.min.h };
  }), [dashboard]);

  const remove = (card: Card) => {
    const index = dashboard.cards.findIndex((c) => c.i === card.i);
    onChange(removeCard(dashboard, card.i));
    setOpen(null);
    showUndoToast({ message: `Removed "${String(card.settings.title || metaOf(card.type).label)}".`, onUndo: () => onChange(restoreCard(latest.current, card, index)) });
  };
  // keyboard: arrows move a card by one cell, Shift+arrows resize it (the grip is the card's handle)
  const nudge = (card: Card, e: React.KeyboardEvent) => {
    const k = e.key;
    if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(k)) return;
    e.preventDefault();
    const dx = k === 'ArrowLeft' ? -1 : k === 'ArrowRight' ? 1 : 0;
    const dy = k === 'ArrowUp' ? -1 : k === 'ArrowDown' ? 1 : 0;
    const m = metaOf(card.type);
    const w = e.shiftKey ? Math.max(m.min.w, Math.min(COLS, card.w + dx)) : card.w;
    const h = e.shiftKey ? Math.max(m.min.h, card.h + dy) : card.h;
    const x = e.shiftKey ? Math.min(card.x, COLS - w) : Math.max(0, Math.min(COLS - card.w, card.x + dx));
    const y = e.shiftKey ? card.y : Math.max(0, card.y + dy);
    const next = applyPositions(dashboard, [{ i: card.i, x, y, w, h }]);
    onChange(dashboard.free ? { ...next, cards: resolveOverlaps(next.cards) } : next);
  };

  return (
    <Grid
      className={`dash-grid${editing ? ' is-editing' : ''}${dashboard.free ? ' is-free' : ''}`}
      layout={layout}
      cols={COLS}
      rowHeight={ROW}
      margin={[12, 12]}
      containerPadding={[0, 0]}
      isDraggable={editing}
      isResizable={editing}
      resizeHandles={HANDLES}
      draggableHandle=".dash-grip"
      compactType={dashboard.free ? null : 'vertical'}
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
        const acc = accentColor(card);
        const cls = ['dash-cell', `design-${design}`, acc ? 'has-accent' : '', card.settings.hideHeader ? 'hdr-off' : '', card.settings.pad === 'compact' ? 'pad-compact' : ''].filter(Boolean).join(' ');
        return (
          <div key={card.i} className={cls} style={acc ? ({ '--dash-acc': acc } as React.CSSProperties) : undefined} data-card={card.type} data-card-id={card.i}>
            {editing && (
              <button type="button" className="dash-grip" aria-label={`Move ${meta.label}: drag, or use the arrow keys; Shift and arrows resize`} title="Drag to move (arrow keys too). Pull an edge or corner to resize; Shift + arrows resize."
                onKeyDown={(e) => nudge(card, e)}>
                <GripVertical />
              </button>
            )}
            <span className="dash-tools">
              {editing && (
                <>
                  <button type="button" className="dash-tool" onClick={() => onChange(duplicateCard(dashboard, card.i))} aria-label={`Duplicate ${meta.label}`} title="Duplicate this card"><Copy /></button>
                  <button type="button" className="dash-tool is-danger" onClick={() => remove(card)} aria-label={`Remove ${meta.label}`} title="Remove this card (you can undo it)" data-testid="card-remove"><X /></button>
                </>
              )}
              <button type="button" className={`dash-tool dash-gear${open === card.i ? ' is-open' : ''}`}
                onClick={(e) => { setAnchor(e.currentTarget.getBoundingClientRect()); setOpen(open === card.i ? null : card.i); }}
                aria-label={`Settings of ${meta.label}`} aria-expanded={open === card.i} title="Settings and filters of this card" data-testid="card-gear">
                <Settings2 />
              </button>
            </span>
            {filters && <span className={`dash-filters ${ACCOUNT_NAME_CLASS}`} title="Filters of this card">{filters}</span>}
            <div className="dash-body" {...(editing ? { inert: '' } : {})}>{render(card)}</div>
            {open === card.i && (
              <SettingsPanel card={card} accounts={accounts} anchor={anchor}
                onChange={(change) => onChange(setSettings(dashboard, card.i, change))}
                onSize={(w, h) => onChange(setSize(dashboard, card.i, w, h))}
                onReset={() => {
                  const before = dashboard;
                  onChange(resetCard(dashboard, card.i));
                  showUndoToast({ message: `${meta.label} is back to its start settings.`, onUndo: () => onChange(setSettings(latest.current, card.i, before.cards.find((c) => c.i === card.i)?.settings ?? {})) });
                }}
                onDuplicate={() => { onChange(duplicateCard(dashboard, card.i)); setOpen(null); }}
                onRemove={() => remove(card)}
                onClose={() => setOpen(null)} />
            )}
          </div>
        );
      })}
    </Grid>
  );
}

export { addCard };
