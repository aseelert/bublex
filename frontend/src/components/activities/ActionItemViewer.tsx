import { useEffect, useState } from 'react';
import NoteGoalChips from '../goals/NoteGoalChips';
import { useNavigate } from 'react-router-dom';
import { Archive, CalendarPlus, Clock, FileText, Pencil, Users, X } from 'lucide-react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import type { Account, ActionItem, ActionItemStatus, ActionItemUpdate, Note, Person } from '../../types';
import { getNote } from '../../services/api';
import { updateActionItem } from '../../services/api/action-items.api';
import { getPersons } from '../../services/api/persons.api';
import PersonPicker from '../common/PersonPicker';
import { showToast } from '../common/Toast';
import AiBubbles from '../common/AiBubbles';
import HistoryPopover from '../common/HistoryPopover';
import NoteViewer from '../notes/NoteViewer';
import { useEscapeClose } from '../../hooks/useDialogClose';
import { activityIcsUrl } from '../../utils/calendar/calendarUrls';
import { DUE_TONE_CLASS, STATUS_META, archivedLabel, completedLabel, describeDue, formatDueTime } from './activityUtils';

interface ActionItemViewerProps {
  item: ActionItem;
  accounts: Account[];
  onEdit: () => void;
  onClose: () => void;
  /** Called with the saved activity after a quick change (status, owner, due date). */
  onUpdated?: (item: ActionItem) => void;
}

const QUICK_STATUSES: ActionItemStatus[] = ['open', 'in_progress', 'completed', 'cancelled'];

/**
 * View of an activity. Opens first; status, owner and due date change right here (saved at once), "Edit"
 * opens the full editor for the title, text, contacts and linked notes.
 */
function ActionItemViewer({ item: initial, accounts, onEdit, onClose, onUpdated }: ActionItemViewerProps) {
  const navigate = useNavigate();
  const [viewingNote, setViewingNote] = useState<Note | null>(null);
  const [loadingNoteId, setLoadingNoteId] = useState<number | null>(null);
  const [noteError, setNoteError] = useState<string | null>(null);

  // Esc closes it (the note viewer on top has its own entry in the Esc stack)
  useEscapeClose(onClose);

  const [item, setItem] = useState<ActionItem>(initial);
  useEffect(() => setItem(initial), [initial]);
  const [saving, setSaving] = useState<keyof ActionItemUpdate | null>(null);
  const [persons, setPersons] = useState<Person[]>([]);
  useEffect(() => { getPersons().then(setPersons).catch(() => setPersons([])); }, []);

  /** Save one field at once; the view shows the change first and goes back if saving fails. */
  const quickSave = async (field: keyof ActionItemUpdate, patch: ActionItemUpdate, optimistic: Partial<ActionItem>) => {
    const before = item;
    setItem({ ...item, ...optimistic });
    setSaving(field);
    try {
      const saved = await updateActionItem(item.id, patch);
      setItem(saved);
      onUpdated?.(saved);
    } catch {
      setItem(before);
      showToast('The change could not be saved.', 'error');
    } finally {
      setSaving(null);
    }
  };
  const setStatus = (status: ActionItemStatus) => { if (status !== item.status) void quickSave('status', { status }, { status }); };
  const setOwners = (ids: number[]) => void quickSave('assigned_person_ids', { assigned_person_ids: ids },
    { assigned_persons: persons.filter((p) => ids.includes(p.id)) as ActionItem['assigned_persons'] });
  const setDue = (value: string) => void quickSave('due_date', { due_date: value || null }, { due_date: value || undefined });

  const openNote = async (noteId: number) => {
    if (loadingNoteId !== null) return;
    setLoadingNoteId(noteId);
    setNoteError(null);
    try {
      setViewingNote(await getNote(noteId));
    } catch {
      setNoteError('The note could not be loaded.');
    } finally {
      setLoadingNoteId(null);
    }
  };

  const due = describeDue(item);
  const time = formatDueTime(item);
  const account = accounts.find((a) => a.id === item.account_id);
  const owners = item.assigned_persons ?? [];
  const customers = item.assigned_customers ?? [];
  const info = item.is_archived ? archivedLabel(item) : item.status === 'completed' ? completedLabel(item) : null;

  return (
    <div role="presentation" className="modal-backdrop" onClick={onClose}>
      <div className="modal-content max-w-2xl aiv" onClick={(e) => e.stopPropagation()} role="dialog" aria-label="Activity">
        <div className="flex items-start justify-between gap-4 mb-3">
          <h2 className="aiv-title break-words">{item.title}</h2>
          <div className="flex items-center gap-1 flex-shrink-0">
            {item.due_date && (
              <a
                href={activityIcsUrl(item.id)}
                download
                className="p-2 rounded-lg hover:bg-apple-gray-100 text-apple-gray-500 hover:text-primary"
                title="Add to calendar (.ics)"
                aria-label="Add to calendar"
              >
                <CalendarPlus className="w-5 h-5" />
              </a>
            )}
            <HistoryPopover entityType="activity" entityId={item.id} className="inline-flex items-center gap-1.5 px-3 py-1.5 text-sm font-medium rounded-lg text-apple-gray-700 hover:bg-apple-gray-100" />
            <button onClick={onEdit} className="inline-flex items-center gap-1.5 px-3 py-1.5 text-sm font-medium bg-primary text-white rounded-lg hover:bg-primary-hover transition-colors" aria-label="Edit">
              <Pencil className="w-4 h-4" /> Edit
            </button>
            <button onClick={onClose} className="p-2 hover:bg-apple-gray-100 rounded-lg" aria-label="Close">
              <X className="w-5 h-5 text-apple-gray-600" />
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 mb-4 text-xs">
          {due && (
            <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full border font-medium ${DUE_TONE_CLASS[due.tone]}`}>
              {due.label}
              {time && (
                <>
                  <Clock className="w-3 h-3" />
                  {time}
                </>
              )}
            </span>
          )}
          {account && <span className="px-2 py-0.5 rounded-full bg-apple-gray-100 text-apple-gray-700">{account.name}</span>}
          {item.is_archived && (
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-apple-gray-100 text-apple-gray-600">
              <Archive className="w-3 h-3" /> {info}
            </span>
          )}
          {!item.is_archived && info && <span className="text-apple-gray-500">{info}</span>}
        </div>

        {/* Yearly goals this activity counts for; "Goal" adds it by hand */}
        <div className="aiv-goals">
          <NoteGoalChips kind="activity" noteId={item.id} version={item.updated_at ?? item.status}
            sourceTitle={item.title} sourceAccount={account?.name ?? null}
            year={Number(String(item.completed_at || item.due_date || item.created_at || '').slice(0, 4)) || undefined} />
        </div>

        {/* Quick changes: no need to open the editor for status, owner or due date */}
        <div className="aiv-quick" data-testid="activity-quick">
          <div className="aiv-field aiv-field-status">
            <span className="aiv-lbl">Status{saving === 'status' && <AiBubbles variant="dots" label="Saving" />}</span>
            <div className="aiv-seg" role="radiogroup" aria-label="Status">
              {QUICK_STATUSES.map((s) => (
                <button key={s} type="button" role="radio" aria-checked={item.status === s}
                  className={`aiv-seg-btn is-${s}${item.status === s ? ' is-on' : ''}`} onClick={() => setStatus(s)} disabled={saving !== null}>
                  <i className={`st-dot st-${s}`} aria-hidden="true" />{STATUS_META[s].label}
                </button>
              ))}
            </div>
          </div>
          <div className="aiv-field">
            <span className="aiv-lbl">{owners.length > 1 ? 'Owners' : 'Owner'}{saving === 'assigned_person_ids' && <AiBubbles variant="dots" label="Saving" />}</span>
            <PersonPicker
              persons={persons.length ? persons : owners}
              selectedIds={owners.map((o) => o.id)}
              onChange={setOwners}
              label="Owner"
              title="Who owns this activity?"
              emptyText="Unassigned"
              variant="field"
              className="aiv-owner"
            />
          </div>
          <div className="aiv-field">
            <span className="aiv-lbl">Due date{saving === 'due_date' && <AiBubbles variant="dots" label="Saving" />}</span>
            <div className="aiv-due">
              <input type="date" value={item.due_date ?? ''} onChange={(e) => setDue(e.target.value)} aria-label="Due date" disabled={saving !== null} />
              {item.due_date && <button type="button" className="aiv-clear" onClick={() => setDue('')} title="Remove the due date" aria-label="Remove the due date"><X className="w-3.5 h-3.5" /></button>}
            </div>
          </div>
        </div>

        {item.description ? (
          <div className="aiv-text">
            <ReactMarkdown remarkPlugins={[remarkGfm]}>{item.description}</ReactMarkdown>
          </div>
        ) : (
          <p className="aiv-text aiv-text-empty">No description. Use Edit to add one.</p>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-sm">
          <div>
            <div className="text-[10px] font-semibold uppercase tracking-wide text-apple-gray-400 mb-1">Customer contacts</div>
            {customers.length === 0 ? (
              <span className="text-apple-gray-500">None</span>
            ) : (
              <ul className="space-y-1">
                {customers.map((c) => (
                  <li key={c.id} className="flex items-center gap-2 text-apple-gray-900">
                    <Users className="w-3.5 h-3.5 text-apple-gray-400" /> {c.name}
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
        {(item.notes?.length ?? 0) > 0 && (
          <div className="mt-4">
            <div className="text-[10px] font-semibold uppercase tracking-wide text-apple-gray-400 mb-1">Linked notes</div>
            <ul className="space-y-1">
              {item.notes!.map((n) => (
                <li key={n.id}>
                  <button
                    type="button"
                    onClick={() => openNote(n.id)}
                    disabled={loadingNoteId !== null}
                    className="inline-flex items-center gap-2 text-sm text-primary hover:underline text-left disabled:opacity-60"
                    title="Open this note"
                  >
                    <FileText className="w-3.5 h-3.5 flex-shrink-0" />
                    <span>{n.title}</span>
                    {loadingNoteId === n.id && <span className="text-xs text-apple-gray-400">Loading…</span>}
                  </button>
                </li>
              ))}
            </ul>
            {noteError && <p className="text-xs text-error-dark mt-1">{noteError}</p>}
          </div>
        )}
      </div>

      {viewingNote && (
        <NoteViewer
          note={viewingNote}
          accountId={viewingNote.account_id}
          opportunities={[]}
          onClose={() => setViewingNote(null)}
          onEdit={() => navigate(`/accounts/${viewingNote.account_id}`, { state: { openEditor: true, editingNoteId: viewingNote.id } })}
        />
      )}
    </div>
  );
}

export default ActionItemViewer;
