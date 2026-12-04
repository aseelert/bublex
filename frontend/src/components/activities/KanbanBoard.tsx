/**
 * Kanban Board Component - Trello-inspired Design
 * ================================================
 *
 * Professional drag-and-drop Kanban board for action items.
 *
 * Features:
 *   - Trello-like visual design
 *   - Columns for each status (Open, In Progress, Completed, Cancelled)
 *   - Drag and drop between columns
 *   - Drag and drop within columns to reorder
 *   - Visual indicators for priority and due dates
 *   - Quick edit and delete
 *   - Consistent typography and spacing
 */

import { useState, useEffect } from 'react';
import {
  DndContext,
  DragEndEvent,
  DragOverlay,
  DragStartEvent,
  closestCorners,
  PointerSensor,
  useSensor,
  useSensors,
} from '@dnd-kit/core';
import { SortableContext, verticalListSortingStrategy, arrayMove } from '@dnd-kit/sortable';
import { useSortable } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { Plus, Trash2, Edit, Archive, ArchiveRestore, AlertCircle, Clock, UserX, Lock } from 'lucide-react';
import type { Account, ActionItem, ActionItemStatus } from '../../types';
import { Avatar, AvatarStack } from './PersonAvatar';
import { DUE_TONE_CLASS, archivedLabel, completedLabel, describeDue, splitPrivate } from './activityUtils';

interface KanbanBoardProps {
  actionItems: ActionItem[];
  onUpdate: (item: ActionItem) => Promise<void>;
  onDelete: (id: number) => Promise<void>;
  onEdit: (item: ActionItem) => void;
  /** Archive (true) or unarchive (false) an activity. Omit to hide the action. */
  onArchive?: (item: ActionItem, archived: boolean) => void;
  onPositionUpdate?: (id: number, position: number) => Promise<void>;
  orderBy?: 'position' | 'due_date' | 'created_at';
  filterStatuses?: ActionItemStatus[];
  accounts?: Account[];
  maskAccountNames?: boolean;
  /** Bubble layout: the + of a column creates an activity with that status. */
  onAdd?: (status: ActionItemStatus) => void;
  /** Activities of personal accounts go into a separate "Private" box at the end of each column. */
  isPersonal?: (accountId: number) => boolean;
}

const COLUMNS: {
  id: ActionItemStatus;
  title: string;
  bgClass: string;
  headerBgClass: string;
  borderClass: string;
}[] = [
  {
    id: 'open',
    title: 'Open',
    bgClass: 'bg-status-open',
    headerBgClass: 'bg-status-open-header',
    borderClass: 'border-status-open-border'
  },
  {
    id: 'in_progress',
    title: 'In Progress',
    bgClass: 'bg-status-progress',
    headerBgClass: 'bg-status-progress-header',
    borderClass: 'border-status-progress-border'
  },
  {
    id: 'completed',
    title: 'Completed',
    bgClass: 'bg-status-completed',
    headerBgClass: 'bg-status-completed-header',
    borderClass: 'border-status-completed-border'
  },
  {
    id: 'cancelled',
    title: 'Cancelled',
    bgClass: 'bg-status-cancelled',
    headerBgClass: 'bg-status-cancelled-header',
    borderClass: 'border-status-cancelled-border'
  },
];

function KanbanCard({ item, onEdit, onDelete, onArchive, accountName }: {
  item: ActionItem;
  accountName?: string;
  onEdit: () => void;
  onDelete: () => void;
  onArchive?: (archived: boolean) => void;
}) {
  const {
    attributes,
    listeners,
    setNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id: item.id });

  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0.5 : 1,
  };

  const due = describeDue(item);
  const owners = item.assigned_persons || [];
  const archived = item.is_archived ?? false;
  const completedText = completedLabel(item);

  return (
    <div
      ref={setNodeRef}
      style={style}
      {...attributes}
      {...listeners}
      className={`kb-card bg-surface rounded-lg shadow-sm hover:shadow-md transition-all cursor-pointer group mb-2 ${archived ? 'opacity-60' : ''}`}
    >
      {/* Card Content */}
      <div className="p-3">
        {/* Title and Actions */}
        <div className="flex items-start justify-between gap-2 mb-2">
          <div className="flex-1 min-w-0">
            <h4 className="font-medium text-sm leading-5 text-apple-gray-800 break-words">
              {item.title}
            </h4>
            {accountName && <div className="kb-acc">{accountName}</div>}
          </div>
          <div className="flex items-center gap-0.5 opacity-0 group-hover:opacity-100 transition-opacity">
            <button
              onClick={(e) => {
                e.stopPropagation();
                onEdit();
              }}
              className="p-1.5 hover:bg-apple-gray-100 rounded transition-colors"
              title="Edit"
            >
              <Edit className="w-3.5 h-3.5 text-apple-gray-600" />
            </button>
            {onArchive && (
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  onArchive(!archived);
                }}
                className="p-1.5 hover:bg-apple-gray-100 rounded transition-colors"
                title={archived ? 'Unarchive' : 'Archive'}
              >
                {archived ? <ArchiveRestore className="w-3.5 h-3.5 text-apple-gray-600" /> : <Archive className="w-3.5 h-3.5 text-apple-gray-600" />}
              </button>
            )}
            <button
              onClick={(e) => {
                e.stopPropagation();
                onDelete();
              }}
              className="p-1.5 hover:bg-error-light rounded transition-colors"
              title="Delete"
            >
              <Trash2 className="w-3.5 h-3.5 text-error" />
            </button>
          </div>
        </div>

        {/* Description */}
        {item.description && (
          <p className="text-xs leading-5 text-apple-gray-600 mb-3 line-clamp-2">
            {item.description}
          </p>
        )}

        {/* Metadata Footer: due date left, owners right */}
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 min-w-0">
            {archived && (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-apple-gray-100 text-apple-gray-600 text-[11px] font-medium">
                <Archive className="w-3 h-3" />
                {archivedLabel(item)}
              </span>
            )}
            {completedText && (
              <span className="inline-flex items-center px-2 py-0.5 rounded-full bg-apple-gray-50 text-apple-gray-500 text-[11px]">
                {completedText}
              </span>
            )}
            {due && (
              <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full border text-[11px] font-medium ${DUE_TONE_CLASS[due.tone]}`}>
                {due.tone === 'overdue' ? <AlertCircle className="w-3 h-3" /> : <Clock className="w-3 h-3" />}
                {due.label}
              </span>
            )}
          </div>

          {owners.length === 0 ? (
            <span className="inline-flex items-center gap-1 text-[11px] text-amber-700 bg-amber-50 border border-dashed border-amber-300 rounded-full px-2 py-0.5">
              <UserX className="w-3 h-3" />
              Unassigned
            </span>
          ) : owners.length === 1 ? (
            <div className="flex items-center gap-1.5 min-w-0" title={owners[0].name}>
              <Avatar name={owners[0].name} size="xs" />
              <span className="text-[11px] font-medium text-apple-gray-700 truncate max-w-[7rem]">{owners[0].name}</span>
            </div>
          ) : (
            <AvatarStack names={owners.map((p) => p.name)} size="xs" />
          )}
        </div>
      </div>
    </div>
  );
}

function KanbanColumn({
  column,
  items,
  onEdit,
  onDelete,
  onArchive,
  accountOf,
  onAdd,
  isPersonal
}: {
  column: typeof COLUMNS[0];
  isPersonal?: (accountId: number) => boolean;
  accountOf?: (item: ActionItem) => string | undefined;
  onAdd?: () => void;
  items: ActionItem[];
  onEdit: (item: ActionItem) => void;
  onDelete: (id: number) => void;
  onArchive?: (item: ActionItem, archived: boolean) => void;
}) {
  const split = splitPrivate(items, isPersonal ?? (() => false));
  const card = (item: ActionItem) => (
    <KanbanCard
      key={item.id}
      item={item}
      onEdit={() => onEdit(item)}
      onDelete={() => onDelete(item.id)}
      onArchive={onArchive && ((archived) => onArchive(item, archived))}
      accountName={accountOf?.(item)}
    />
  );
  return (
    <div className={`flex-shrink-0 w-[300px] kb-col kb-col-${column.id}`}>
      {/* Column Container */}
      <div className={`rounded-xl h-full flex flex-col ${column.bgClass}`}>
        {/* Column Header */}
        <div className={`px-3 py-2.5 rounded-t-xl ${column.headerBgClass}`}>
          <div className="flex items-center justify-between">
            <h3 className="font-semibold text-sm text-apple-gray-800">
              {column.title}
            </h3>
            <span className="inline-flex items-center justify-center min-w-[24px] h-[24px] px-2 rounded-full text-xs font-semibold text-apple-gray-700 bg-apple-gray-100">
              {items.length}
            </span>
            {onAdd && (
              <button type="button" className="kb-add" onClick={onAdd} title={`New activity in ${column.title}`} aria-label={`New activity in ${column.title}`}>
                <Plus className="w-4 h-4" />
              </button>
            )}
          </div>
        </div>

        {/* Cards Container */}
        <div className="flex-1 px-2 py-2 overflow-y-auto">
          <SortableContext
            items={items.map(item => item.id)}
            strategy={verticalListSortingStrategy}
          >
            <div className="min-h-[100px]">
              {split.business.map(card)}
              {split.personal.length > 0 && (
                <div className="act-private-box kb-private" data-testid="private-box">
                  <div className="act-private-head"><Lock className="w-3.5 h-3.5" aria-hidden="true" />Private<span>{split.personal.length}</span></div>
                  {split.personal.map(card)}
                </div>
              )}
              {items.length === 0 && (
                <div className="flex items-center justify-center h-[100px] text-apple-gray-400 text-xs">
                  Drop items here
                </div>
              )}
            </div>
          </SortableContext>
        </div>
      </div>
    </div>
  );
}

function KanbanBoard({ actionItems, onUpdate, onDelete, onEdit, onArchive, onPositionUpdate, orderBy = 'position', filterStatuses = [], accounts, maskAccountNames = false, onAdd, isPersonal }: KanbanBoardProps) {
  const accountOf = onAdd && accounts ? (it: ActionItem) => (maskAccountNames ? '••••••••' : accounts.find((a) => a.id === it.account_id)?.name) : undefined;
  const [activeId, setActiveId] = useState<number | null>(null);
  const [localItems, setLocalItems] = useState<ActionItem[]>(actionItems);

  // Update local items when actionItems prop changes
  useEffect(() => {
    setLocalItems(actionItems);
  }, [actionItems]);

  const sensors = useSensors(
    useSensor(PointerSensor, {
      activationConstraint: {
        distance: 8,
      },
    })
  );

  const handleDragStart = (event: DragStartEvent) => {
    setActiveId(event.active.id as number);
  };

  const handleDragEnd = async (event: DragEndEvent) => {
    const { active, over } = event;
    
    if (!over) {
      setActiveId(null);
      return;
    }

    const activeItem = localItems.find(item => item.id === active.id);
    if (!activeItem) {
      setActiveId(null);
      return;
    }

    const overItem = localItems.find(item => item.id === over.id);
    if (!overItem) {
      setActiveId(null);
      return;
    }

    // Check if we're moving within the same column or to a different column
    const isSameColumn = activeItem.status === overItem.status;

    if (isSameColumn && active.id !== over.id) {
      // Reordering within the same column
      const columnItems = localItems.filter(item => item.status === activeItem.status);
      const oldIndex = columnItems.findIndex(item => item.id === active.id);
      const newIndex = columnItems.findIndex(item => item.id === over.id);

      if (oldIndex !== -1 && newIndex !== -1) {
        // Reorder items in the column
        const reorderedColumnItems = arrayMove(columnItems, oldIndex, newIndex);
        
        // Update local state immediately for smooth UX
        const newItems = localItems.map(item => {
          if (item.status === activeItem.status) {
            const newPosition = reorderedColumnItems.findIndex(ci => ci.id === item.id);
            return { ...item, position: newPosition };
          }
          return item;
        });
        setLocalItems(newItems);

        // Persist positions to backend
        if (onPositionUpdate) {
          try {
            for (let i = 0; i < reorderedColumnItems.length; i++) {
              await onPositionUpdate(reorderedColumnItems[i].id, i);
            }
          } catch (error) {
            console.error('Failed to update positions:', error);
            // Revert to original state on error
            setLocalItems(actionItems);
          }
        }
      }
    } else if (!isSameColumn) {
      // Moving to a different column - update status
      await onUpdate({
        ...activeItem,
        status: overItem.status,
      });
    }

    setActiveId(null);
  };

  const activeItem = activeId ? actionItems.find(item => item.id === activeId) : null;

  // Helper function to sort items based on orderBy
  const sortItems = (items: ActionItem[]) => {
    if (orderBy === 'due_date') {
      return [...items].sort((a, b) => {
        if (!a.due_date && !b.due_date) return 0;
        if (!a.due_date) return 1;
        if (!b.due_date) return -1;
        return new Date(a.due_date).getTime() - new Date(b.due_date).getTime();
      });
    } else if (orderBy === 'created_at') {
      return [...items].sort((a, b) => {
        return new Date(b.created_at).getTime() - new Date(a.created_at).getTime();
      });
    } else {
      // Default to position
      return [...items].sort((a, b) => (a.position || 0) - (b.position || 0));
    }
  };

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={closestCorners}
      onDragStart={handleDragStart}
      onDragEnd={handleDragEnd}
    >
      {/* Kanban Board Container */}
      <div className="flex gap-3 overflow-x-auto pb-4 px-1 kb-board">
        {COLUMNS.map(column => {
          // If status filters are active, only show columns for selected statuses
          if (filterStatuses.length > 0 && !filterStatuses.includes(column.id)) {
            return null;
          }
          
          const columnItems = localItems.filter(item => item.status === column.id);
          const sortedItems = sortItems(columnItems);
          
          return (
            <KanbanColumn
              key={column.id}
              column={column}
              items={sortedItems}
              onEdit={onEdit}
              onDelete={onDelete}
              onArchive={onArchive}
              accountOf={accountOf}
              onAdd={onAdd ? () => onAdd(column.id) : undefined}
              isPersonal={isPersonal}
            />
          );
        })}
      </div>

      {/* Drag Overlay */}
      <DragOverlay>
        {activeItem && (
          <div className="bg-surface rounded-lg shadow-2xl border-2 border-primary p-3 w-[300px] rotate-3">
            <h4 className="font-medium text-sm text-apple-gray-800">{activeItem.title}</h4>
            {activeItem.description && (
              <p className="text-xs text-apple-gray-600 mt-1 line-clamp-2">
                {activeItem.description}
              </p>
            )}
          </div>
        )}
      </DragOverlay>
    </DndContext>
  );
}

export default KanbanBoard;