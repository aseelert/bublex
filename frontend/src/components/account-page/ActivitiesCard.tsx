import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Archive, ArchiveRestore, ArrowUpRight, CheckCircle2, Circle, Clock, ListChecks, Plus, XCircle } from 'lucide-react';
import { archiveActionItem, createActionItem, unarchiveActionItem, updateActionItem } from '../../services/api';
import type { Account, ActionItem, ActionItemStatus } from '../../types';
import type { ActivityDraft } from '../../services/api/ai-operations.api';
import ActionItemEditor from '../activities/ActionItemEditor';
import ActionItemViewer from '../activities/ActionItemViewer';
import { Avatar } from '../activities/PersonAvatar';
import { DUE_TONE_CLASS, STATUS_META, archivedLabel, describeDue, formatDueTime, isClosed, nextStatus } from '../activities/activityUtils';
import { useFeatureFlags } from '../../hooks/useFeatureFlags';
import { isWaitingOnCustomer, owedSplit } from '../../utils/promises/promises';
import { Card, EmptyState, SearchField, Segmented, ShowMore, buttonPrimary, firstPage, isBubbleLayout, usePaged } from './ui';

const STATUS_ICON: Record<ActionItemStatus, typeof Circle> = {
  open: Circle,
  in_progress: Clock,
  completed: CheckCircle2,
  cancelled: XCircle,
};

type View = 'open' | 'closed' | 'all';

interface ActivitiesCardProps {
  account: Account;
  accounts: Account[];
  items: ActionItem[];
  onChanged: () => Promise<void>;
  onError: (message: string) => void;
  /** Bubble account panel: no link out to the activities page, and optionally open one activity right away. */
  inPanel?: boolean;
  openId?: number | null;
}

export default function ActivitiesCard({ account, accounts, items: allItems, onChanged, onError, inPanel = false, openId = null }: ActivitiesCardProps) {
  const [view, setView] = useState<View>('open');
  // The page loads archived activities too; they stay out of the lists and counts unless asked for.
  const [includeArchived, setIncludeArchived] = useState(false);
  const items = useMemo(() => (includeArchived ? allItems : allItems.filter((i) => !i.is_archived)), [allItems, includeArchived]);
  const [editing, setEditing] = useState<ActionItem | null>(null);
  // Read mode first: clicking an activity opens the viewer, Edit switches to the editor.
  const [viewingId, setViewingId] = useState<number | null>(openId);
  useEffect(() => { if (openId !== null) setViewingId(openId); }, [openId]);
  const [savedId, setSavedId] = useState<number | null>(null);
  const [creating, setCreating] = useState(false);
  const [query, setQuery] = useState('');
  const promisesOn = useFeatureFlags()('promises_tracker');
  // "You owe / They owe": open activities of our team vs. waiting on a customer contact
  const [waitingOnly, setWaitingOnly] = useState(false);
  const owed = useMemo(() => owedSplit(items), [items]);
  useEffect(() => { if (owed.theirs === 0) setWaitingOnly(false); }, [owed.theirs]);
  const viewing = viewingId !== null ? allItems.find((i) => i.id === viewingId) ?? null : null;

  const counts = useMemo(
    () => ({
      open: items.filter((i) => !isClosed(i.status)).length,
      closed: items.filter((i) => isClosed(i.status)).length,
      all: items.length,
    }),
    [items]
  );

  const matching = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = (view === 'all' ? items : items.filter((i) => (view === 'open' ? !isClosed(i.status) : isClosed(i.status)))).filter(
      (i) => (!waitingOnly || isWaitingOnCustomer(i)) && (!q || `${i.title} ${i.description ?? ''} ${(i.assigned_persons ?? []).map((p) => p.name).join(' ')}`.toLowerCase().includes(q))
    );
    // Open work: soonest due date first, items without a date last. Finished work: most recent first.
    return [...list].sort((a, b) =>
      view === 'closed'
        ? (b.due_date ?? '').localeCompare(a.due_date ?? '')
        : (a.due_date ?? '9999').localeCompare(b.due_date ?? '9999')
    );
  }, [items, view, query, waitingOnly]);
  const paged = usePaged(matching, firstPage(10), 25, `${view}|${query}|${waitingOnly}`);
  // A search that finds nothing here may still match in another tab: say so instead of looking empty.
  const matchesInAllTabs = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return 0;
    return items.filter((i) => `${i.title} ${i.description ?? ''} ${(i.assigned_persons ?? []).map((p) => p.name).join(' ')}`.toLowerCase().includes(q)).length;
  }, [items, query]);
  const visible = paged.visible;

  const changeStatus = async (item: ActionItem, status: ActionItemStatus) => {
    try {
      await updateActionItem(item.id, { status });
      await onChanged();
    } catch (error) {
      console.error('Failed to update status', error);
      onError('Could not update the activity');
    }
  };

  const changeArchived = async (item: ActionItem, archived: boolean) => {
    try {
      if (archived) await archiveActionItem(item.id);
      else await unarchiveActionItem(item.id);
      await onChanged();
    } catch (error) {
      console.error('Failed to change archive status', error);
      onError('Could not change the archive status');
    }
  };

  const draft: ActivityDraft = {
    title: '',
    description: null,
    due_date: null,
    account_id: account.id,
    note_ids: [],
    assigned_person_ids: [],
    customer_ids: [],
    ai_generated: false,
  };

  return (
    <Card
      id="activities"
      title="Activities"
      icon={<ListChecks className="w-4 h-4" />}
      count={counts.open > 0 ? `${counts.open} open` : items.length}
      action={
        <>
          {!inPanel && <Link to="/activity" className="hidden sm:inline-flex items-center gap-1 text-xs font-medium text-apple-gray-500 hover:text-primary">
            All activities <ArrowUpRight className="w-3.5 h-3.5" />
          </Link>}
          <button onClick={() => setCreating(true)} className={buttonPrimary}>
            <Plus className="w-4 h-4" /> New activity
          </button>
        </>
      }
    >
      {promisesOn && (owed.ours > 0 || owed.theirs > 0) && (
        <div className="pr-owed mb-3">
          <span className="pr-chip" title="Open activities assigned to people on our team"><b>{owed.ours}</b> You owe</span>
          <span className="pr-chip" title="Open activities assigned to a customer contact and nobody on our team"><b>{owed.theirs}</b> They owe</span>
          {owed.theirs > 0 && (
            <button
              type="button"
              className={`pr-chip${waitingOnly ? ' is-on' : ''}`}
              aria-pressed={waitingOnly}
              onClick={() => { setWaitingOnly((w) => !w); setView('open'); }}
              title="Show only the open activities that wait on a customer contact"
            >
              Waiting on customer
            </button>
          )}
        </div>
      )}
      {(items.length > 0 || !isBubbleLayout()) && <div className="flex flex-wrap items-center gap-3 mb-4">
        <Segmented
          value={view}
          onChange={setView}
          options={[
            { value: 'open', label: 'Open', count: counts.open },
            { value: 'closed', label: 'Done', count: counts.closed },
            { value: 'all', label: 'All', count: counts.all },
          ]}
        />
        <label className="inline-flex items-center gap-1.5 text-xs text-apple-gray-500 cursor-pointer select-none">
          <input type="checkbox" checked={includeArchived} onChange={(e) => setIncludeArchived(e.target.checked)} className="rounded border-apple-gray-300" />
          Include archived
        </label>
        {items.length > 8 && <SearchField value={query} onChange={setQuery} placeholder={`Search ${items.length} activities…`} className="flex-1 min-w-[12rem]" />}
      </div>}

      {matching.length === 0 ? (
        <EmptyState
          icon={<ListChecks className="w-8 h-8" />}
          text={query ? `No activity matches “${query}”` : view === 'open' ? 'Nothing open on this account' : 'No activities here'}
          hint={
            query && matchesInAllTabs > 0
              ? `${matchesInAllTabs} match${matchesInAllTabs === 1 ? '' : 'es'} in other tabs — switch to “All” to see them.`
              : view === 'open' && !query
                ? 'Create an activity to track a follow-up.'
                : undefined
          }
        />
      ) : (
        <ul className="divide-y divide-apple-gray-100 -my-2">
          {visible.map((item) => {
            const StatusIcon = STATUS_ICON[item.status];
            const due = describeDue(item);
            const owners = item.assigned_persons ?? [];
            return (
              <li key={item.id} className="flex items-center gap-3 py-2.5">
                <button
                  onClick={() => changeStatus(item, nextStatus(item.status))}
                  title={`${STATUS_META[item.status].label} — click to advance`}
                  className={`p-0.5 rounded-full hover:bg-apple-gray-100 ${STATUS_META[item.status].dot}`}
                >
                  <StatusIcon className="w-5 h-5" />
                </button>
                <button onClick={() => setViewingId(item.id)} className="flex-1 min-w-0 text-left">
                  <span className={`flex items-center gap-1.5 text-sm font-medium ${isClosed(item.status) ? 'text-apple-gray-500 line-through' : item.is_archived ? 'text-apple-gray-500' : 'text-apple-gray-900'}`}>
                    {item.is_archived && <span title={archivedLabel(item)} className="flex-shrink-0"><Archive className="w-3.5 h-3.5 text-apple-gray-400" /></span>}
                    <span className="truncate">{item.title}</span>
                  </span>
                  {item.description && <span className="block text-xs text-apple-gray-500 truncate">{item.description}</span>}
                </button>
                {due && (
                  <span className={`hidden sm:inline px-2 py-0.5 rounded-full border text-[11px] font-medium whitespace-nowrap ${DUE_TONE_CLASS[due.tone]}`}>
                    {due.label}
                    {formatDueTime(item) && ` · ${formatDueTime(item)}`}
                  </span>
                )}
                <div className="flex -space-x-1.5">
                  {owners.slice(0, 3).map((p) => <Avatar key={p.id} name={p.name} size="xs" className="ring-2 ring-surface" />)}
                  {owners.length > 3 && (
                    <span className="w-5 h-5 rounded-full bg-apple-gray-200 text-apple-gray-700 text-[9px] font-semibold flex items-center justify-center ring-2 ring-surface">
                      +{owners.length - 3}
                    </span>
                  )}
                </div>
                <button
                  onClick={() => changeArchived(item, !item.is_archived)}
                  title={item.is_archived ? 'Unarchive' : 'Archive'}
                  aria-label={item.is_archived ? 'Unarchive' : 'Archive'}
                  className="p-1 rounded text-apple-gray-400 hover:text-primary hover:bg-apple-gray-100"
                >
                  {item.is_archived ? <ArchiveRestore className="w-4 h-4" /> : <Archive className="w-4 h-4" />}
                </button>
              </li>
            );
          })}
        </ul>
      )}
      <ShowMore paged={paged} noun="more activities" />

      {(creating || editing) && (
        <ActionItemEditor
          item={editing}
          draft={editing ? null : draft}
          accounts={accounts.length ? accounts : [account]}
          onSave={async (data) => {
            const saved = editing ? await updateActionItem(editing.id, data) : await createActionItem(data);
            setSavedId(saved.id);
            await onChanged();
            return saved;
          }}
          onArchiveChange={() => onChanged()}
          onClose={() => {
            const target = savedId ?? editing?.id ?? null;
            setCreating(false);
            setEditing(null);
            setSavedId(null);
            if (target !== null) setViewingId(target);
          }}
        />
      )}
      {viewing && !creating && !editing && (
        <ActionItemViewer
          item={viewing}
          accounts={accounts.length ? accounts : [account]}
          onEdit={() => { setEditing(viewing); setViewingId(null); }}
          onClose={() => setViewingId(null)}
          onUpdated={() => onChanged()}
        />
      )}
    </Card>
  );
}
