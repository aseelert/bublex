import { memo, useState, useEffect } from 'react';
import { rowButtonProps } from '../../utils/a11y';
import { useNavigate } from 'react-router-dom';
import { Trash2, Archive, ArchiveRestore, GripVertical, CheckCircle2, Circle, Clock, XCircle, Building2, FileText, Sparkles, UserX, Users, CalendarPlus, CalendarOff } from 'lucide-react';
import { useSortable } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import MarkdownView from '../common/MarkdownView';
import type { ActionItem, ActionItemStatus, Account, Note } from '../../types';
import { activityIcsUrl } from '../../utils/calendar/calendarUrls';
import ModalDialog from '../common/ModalDialog';
import NoteViewer from '../notes/NoteViewer';
import AiModelPill from '../common/AiModelPill';
import { getNote, summarizeActionItem, getProductHighlights, type ProductHighlight } from '../../services/api';
import { highlightProductNames, highlightDates } from '../../utils/formatting';
import { wrapAccountNamesWithBlur, getAccountBrand } from '../../utils/account';
import { Avatar, getRoleLabel } from './PersonAvatar';
import AiBubbles from '../common/AiBubbles';
import AiStopButton from '../common/AiStopButton';
import { useCancelableRequest } from '../../hooks/useCancelableRequest';
import { isAiStopped } from '../../utils/ai/aiStop';
import StatusMenu from './StatusMenu';
import { DUE_TONE_CLASS, STATUS_META, archivedLabel, completedLabel, describeDue, formatDueTime, nextStatus } from './activityUtils';

interface ActionItemCardProps {
  item: ActionItem;
  accounts: Account[];
  onEdit: (item: ActionItem) => void;
  onDelete: (id: number) => void;
  onStatusChange: (id: number, status: ActionItemStatus) => void;
  /** Archive (true) or unarchive (false) the activity. Omit to hide the action. */
  onArchive?: (item: ActionItem, archived: boolean) => void;
  onAccountClick: (accountId: number) => void;
  maskAccountNames?: boolean;
  /** Show the drag handle (only when the list order is user-controlled). */
  draggable?: boolean;
}

const STATUS_ICON: Record<ActionItemStatus, typeof Circle> = {
  open: Circle,
  in_progress: Clock,
  completed: CheckCircle2,
  cancelled: XCircle,
};

const STRIPE: Record<ActionItemStatus, string> = {
  open: 'bg-blue-400',
  in_progress: 'bg-orange-400',
  completed: 'bg-green-400',
  cancelled: 'bg-apple-gray-300',
};

function ActionItemCard({
  item,
  accounts,
  onEdit,
  onDelete,
  onStatusChange,
  onArchive,
  onAccountClick,
  maskAccountNames = false,
  draggable = true,
}: ActionItemCardProps) {
  const navigate = useNavigate();
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const [viewingNote, setViewingNote] = useState<Note | null>(null);
  const [loadingNote, setLoadingNote] = useState(false);
  const [isSummarizing, setIsSummarizing] = useState(false);
  const summaryRequest = useCancelableRequest();
  const [summary, setSummary] = useState<string | null>(null);
  const [showSummary, setShowSummary] = useState(false);
  const [summaryModelUsed, setSummaryModelUsed] = useState<string | null>(null);
  const [productHighlights, setProductHighlights] = useState<ProductHighlight[]>([]);
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({
    id: item.id,
    disabled: !draggable,
  });

  useEffect(() => {
    getProductHighlights()
      .then(setProductHighlights)
      .catch((error) => console.error('Failed to load product names:', error));
  }, []);

  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0.5 : 1,
  };

  const account = accounts.find((a) => a.id === item.account_id);
  const owners = item.assigned_persons || [];
  const customers = item.assigned_customers || [];
  const notes = item.notes || [];
  const due = describeDue(item);
  const status = STATUS_META[item.status];
  const StatusIcon = STATUS_ICON[item.status];
  const closed = item.status === 'completed' || item.status === 'cancelled';
  const archived = item.is_archived ?? false;
  const completedText = completedLabel(item);

  const handleNoteClick = async (noteId: number) => {
    if (loadingNote) return;
    setLoadingNote(true);
    try {
      setViewingNote(await getNote(noteId));
    } catch (error) {
      console.error('Failed to load note:', error);
    } finally {
      setLoadingNote(false);
    }
  };

  const handleEditNote = () => {
    if (viewingNote && account) {
      navigate(`/accounts/${account.id}`, { state: { openEditor: true, editingNoteId: viewingNote.id } });
    }
  };

  const handleSummarize = async (event: React.MouseEvent) => {
    event.stopPropagation();
    if (isSummarizing) return;
    setIsSummarizing(true);
    setSummaryModelUsed(null);
    try {
      const response = await summarizeActionItem(item.id, summaryRequest.start());
      setSummary(response.summary);
      setShowSummary(true);
      setSummaryModelUsed(response.model_used || null);
    } catch (error) {
      if (isAiStopped(error)) return; // stopped: an earlier summary stays as it was
      console.error('Failed to summarize action item:', error);
    } finally {
      setIsSummarizing(false);
    }
  };

  // Plain-text preview for the one-line description under the title.
  const descriptionPreview = (item.description || '')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/[#>*_`~\-\\]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  const processSummary = (summaryText: string): string => {
    let processed = highlightProductNames(summaryText, productHighlights);
    processed = highlightDates(processed);
    if (maskAccountNames && account) {
      processed = wrapAccountNamesWithBlur(processed, [account], maskAccountNames);
    }
    return processed;
  };

  const brand = account ? getAccountBrand(account) : null;

  return (
    <>
      <div
        ref={setNodeRef}
        style={style}
        data-hotkey-item data-item-id={item.id}
        className={`act-card relative rounded-xl border border-apple-gray-200 bg-surface shadow-sm transition-all hover:shadow-md hover:border-apple-gray-300 group overflow-hidden ${
          archived ? 'opacity-60' : closed ? 'opacity-75' : ''
        }`}
      >
        <div className={`absolute left-0 top-0 bottom-0 w-1 ${STRIPE[item.status]}`} />

        <div className="act-card-row flex items-stretch gap-3 pl-4 pr-3 py-3">
          {/* Status + drag handle */}
          <div className="flex items-start gap-1 pt-0.5">
            {draggable && (
              <div
                ref={setActivatorNodeRef}
                {...attributes}
                {...listeners}
                className="cursor-grab active:cursor-grabbing pt-0.5 opacity-0 group-hover:opacity-100 transition-opacity"
                onClick={(e) => e.stopPropagation()}
                title="Drag to reorder"
              >
                <GripVertical className="w-4 h-4 text-apple-gray-400" />
              </div>
            )}
            <button
              type="button"
              onClick={() => onStatusChange(item.id, nextStatus(item.status))}
              className={`p-0.5 rounded-full hover:bg-apple-gray-100 transition-colors ${status.dot}`}
              title={`${status.label} · click to change`}
              aria-label={`Status: ${status.label}. Click to change.`}
            >
              <StatusIcon className="w-5 h-5" />
            </button>
          </div>

          {/* Main content */}
          <div className="flex-1 min-w-0 cursor-pointer" {...rowButtonProps(() => onEdit(item))}>
            <h3
              className={`text-[15px] font-semibold leading-snug group-hover:text-primary transition-colors ${
                closed ? 'line-through text-apple-gray-500' : 'text-apple-gray-900'
              }`}
            >
              {item.title}
            </h3>
            {descriptionPreview && (
              <p className="text-xs text-apple-gray-500 mt-0.5 truncate">{descriptionPreview}</p>
            )}

            <div role="presentation"
              className="flex flex-wrap items-center gap-1.5 mt-2 text-xs"
              onClick={(e) => e.stopPropagation()}
            >
              <StatusMenu status={item.status} onChange={(next) => onStatusChange(item.id, next)} />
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
                <span className={`inline-flex items-center px-2 py-0.5 rounded-full border text-[11px] font-medium ${DUE_TONE_CLASS[due.tone]}`}>
                  {due.label}
                  {formatDueTime(item) && ` · ${formatDueTime(item)}`}
                </span>
              )}
              {account && brand && (
                <button
                  onClick={() => onAccountClick(account.id)}
                  className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium transition-opacity hover:opacity-80 ${
                    maskAccountNames ? 'blur-sm select-none' : ''
                  }`}
                  style={{
                    backgroundColor: brand.bgColor ? `${brand.bgColor}20` : undefined,
                    // the icon colour is often white (made for the filled avatar): use a darker shade of the brand colour for text
                    color: brand.bgColor ? `color-mix(in srgb, ${brand.bgColor} 62%, var(--chip-shade, #1d1d2b))` : undefined,
                  }}
                >
                  <Building2 className="w-3 h-3" />
                  {maskAccountNames ? '••••••••' : account.name}
                </button>
              )}
              {notes.slice(0, 2).map((note) => (
                <button
                  key={note.id}
                  onClick={() => handleNoteClick(note.id)}
                  disabled={loadingNote}
                  className="inline-flex items-center gap-1 max-w-[14rem] px-2 py-0.5 rounded-full bg-apple-gray-100 text-apple-gray-700 text-[11px] hover:bg-apple-gray-200 transition-colors"
                  title={`Note #${note.id}: ${note.title}`}
                >
                  <FileText className="w-3 h-3 flex-shrink-0" />
                  <span className="truncate">{note.title}</span>
                </button>
              ))}
              {notes.length > 2 && (
                <span className="text-[11px] text-apple-gray-500" title={notes.slice(2).map((n) => n.title).join(', ')}>
                  +{notes.length - 2} notes
                </span>
              )}
              {customers.length > 0 && (
                <span
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-apple-gray-100 text-apple-gray-700 text-[11px]"
                  title={customers.map((c) => c.name).join(', ')}
                >
                  <Users className="w-3 h-3" />
                  {customers.length === 1 ? customers[0].name : `${customers.length} contacts`}
                </span>
              )}
            </div>
          </div>

          {/* Owners: always visible, always in the same place */}
          <div
            className="act-owners w-48 flex-shrink-0 border-l border-apple-gray-100 pl-3 flex flex-col justify-center gap-1.5 cursor-pointer"
            {...rowButtonProps(() => onEdit(item))}
          >
            <div className="text-[10px] font-semibold uppercase tracking-wide text-apple-gray-400">
              {owners.length > 1 ? 'Owners' : 'Owner'}
            </div>
            {owners.length === 0 ? (
              <div className="inline-flex items-center gap-1.5 text-xs text-amber-700 bg-amber-50 border border-dashed border-amber-300 rounded-lg px-2 py-1 w-fit">
                <UserX className="w-3.5 h-3.5" />
                Unassigned
              </div>
            ) : (
              <>
                {owners.slice(0, 2).map((person) => (
                  <div key={person.id} className="flex items-center gap-2 min-w-0">
                    <Avatar name={person.name} size="sm" />
                    <div className="min-w-0 leading-tight">
                      <div className="text-xs font-medium text-apple-gray-900 truncate">{person.name}</div>
                      {getRoleLabel(person) && (
                        <div className="text-[10px] text-apple-gray-500 truncate capitalize">{getRoleLabel(person)}</div>
                      )}
                    </div>
                  </div>
                ))}
                {owners.length > 2 && (
                  <div className="text-[11px] text-apple-gray-500" title={owners.slice(2).map((p) => p.name).join(', ')}>
                    +{owners.length - 2} more
                  </div>
                )}
              </>
            )}
          </div>

          {/* Row actions: always visible */}
          <div role="presentation"
            className="act-actions flex flex-col items-center justify-start gap-0.5"
            onClick={(e) => e.stopPropagation()}
          >
            <button data-ai-control
              onClick={handleSummarize}
              disabled={isSummarizing}
              className="p-1.5 rounded hover:bg-apple-gray-100 text-apple-gray-500 hover:text-primary transition-colors disabled:opacity-50"
              title="AI Summarize"
              aria-label="AI Summarize"
            >
              <Sparkles className={`w-4 h-4${isSummarizing ? ' ai-spinning' : ''}`} />
            </button>
            {item.due_date && item.include_in_calendar === false && (
              <span className="p-1.5 text-apple-gray-400" title="Not shown in my calendar" aria-label="Not shown in my calendar">
                <CalendarOff className="w-4 h-4" />
              </span>
            )}
            {item.due_date && item.include_in_calendar !== false && (
              <a
                href={activityIcsUrl(item.id)}
                download
                className="p-1.5 rounded hover:bg-apple-gray-100 text-apple-gray-500 hover:text-primary transition-colors"
                title={formatDueTime(item) ? `Add to calendar (.ics) at ${formatDueTime(item)}` : 'Add to calendar (.ics): a busy block 08:00-20:00 on the due date'}
                aria-label="Add to calendar"
              >
                <CalendarPlus className="w-4 h-4" />
              </a>
            )}
            {onArchive && (
              <button
                onClick={() => onArchive(item, !archived)}
                className="p-1.5 rounded hover:bg-apple-gray-100 text-apple-gray-500 hover:text-primary transition-colors"
                title={archived ? 'Unarchive' : 'Archive'}
                aria-label={archived ? 'Unarchive' : 'Archive'}
              >
                {archived ? <ArchiveRestore className="w-4 h-4" /> : <Archive className="w-4 h-4" />}
              </button>
            )}
            <button
              onClick={() => setShowDeleteConfirm(true)}
              className="p-1.5 rounded hover:bg-error-light text-apple-gray-500 hover:text-error transition-colors"
              title="Delete"
              aria-label="Delete"
            >
              <Trash2 className="w-4 h-4" />
            </button>
          </div>
        </div>

        {isSummarizing && (
          <div className="mx-4 mb-3 p-3 rounded-lg bg-apple-blue-50 border border-apple-blue-200 text-apple-blue-600">
            <div className="ai-wait-stack">
              <AiBubbles variant="field" label="Summarizing…" />
              <AiStopButton onStop={() => { summaryRequest.stop(); setIsSummarizing(false); }} />
            </div>
          </div>
        )}

        {showSummary && summary && !isSummarizing && (
          <div className="mx-4 mb-3 p-3 rounded-lg bg-apple-gray-50 border border-apple-gray-200">
            <div className="flex items-start justify-between mb-2">
              <div className="flex items-center gap-2">
                <h4 className="text-xs font-semibold text-apple-gray-700">AI Summary</h4>
                <AiModelPill feature="activity_summary" />
                {summaryModelUsed && (
                  <span
                    className="px-1.5 py-0.5 rounded text-[10px] bg-success-light text-success-dark border border-success"
                    title="Model used for summary"
                  >
                    {summaryModelUsed}
                  </span>
                )}
              </div>
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  setShowSummary(false);
                }}
                className="text-apple-gray-400 hover:text-apple-gray-600"
                aria-label="Close summary"
              >
                ×
              </button>
            </div>
            <div className="prose prose-sm max-w-none text-xs text-apple-gray-700">
              <style>{`
                .product-highlight {
                  font-weight: bold;
                  color: var(--color-highlight-product);
                  background-color: #eff6ff;
                  border-radius: 2px;
                  padding: 0 2px;
                }
              `}</style>
              <MarkdownView
                components={{
                  p: ({ children }) => <p className="mb-2 last:mb-0">{children}</p>,
                  strong: ({ children }) => <strong className="font-semibold">{children}</strong>,
                  em: ({ children }) => <em className="italic">{children}</em>,
                  code: ({ children }) => <code className="bg-gray-200 px-1 py-0.5 rounded text-xs font-mono text-gray-800">{children}</code>,
                  pre: ({ children }) => <pre className="bg-gray-200 p-2 rounded text-xs overflow-x-auto mb-2 text-gray-800">{children}</pre>,
                  ul: ({ children }) => <ul className="list-disc list-inside mb-2 space-y-1">{children}</ul>,
                  ol: ({ children }) => <ol className="list-decimal list-inside mb-2 space-y-1">{children}</ol>,
                  li: ({ children }) => <li className="text-xs">{children}</li>,
                }}
              >
                {processSummary(summary)}
              </MarkdownView>
            </div>
          </div>
        )}
      </div>

      {showDeleteConfirm && (
        <ModalDialog
          title="Delete Action Item"
          message="Are you sure you want to delete this action item? This action cannot be undone."
          confirmLabel="Delete"
          cancelLabel="Cancel"
          onConfirm={() => {
            onDelete(item.id);
            setShowDeleteConfirm(false);
          }}
          onCancel={() => setShowDeleteConfirm(false)}
        />
      )}

      {viewingNote && account && (
        <NoteViewer
          note={viewingNote}
          accountId={account.id}
          opportunities={[]}
          onClose={() => setViewingNote(null)}
          onEdit={handleEditNote}
        />
      )}
    </>
  );
}

export default memo(ActionItemCard);
