import { useEscapeClose } from '../../hooks/useDialogClose';
import { useEffect, useState } from 'react';
import { Building2, Calendar, Check, ChevronLeft, ChevronRight, FileText, Lock, Users, X } from 'lucide-react';
import EnhancedMarkdown from '../common/EnhancedMarkdown';
import { getNote } from '../../services/api';
import type { Note } from '../../types';

interface NotePreviewDialogProps {
  noteId: number;
  /** Whether the note is assigned to the activity right now. */
  assigned: boolean;
  onAssign: () => void;
  onUnassign: () => void;
  onClose: () => void;
  /** Account name shown in the header. */
  accountName?: string;
  /** Position inside the list the user came from, for Previous / Next. */
  position?: { index: number; total: number };
  onPrevious?: () => void;
  onNext?: () => void;
}

function isTyping(e: KeyboardEvent): boolean {
  const t = e.target as HTMLElement | null;
  return !!t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable);
}

/** Read-only look at a note from the activity editor. Nothing changes until Assign / Unassign is pressed. */
function NotePreviewDialog({ noteId, assigned, onAssign, onUnassign, onClose, accountName, position, onPrevious, onNext }: NotePreviewDialogProps) {
  const [note, setNote] = useState<Note | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    setNote(null);
    setError(null);
    getNote(noteId)
      .then((n) => alive && setNote(n))
      .catch(() => alive && setError('The note could not be loaded.'));
    return () => {
      alive = false;
    };
  }, [noteId]);

  useEscapeClose(onClose);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'ArrowLeft' && onPrevious && !isTyping(e)) {
        onPrevious();
      } else if (e.key === 'ArrowRight' && onNext && !isTyping(e)) {
        onNext();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [onPrevious, onNext]);

  return (
    <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black bg-opacity-40" onClick={onClose} role="dialog" aria-label="Note preview">
      <div role="presentation"
        className="w-[820px] max-w-[95vw] h-[85vh] max-h-[85vh] flex flex-col overflow-hidden rounded-lg shadow-xl border border-apple-gray-200"
        style={{ backgroundColor: 'var(--color-bg-primary)' }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3 p-4 border-b border-apple-gray-200">
          <div className="min-w-0">
            <div className="text-[10px] font-semibold uppercase tracking-wide text-apple-gray-400">Note preview</div>
            <h3 className="text-base font-semibold text-apple-gray-900 break-words flex items-center gap-2">
              <FileText className="w-4 h-4 flex-shrink-0 text-apple-gray-400" />
              {note?.title ?? 'Loading…'}
            </h3>
            {note && (
              <div className="flex flex-wrap items-center gap-1.5 mt-1.5 text-[11px] text-apple-gray-600">
                <span className={`px-1.5 py-0.5 rounded-full font-medium ${assigned ? 'bg-primary text-white' : 'bg-apple-gray-100 text-apple-gray-600'}`}>
                  {assigned ? 'Assigned' : 'Not assigned'}
                </span>
                {note.due_date && (
                  <span className="inline-flex items-center gap-1"><Calendar className="w-3 h-3" />{note.due_date}</span>
                )}
                {note.meeting_type && <span className="px-1.5 py-0.5 rounded bg-apple-gray-100 capitalize">{String(note.meeting_type).replace(/_/g, ' ')}</span>}
                {accountName && <span className="inline-flex items-center gap-1"><Building2 className="w-3 h-3" />{accountName}</span>}
                {note.is_sensitive && (
                  <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-warning-light text-warning-dark"><Lock className="w-3 h-3" />Sensitive</span>
                )}
                {(note.assigned_persons ?? []).length > 0 && (
                  <span className="inline-flex items-center gap-1"><Users className="w-3 h-3" />{(note.assigned_persons ?? []).map((p) => p.name).join(', ')}</span>
                )}
                {(note.tags ?? []).map((t) => (
                  <span key={t} className="px-1.5 py-0.5 rounded-full bg-apple-gray-100 text-apple-gray-700">#{t}</span>
                ))}
              </div>
            )}
          </div>
          <button onClick={onClose} className="p-1.5 hover:bg-apple-gray-100 rounded-lg" aria-label="Close preview">
            <X className="w-4 h-4 text-apple-gray-600" />
          </button>
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto p-5 text-sm text-apple-gray-800">
          {error && <p className="text-error-dark">{error}</p>}
          {!error && !note && <p className="text-apple-gray-500">Loading…</p>}
          {note &&
            (note.content ? (
              <div className="prose prose-sm max-w-none text-apple-gray-800 note-content">
                <EnhancedMarkdown content={note.content} />
              </div>
            ) : (
              <p className="text-apple-gray-400">This note has no text.</p>
            ))}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 p-3 border-t border-apple-gray-200">
          <div className="flex items-center gap-1">
            {position && (
              <>
                <button onClick={onPrevious} disabled={!onPrevious} className="p-1.5 rounded-md hover:bg-apple-gray-100 disabled:opacity-30" aria-label="Previous note" title="Previous note">
                  <ChevronLeft className="w-4 h-4" />
                </button>
                <span className="text-[11px] text-apple-gray-500 tabular-nums">{position.index + 1} / {position.total}</span>
                <button onClick={onNext} disabled={!onNext} className="p-1.5 rounded-md hover:bg-apple-gray-100 disabled:opacity-30" aria-label="Next note" title="Next note">
                  <ChevronRight className="w-4 h-4" />
                </button>
              </>
            )}
          </div>
          <div className="flex gap-2">
            <button onClick={onClose} className="px-3 py-1.5 text-xs font-medium bg-apple-gray-200 text-apple-gray-700 rounded-md hover:bg-apple-gray-300">
              Close
            </button>
            {assigned ? (
              <button onClick={onUnassign} className="px-3 py-1.5 text-xs font-medium border border-apple-gray-300 text-apple-gray-800 rounded-md hover:bg-apple-gray-100">
                Unassign
              </button>
            ) : (
              <button onClick={onAssign} className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-primary text-white rounded-md hover:bg-primary-hover">
                <Check className="w-3.5 h-3.5" /> Assign
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

export default NotePreviewDialog;
