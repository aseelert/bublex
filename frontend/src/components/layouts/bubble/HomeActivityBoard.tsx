import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Link } from 'react-router-dom';
import { DndContext, DragOverlay, PointerSensor, pointerWithin, useDraggable, useDroppable, useSensor, useSensors, type DragEndEvent } from '@dnd-kit/core';
import { Check, ChevronDown, Eye, EyeOff } from 'lucide-react';
import type { ActionItem, ActionItemStatus } from '../../../types';
import { updateActionItem } from '../../../services/api/action-items.api';
import { showUndoToast } from '../../common/UndoToast';
import { showToast } from '../../common/Toast';
import { parseEditConflict, withExpectedUpdatedAt } from '../../../utils/editConflict';
import { PersonalLock } from '../../common/IncludePrivateChip';
import { PRIVATE_ACTIVITY_TITLE, toggleUnhidden, useUnhiddenRows } from '../../../utils/account/personalAccounts';
import { ACCOUNT_NAME_CLASS } from '../../../utils/account/accountMask';
import { activityPrivacyKey, HOME_BOARD_STATUSES, homeBoardColumns } from './homeBoardColumns';

/**
 * The Activities card on Home: Open, In progress and Done. A card's status changes by dragging it into another
 * column or with its status button (keyboard too), with Undo. Activities of personal accounts are masked as
 * "Private activity" until their eye is clicked, like on Today and in the bell.
 */
export default function HomeActivityBoard({
  items,
  onItemsChange,
  isPersonalAccount,
  accountName,
  fmtDue,
  isOverdue,
}: {
  items: ActionItem[];
  onItemsChange: (update: (prev: ActionItem[]) => ActionItem[]) => void;
  isPersonalAccount: (accountId: number) => boolean;
  accountName: (accountId: number) => string;
  fmtDue: (d?: string) => string;
  isOverdue: (a: ActionItem) => boolean;
}) {
  const unhidden = useUnhiddenRows();
  const [dragId, setDragId] = useState<number | null>(null);
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }));
  const columns = homeBoardColumns(items);
  const masked = (a: ActionItem) => isPersonalAccount(a.account_id) && !unhidden.has(activityPrivacyKey(a.id));

  const setStatus = async (item: ActionItem, status: ActionItemStatus) => {
    if (item.status === status) return;
    const before = item.status;
    const patch = (s: ActionItemStatus) => onItemsChange((prev) => prev.map((x) => (x.id === item.id ? { ...x, status: s } : x)));
    patch(status);
    try {
      const saved = await updateActionItem(item.id, { status });
      onItemsChange((prev) => prev.map((x) => (x.id === item.id ? { ...x, ...saved } : x)));
      const label = HOME_BOARD_STATUSES.find((s) => s.key === status)?.label ?? status;
      showUndoToast({
        message: masked(item) ? `Private activity moved to ${label}.` : `"${item.title}" moved to ${label}.`,
        onUndo: async () => {
          try {
            const back = await updateActionItem(item.id, withExpectedUpdatedAt({ status: before }, saved.updated_at));
            onItemsChange((prev) => prev.map((x) => (x.id === item.id ? { ...x, ...back } : x)));
          } catch (err) {
            const current = parseEditConflict<ActionItem>(err)?.current;
            if (current) onItemsChange((prev) => prev.map((x) => (x.id === item.id ? { ...x, ...current } : x)));
            showToast(current ? 'Not undone: the activity was changed in the meantime.' : 'The status could not be changed.', 'error');
          }
        },
      });
    } catch {
      patch(before);
      showToast('The status could not be changed.', 'error');
    }
  };

  const onDragEnd = (e: DragEndEvent) => {
    setDragId(null);
    const item = items.find((a) => a.id === Number(e.active.id));
    const target = e.over?.id as ActionItemStatus | undefined;
    if (item && target) void setStatus(item, target);
  };
  const dragged = dragId !== null ? items.find((a) => a.id === dragId) : undefined;

  return (
    <DndContext sensors={sensors} collisionDetection={pointerWithin}
      onDragStart={(e) => setDragId(Number(e.active.id))} onDragEnd={onDragEnd} onDragCancel={() => setDragId(null)}>
      <div className="bx-cols" data-testid="home-activity-board">
        {columns.map((c) => (
          <Column key={c.key} status={c.key} label={c.label} tint={c.tint} dragging={dragId !== null}>
            {c.rows.slice(0, 3).map((a) => (
              <BoardCard key={a.id} item={a} masked={masked(a)} personal={isPersonalAccount(a.account_id)}
                accountName={accountName(a.account_id)} due={fmtDue(a.due_date)} overdue={isOverdue(a)}
                onStatus={(s) => void setStatus(a, s)} />
            ))}
            {c.rows.length === 0 && <p className="bx-none">{dragId !== null ? 'Drop here' : 'Nothing here'}</p>}
          </Column>
        ))}
      </div>
      <DragOverlay dropAnimation={null}>
        {dragged && <div className="bx-kc bx-kc-ghost"><b>{masked(dragged) ? PRIVATE_ACTIVITY_TITLE : dragged.title}</b></div>}
      </DragOverlay>
    </DndContext>
  );
}

function Column({ status, label, tint, dragging, children }: { status: ActionItemStatus; label: string; tint: string; dragging: boolean; children: React.ReactNode }) {
  const drop = useDroppable({ id: status });
  return (
    <div ref={drop.setNodeRef} style={{ background: tint }} className={`bx-col${drop.isOver ? ' is-over' : ''}${dragging ? ' is-target' : ''}`}
      data-status={status}>
      <h4>{label}</h4>
      {children}
    </div>
  );
}

function BoardCard({ item, masked, personal, accountName, due, overdue, onStatus }: {
  item: ActionItem; masked: boolean; personal: boolean; accountName: string; due: string; overdue: boolean;
  onStatus: (s: ActionItemStatus) => void;
}) {
  const drag = useDraggable({ id: item.id });
  return (
    <div ref={drag.setNodeRef} {...drag.listeners}
      className={`bx-kc-wrap${drag.isDragging ? ' is-dragging' : ''}${masked ? ' private-row' : ''}${personal ? ' has-eye' : ''}`} data-activity={item.id}>
      <Link to={`/activity?edit=${item.id}`} className="bx-kc" title={masked ? 'Open the private activity' : item.title}>
        {masked ? (
          <b className="private-row-title"><PersonalLock className="!ml-0" />{PRIVATE_ACTIVITY_TITLE}</b>
        ) : (
          <b>{personal && <PersonalLock className="!ml-0 !mr-1" />}{item.title}</b>
        )}
        <small>
          {masked ? 'Personal account' : <span className={ACCOUNT_NAME_CLASS}>{accountName}</span>}
          {item.due_date ? ' · ' : ''}
          <span className={overdue ? 'od' : ''}>{overdue ? 'Overdue · ' : ''}{due}</span>
        </small>
      </Link>
      <div className="bx-kc-tools">
        {personal && (
          <button type="button" className="private-eye" onClick={(e) => { e.stopPropagation(); toggleUnhidden(activityPrivacyKey(item.id)); }}
            title={masked ? 'Show this private activity' : 'Hide it again'} aria-label={masked ? 'Show this private activity' : 'Hide this private activity'}>
            {masked ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
          </button>
        )}
        <StatusMenu status={item.status} onPick={onStatus} label={masked ? PRIVATE_ACTIVITY_TITLE : item.title} />
      </div>
    </div>
  );
}

function StatusMenu({ status, onPick, label }: { status: ActionItemStatus; onPick: (s: ActionItemStatus) => void; label: string }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const btnRef = useRef<HTMLButtonElement>(null);
  const backToButton = () => { setOpen(false); btnRef.current?.focus({ preventScroll: true }); };
  const onMenuKey = (e: React.KeyboardEvent<HTMLDivElement>) => {
    e.stopPropagation(); // the card listens to keys for dragging
    if (e.key === 'Escape' || e.key === 'Tab') { backToButton(); return; } // Tab goes on from the button
    const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
    if (!step) return;
    e.preventDefault();
    const rows = [...e.currentTarget.querySelectorAll<HTMLElement>('button')];
    rows[(rows.indexOf(document.activeElement as HTMLElement) + step + rows.length) % rows.length].focus({ preventScroll: true });
  };
  // Next to the button but outside the column, which scrolls and would cut it off
  useLayoutEffect(() => {
    const menu = menuRef.current, btn = ref.current?.getBoundingClientRect();
    if (!open || !menu || !btn) return;
    const { offsetHeight: h, offsetWidth: w } = menu;
    const below = btn.bottom + 4;
    menu.style.top = `${below + h > window.innerHeight - 8 ? Math.max(8, btn.top - h - 4) : below}px`;
    menu.style.left = `${Math.max(8, btn.right - w)}px`;
    menu.querySelector<HTMLElement>('[aria-checked="true"]')?.focus({ preventScroll: true });
  }, [open]);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node) && !menuRef.current?.contains(e.target as Node)) setOpen(false); };
    const away = () => { if (menuRef.current?.contains(document.activeElement)) btnRef.current?.focus({ preventScroll: true }); setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', esc);
    window.addEventListener('scroll', away, true);
    window.addEventListener('resize', away);
    return () => { document.removeEventListener('mousedown', close); document.removeEventListener('keydown', esc); window.removeEventListener('scroll', away, true); window.removeEventListener('resize', away); };
  }, [open]);
  return (
    <div className="bx-kc-status" ref={ref} onPointerDown={(e) => e.stopPropagation()}>
      <button type="button" ref={btnRef} className="bx-kc-st-btn" aria-haspopup="menu" aria-expanded={open}
        aria-label={`Change the status of ${label}`} title="Change the status"
        onClick={(e) => { e.stopPropagation(); setOpen((v) => !v); }}>
        <i className={`st-dot st-${status}`} aria-hidden="true" /><ChevronDown className="w-3 h-3" />
      </button>
      {open && createPortal(
        <div className="bx-kc-menu" role="menu" ref={menuRef} onKeyDown={onMenuKey}>
          {HOME_BOARD_STATUSES.map((s) => (
            <button key={s.key} type="button" role="menuitemradio" aria-checked={s.key === status}
              onClick={(e) => { e.stopPropagation(); backToButton(); onPick(s.key); }}>
              <i className={`st-dot st-${s.key}`} aria-hidden="true" />{s.label}{s.key === status && <Check className="w-3.5 h-3.5" />}
            </button>
          ))}
        </div>,
        document.body,
      )}
    </div>
  );
}
