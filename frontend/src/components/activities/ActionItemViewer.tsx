import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Archive, CalendarPlus, Clock, FileText, Pencil, Users, X } from 'lucide-react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import type { Account, ActionItem, Note } from '../../types';
import { getNote } from '../../services/api';
import NoteViewer from '../notes/NoteViewer';
import { useEscapeClose } from '../../hooks/useDialogClose';
import { activityIcsUrl } from '../../utils/calendar/calendarUrls';
import { Avatar, getRoleLabel } from './PersonAvatar';
import { DUE_TONE_CLASS, STATUS_META, archivedLabel, completedLabel, describeDue, formatDueTime } from './activityUtils';

interface ActionItemViewerProps {
  item: ActionItem;
  accounts: Account[];
  onEdit: () => void;
  onClose: () => void;
}

/** Read-only view of an activity. Opens first; "Edit" switches to the editor. */
function ActionItemViewer({ item, accounts, onEdit, onClose }: ActionItemViewerProps) {
  const navigate = useNavigate();
  const [viewingNote, setViewingNote] = useState<Note | null>(null);
  const [loadingNoteId, setLoadingNoteId] = useState<number | null>(null);
  const [noteError, setNoteError] = useState<string | null>(null);

  // Read-only view: Esc closes it (the note viewer on top has its own entry in the Esc stack)
  useEscapeClose(onClose);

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

  const status = STATUS_META[item.status];
  const due = describeDue(item);
  const time = formatDueTime(item);
  const account = accounts.find((a) => a.id === item.account_id);
  const owners = item.assigned_persons ?? [];
  const customers = item.assigned_customers ?? [];
  const info = item.is_archived ? archivedLabel(item) : item.status === 'completed' ? completedLabel(item) : null;

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-content max-w-2xl" onClick={(e) => e.stopPropagation()} role="dialog" aria-label="Activity">
        <div className="flex items-start justify-between gap-4 mb-3">
          <h2 className="text-xl font-semibold text-apple-gray-900 break-words">{item.title}</h2>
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
            <button onClick={onEdit} className="inline-flex items-center gap-1.5 px-3 py-1.5 text-sm font-medium bg-primary text-white rounded-lg hover:bg-primary-hover transition-colors" aria-label="Edit">
              <Pencil className="w-4 h-4" /> Edit
            </button>
            <button onClick={onClose} className="p-2 hover:bg-apple-gray-100 rounded-lg" aria-label="Close">
              <X className="w-5 h-5 text-apple-gray-600" />
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 mb-4 text-xs">
          <span className={`inline-flex items-center px-2 py-0.5 rounded-full border font-medium ${status.tint} ${status.text}`}>{status.label}</span>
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

        {item.description ? (
          <div className="prose prose-sm max-w-none mb-4 text-apple-gray-800">
            <ReactMarkdown remarkPlugins={[remarkGfm]}>{item.description}</ReactMarkdown>
          </div>
        ) : (
          <p className="text-sm text-apple-gray-400 mb-4">No description.</p>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-sm">
          <div>
            <div className="text-[10px] font-semibold uppercase tracking-wide text-apple-gray-400 mb-1">{owners.length > 1 ? 'Owners' : 'Owner'}</div>
            {owners.length === 0 ? (
              <span className="text-apple-gray-500">Unassigned</span>
            ) : (
              <ul className="space-y-1">
                {owners.map((person) => (
                  <li key={person.id} className="flex items-center gap-2">
                    <Avatar name={person.name} size="sm" />
                    <span className="text-apple-gray-900">{person.name}</span>
                    {getRoleLabel(person) && <span className="text-xs text-apple-gray-500 capitalize">{getRoleLabel(person)}</span>}
                  </li>
                ))}
              </ul>
            )}
          </div>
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
