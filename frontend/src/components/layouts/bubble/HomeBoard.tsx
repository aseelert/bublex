/**
 * Home board that can be edited ("Edit dashboard"): the cards are given as <Slot id="..."> children; the board shows
 * them in the saved order and width. In edit mode every card gets a toolbar (drag handle, move up/down, width, hide),
 * its content stops reacting to clicks, and a tray lists the hidden cards to add back. Drag works with the mouse and,
 * through the handle, with the keyboard (Space, arrows, Space).
 */
import { Children, isValidElement, type ReactElement, type ReactNode } from 'react';
import { DndContext, KeyboardSensor, PointerSensor, closestCenter, useSensor, useSensors, type DragEndEvent } from '@dnd-kit/core';
import { SortableContext, rectSortingStrategy, sortableKeyboardCoordinates, useSortable } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { ArrowDown, ArrowUp, EyeOff, GripVertical, Plus } from 'lucide-react';
import { SIZES, WIDGETS, moveWidget, setWidget, sizeClass, stepWidget, type HomeLayout, type WidgetId, type WidgetSize } from '../../../utils/home/homeLayout';

/** Marks one card of the board. Renders its children; the board decides where and how wide. */
export function Slot({ children }: { id: WidgetId; children: ReactNode }) {
  return <>{children}</>;
}

const label = (id: WidgetId) => WIDGETS.find((w) => w.id === id)?.label ?? id;

function SortableSlot({ id, size, editing, first, last, onChange, layout, children }: {
  id: WidgetId; size: WidgetSize; editing: boolean; first: boolean; last: boolean;
  layout: HomeLayout; onChange: (next: HomeLayout) => void; children: ReactNode;
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id, disabled: !editing });
  const style = { transform: CSS.Transform.toString(transform), transition };
  return (
    <div ref={setNodeRef} style={style} className={`bx-slot ${sizeClass(size)}${editing ? ' is-editing' : ''}${isDragging ? ' is-dragging' : ''}`}
      data-widget={id}>
      {editing && (
        <div className="bx-slot-bar" role="toolbar" aria-label={`${label(id)} card`}>
          <button type="button" className="bx-slot-grip" {...attributes} {...listeners} aria-label={`Drag ${label(id)} to another place`} title="Drag to move">
            <GripVertical />
          </button>
          <b>{label(id)}</b>
          <span className="bx-slot-gap" />
          <button type="button" onClick={() => onChange(stepWidget(layout, id, -1))} disabled={first} aria-label={`Move ${label(id)} up`} title="Move up"><ArrowUp /></button>
          <button type="button" onClick={() => onChange(stepWidget(layout, id, 1))} disabled={last} aria-label={`Move ${label(id)} down`} title="Move down"><ArrowDown /></button>
          <select value={size} onChange={(e) => onChange(setWidget(layout, id, { size: e.target.value as WidgetSize }))} aria-label={`Width of ${label(id)}`} title="Width">
            {SIZES.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
          </select>
          <button type="button" onClick={() => onChange(setWidget(layout, id, { hidden: true }))} aria-label={`Hide ${label(id)}`} title="Hide this card"><EyeOff /></button>
        </div>
      )}
      <div className="bx-slot-body" {...(editing ? { inert: '' } : {})}>{children}</div>
    </div>
  );
}

export default function HomeBoard({ layout, editing, onChange, children }: {
  layout: HomeLayout; editing: boolean; onChange: (next: HomeLayout) => void; children: ReactNode;
}) {
  const cards = new Map<string, ReactNode>();
  Children.toArray(children).forEach((child) => {
    if (isValidElement(child) && (child as ReactElement<{ id?: string }>).props.id) {
      const el = child as ReactElement<{ id: string; children: ReactNode }>;
      cards.set(el.props.id, el.props.children);
    }
  });
  const available = layout.filter((w) => cards.has(w.id));
  const visible = available.filter((w) => !w.hidden);
  const hidden = available.filter((w) => w.hidden);
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }), useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }));
  const onDragEnd = (e: DragEndEvent) => {
    if (!e.over || e.active.id === e.over.id) return;
    onChange(moveWidget(layout, e.active.id as WidgetId, layout.findIndex((w) => w.id === e.over!.id)));
  };

  return (
    <>
      {editing && (
        <div className="bx-edit-tray b12" data-testid="home-edit-tray">
          <span className="bx-edit-hint">Drag cards by the handle, change their width, or hide them.</span>
          {hidden.length > 0 && <span className="bx-edit-add-h">Add a card:</span>}
          {hidden.map((w) => (
            <button key={w.id} type="button" className="bx-edit-add" onClick={() => onChange(moveWidget(setWidget(layout, w.id, { hidden: false }), w.id, 0))}
              title={WIDGETS.find((x) => x.id === w.id)?.hint}>
              <Plus /> {label(w.id)}
            </button>
          ))}
        </div>
      )}
      <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
        <SortableContext items={visible.map((w) => w.id)} strategy={rectSortingStrategy}>
          {visible.map((w, i) => (
            <SortableSlot key={w.id} id={w.id} size={w.size} editing={editing} first={i === 0} last={i === visible.length - 1} layout={layout} onChange={onChange}>
              {cards.get(w.id)}
            </SortableSlot>
          ))}
        </SortableContext>
      </DndContext>
      {visible.length === 0 && (
        <p className="bx-none b12">All cards are hidden. Click <b>Edit dashboard</b> to add some back.</p>
      )}
    </>
  );
}
