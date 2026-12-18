/**
 * NoteCard Component
 * ==================
 * 
 * Displays a note preview card in the account view (AccountDetail page).
 * 
 * Features:
 *   - Markdown rendering (headings, bold, lists)
 *   - Drag-and-drop reordering via dnd-kit
 *   - Embedding status indicator (green = ready)
 *   - AI summarize button
 *   - Edit, duplicate, delete actions
 *   - Note type badge (customer/onsite/partner/internal/generic)
 *   - Tags, assigned persons, links display
 * 
 * Props:
 *   - note: Note object to display
 *   - accountId: Parent account ID
 *   - opportunities: Linked Salesforce opportunities
 *   - onUpdate: Callback after changes
 *   - onEdit: Callback to open editor
 *   - onView: Callback to open viewer
 *   - onDuplicate: Callback to duplicate note
 * 
 * Markdown Rendering:
 *   Uses ReactMarkdown with custom components for:
 *   - h1-h4: Styled headings
 *   - ul/ol/li: Styled lists
 *   - strong: Bold text
 *   - img: Hidden in preview (shown in NoteViewer)
 * 
 * Related Files:
 *   - src/components/NoteEditor.tsx: Create/edit modal
 *   - src/components/NoteViewer.tsx: Full view modal
 *   - src/components/AccountDetail.tsx: Parent component
 *   - backend/app/api/notes.py: Note API endpoints
 */
import { rowButtonProps } from '../../utils/a11y';
import { useState, useEffect, useRef } from 'react';
import { useCancelableRequest } from '../../hooks/useCancelableRequest';
import { isAiStopped } from '../../utils/ai/aiStop';
import AiStopButton from '../common/AiStopButton';
import { AttachmentAiDot } from './AttachmentAiInfo';
import { Calendar, Tag, Users, Trash2, Edit, GripVertical, Copy, RefreshCw, Sparkles, Image, Handshake, FileText, StickyNote, MapPinned, Database, CheckSquare, ShieldAlert, Paperclip, Mail, type LucideIcon } from 'lucide-react';
import { useSortable } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import ReactMarkdown from 'react-markdown';
import { useNavigate } from 'react-router-dom';
import MdLink from '../common/MdLink';
import { deleteNote, regenerateNoteEmbedding, summarizeNoteStream, getActionItems, getAccounts, getNoteImages, deleteImage, type NoteImage } from '../../services/api';
import type { Note, SalesforceOpportunity, ActionItem, Account, MeetingType } from '../../types';

// Note-type taxonomy. Legacy 'online' value maps to 'customer';
// 'onsite' (On-site Customer) is its own type and shows LOCATION.
type NoteType = 'customer' | 'onsite' | 'email' | 'partner' | 'internal' | 'generic';

const normalizeNoteType = (type?: string): NoteType | undefined => {
  if (!type) return undefined;
  if (type === 'online' || type === 'customer') return 'customer';
  if (type === 'onsite') return 'onsite';
  if (type === 'email') return 'email';
  if (type === 'partner') return 'partner';
  if (type === 'internal') return 'internal';
  if (type === 'generic') return 'generic';
  return undefined;
};

// Label + meeting-type color tokens per note type. Full class strings are
// spelled out so Tailwind's JIT keeps them (no dynamic interpolation).
const NOTE_TYPE_META: Record<
  NoteType,
  { label: string; icon: string; text: string; Icon: LucideIcon }
> = {
  customer: { label: 'Customer', icon: 'text-meeting-customer', text: 'text-meeting-customer-dark', Icon: Users },
  onsite: { label: 'On-site Customer', icon: 'text-meeting-onsite', text: 'text-meeting-onsite-dark', Icon: MapPinned },
  email: { label: 'E-Mail', icon: 'text-meeting-email', text: 'text-meeting-email-dark', Icon: Mail },
  partner: { label: 'Partner', icon: 'text-meeting-partner', text: 'text-meeting-partner-dark', Icon: Handshake },
  internal: { label: 'Internal', icon: 'text-meeting-internal', text: 'text-meeting-internal-dark', Icon: FileText },
  generic: { label: 'Generic', icon: 'text-meeting-generic', text: 'text-meeting-generic-dark', Icon: StickyNote },
};
import { getLinkIconInfo, separateOpportunitiesAndLinks } from '../../utils/ui';
import { MaskedText } from '../common/MaskedText';
import ModalDialog from '../common/ModalDialog';
import AiBubbles from '../common/AiBubbles';
import AiInlineError from '../common/AiInlineError';
import { useAiStatus } from '../../hooks/useAiStatus';
import { refreshAiActivity } from '../../hooks/useAiActivity';
import { describeAiError, type AiErrorInfo } from '../../utils/health/aiStatus';
import MilvusDataModal from '../dev-tools/MilvusDataModal';

// Clean markdown content: trim leading spaces from each line
const cleanMarkdownContent = (content: string): string => {
  return content
    .split('\n')
    .map(line => line.trimStart())
    .join('\n')
    .trim();
};

interface NoteCardProps {
  note: Note;
  accountId: number;
  opportunities?: SalesforceOpportunity[];
  maskAccountNames?: boolean;
  onUpdate: () => void;
  onEdit?: () => void;
  onView?: () => void;
  onDuplicate?: () => void;
}

function NoteCard({ note, accountId, opportunities = [], maskAccountNames = false, onUpdate, onEdit, onView, onDuplicate }: NoteCardProps) {
  const navigate = useNavigate();
  const [isDeleting, setIsDeleting] = useState(false);
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [isEmbedding, setIsEmbedding] = useState(false);
  const [isSummarizing, setIsSummarizing] = useState(false);
  const [aiError, setAiError] = useState<AiErrorInfo | null>(null);
  const aiStatus = useAiStatus();
  const summaryRequest = useCancelableRequest();
  const summaryBefore = useRef<{ summary: string | null; show: boolean; model: string | null } | null>(null);
  const [summary, setSummary] = useState<string | null>(null);
  const [showSummary, setShowSummary] = useState(false);
  const [summaryModelUsed, setSummaryModelUsed] = useState<string | null>(null);
  const [showMilvusData, setShowMilvusData] = useState(false);
  const [actionItems, setActionItems] = useState<ActionItem[]>([]);
  const [accounts, setAccounts] = useState<Account[]>([]);
  // Attachments
  const [attachments, setAttachments] = useState<NoteImage[]>([]);
  const [pendingAttachDelete, setPendingAttachDelete] = useState<{ id: string; name: string } | null>(null);
  const {
    attributes,
    listeners,
    setNodeRef,
    setActivatorNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id: note.id });

  // Load accounts for masking
  useEffect(() => {
    const loadAccounts = async () => {
      try {
        const data = await getAccounts();
        setAccounts(data);
      } catch (error) {
        console.error('Failed to load accounts:', error);
      }
    };
    loadAccounts();
  }, []);

  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0.5 : 1,
  };

  // Load action items for this note
  useEffect(() => {
    const loadActionItems = async () => {
      try {
        const items = await getActionItems({ note_id: note.id });
        setActionItems(items);
      } catch (error) {
        console.error('Failed to load action items:', error);
      }
    };
    loadActionItems();
  }, [note.id]);

  // Load file attachments for this note
  useEffect(() => {
    let active = true;
    getNoteImages(note.id)
      .then(d => { if (active) setAttachments(d.filter(a => a.kind === 'file')); })
      .catch(() => {});
    return () => { active = false; };
  }, [note.id]);

  // Refresh when changed elsewhere (editor, rail)
  useEffect(() => {
    const onChanged = (e: Event) => {
      const detail = (e as CustomEvent).detail;
      if (detail?.noteId === note.id) {
        getNoteImages(note.id)
          .then(d => setAttachments(d.filter(a => a.kind === 'file')))
          .catch(() => {});
      }
    };
    window.addEventListener('note-attachments-changed', onChanged);
    return () => window.removeEventListener('note-attachments-changed', onChanged);
  }, [note.id]);

  const handleDeleteAttachment = (id: string, name: string) => {
    setPendingAttachDelete({ id, name });
  };

  const confirmDeleteAttachment = async () => {
    if (!pendingAttachDelete) return;
    const { id } = pendingAttachDelete;
    setPendingAttachDelete(null);
    setAttachments(prev => prev.filter(a => a.id !== id));
    try {
      await deleteImage(id);
      window.dispatchEvent(new CustomEvent('note-attachments-changed', { detail: { noteId: note.id } }));
    } catch (err) {
      console.error('Delete attachment failed', err);
      getNoteImages(note.id).then(d => setAttachments(d.filter(a => a.kind === 'file'))).catch(() => {});
    }
  };

  const handleDelete = async () => {
    setIsDeleting(true);
    try {
      await deleteNote(note.id);
      onUpdate();
    } catch (error) {
      console.error('Failed to delete note:', error);
      setErrorMessage('Failed to delete note.');
    } finally {
      setIsDeleting(false);
    }
  };

  const handleEmbedding = async (event: React.MouseEvent) => {
    event.stopPropagation();
    if (isEmbedding) return;
    setIsEmbedding(true);
    try {
      // Regenerate embedding - this is synchronous and waits for completion
      await regenerateNoteEmbedding(note.id);
      
      // Wait a bit to ensure the spinner is visible to the user
      await new Promise(resolve => setTimeout(resolve, 500));
      
      onUpdate();
    } catch (error) {
      console.error('Failed to regenerate embedding:', error);
      setErrorMessage('Failed to regenerate embedding.');
    } finally {
      setIsEmbedding(false);
    }
  };

  // A stopped summary leaves the card as it was before (the earlier summary, or none).
  const restoreSummary = () => {
    const before = summaryBefore.current;
    summaryBefore.current = null;
    setSummary(before?.summary ?? null);
    setShowSummary(before?.show ?? false);
    setSummaryModelUsed(before?.model ?? null);
    setIsSummarizing(false);
  };
  const stopSummary = () => { summaryRequest.stop(); restoreSummary(); };

  const handleSummarize = async (event: React.MouseEvent) => {
    event.stopPropagation();
    if (isSummarizing) { stopSummary(); return; } // second click stops it
    setIsSummarizing(true);
    setAiError(null);
    summaryBefore.current = { summary, show: showSummary, model: summaryModelUsed };
    setSummaryModelUsed(null);
    const signal = summaryRequest.start();
    try {
      setSummary('');
      setShowSummary(true);
      const { done: response } = await summarizeNoteStream(note.id, accountId, { signal, onToken: (_p, text) => setSummary(text) });
      setSummary(response.summary);
      setSummaryModelUsed(response.model_used || null);
    } catch (error) {
      if (isAiStopped(error)) { if (!signal.aborted) restoreSummary(); return; } // stopped here or from the AI indicator
      console.error('Failed to summarize note:', error);
      setAiError(describeAiError(error, 'summarize this note'));
      refreshAiActivity();
    } finally {
      if (!signal.aborted) setIsSummarizing(false);
    }
  };

  const parseApiDateTime = (value: string) => {
    if (!value) return new Date(value);
    const hasTimezone = /[zZ]|[+\-]\d{2}:?\d{2}$/.test(value);
    const normalized = hasTimezone ? value : `${value.replace(' ', 'T')}Z`;
    return new Date(normalized);
  };

  const formatBerlinDate = (value: string) =>
    new Intl.DateTimeFormat('de-DE', {
      timeZone: 'Europe/Berlin',
      year: 'numeric',
      month: 'short',
      day: '2-digit',
    }).format(new Date(`${value}T00:00:00Z`));

  const formatBerlinDateTime = (value: string) =>
    new Intl.DateTimeFormat('de-DE', {
      timeZone: 'Europe/Berlin',
      year: 'numeric',
      month: 'short',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    }).format(parseApiDateTime(value));

  // Check if note content has embedded images
  const hasEmbeddedImages = note.content ? /!\[.*?\]\(.*?\)/.test(note.content) : false;

  return (
    <div
      ref={setNodeRef}
      style={style}
      className="card hover:shadow-apple-lg transition-shadow cursor-pointer"
      {...rowButtonProps(() => onView?.())}
    >
      <div className="flex justify-between items-start mb-4 gap-3">
        <div className="flex items-start gap-3 flex-1">
          <button
            ref={setActivatorNodeRef}
            type="button"
            className="mt-1 p-1 rounded-md text-apple-gray-400 hover:text-apple-gray-600 hover:bg-apple-gray-100 cursor-move"
            aria-label="Drag to reorder note"
            {...attributes}
            {...listeners}
          >
            <GripVertical className="w-4 h-4" />
          </button>
          <div className="flex-1">
            <div className="flex items-center gap-2">
              {note.is_sensitive && <ShieldAlert className="w-4 h-4 text-amber-500 flex-shrink-0" />}
              <h3 className="text-xl font-semibold text-apple-gray-900 line-clamp-1 flex-1 min-w-0" title={note.title}>
                {note.title}
              </h3>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  handleEmbedding(e);
                }}
                disabled={isEmbedding}
                data-vector-control
                className={`p-1 rounded-md transition ${
                  note.embedding_ready 
                    ? 'text-success hover:bg-success-light' 
                    : 'text-apple-gray-400 hover:bg-apple-gray-100'
                } ${isEmbedding ? 'opacity-60 cursor-not-allowed' : 'cursor-pointer'}`}
                title={isEmbedding ? 'Regenerating embedding...' : 'Regenerate embedding'}
                aria-label="Regenerate embedding"
              >
                <RefreshCw className={`w-3 h-3 ${isEmbedding ? 'animate-spin' : ''}`} />
              </button>
            </div>
          </div>
        </div>
        <div className="flex gap-1.5 items-center">
          {onDuplicate && (
            <button
              onClick={(e) => {
                e.stopPropagation();
                onDuplicate();
              }}
              className="p-1.5 hover:bg-apple-gray-100 rounded-lg transition-colors"
              title="Duplicate note"
            >
              <Copy className="w-3.5 h-3.5 text-apple-gray-600" />
            </button>
          )}
          {onEdit && (
            <button
              onClick={(e) => {
                e.stopPropagation();
                onEdit();
              }}
              className="p-1.5 hover:bg-apple-gray-100 rounded-lg transition-colors"
            >
              <Edit className="w-3.5 h-3.5 text-apple-gray-600" />
            </button>
          )}
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              e.preventDefault();
              setShowMilvusData(true);
            }}
            className="px-1.5 py-1 rounded text-[10px] transition-colors flex items-center gap-1 bg-apple-blue-50 text-apple-blue-700 hover:bg-apple-blue-100 border border-apple-blue-200"
            title="View Milvus data (debug) - Click to see embedding details"
          >
            <Database className="w-3 h-3 flex-shrink-0" />
            <span>Milvus</span>
          </button>
          <button
            onClick={(e) => {
              e.stopPropagation();
              setShowDeleteConfirm(true);
            }}
            disabled={isDeleting}
            className="p-1.5 hover:bg-error-light rounded-lg transition-colors"
          >
            <Trash2 className="w-3.5 h-3.5 text-error" />
          </button>
        </div>
      </div>

      {/* Action Items / Activities - Below buttons */}
      {actionItems.length > 0 && (
        <div className="mb-3 pt-2 border-t border-apple-gray-100">
          <div className="flex items-center gap-2 flex-wrap">
            <CheckSquare className="w-3.5 h-3.5 text-apple-gray-600 flex-shrink-0" />
            {actionItems.map((actionItem) => (
              <button
                key={actionItem.id}
                onClick={(e) => {
                  e.stopPropagation();
                  navigate(`/activity?actionItemId=${actionItem.id}`);
                }}
                className="text-xs text-apple-blue-600 hover:text-apple-blue-700 underline"
                title={`View activity: ${actionItem.title}`}
              >
                {actionItem.title}
              </button>
            ))}
          </div>
        </div>
      )}

      {note.content && (
        <div className="text-apple-gray-700 mb-4 prose prose-xs max-w-none text-xs note-card-content">
          <style>{`
            /* First level list uses disc bullets */
            .note-card-content ul {
              list-style-type: disc;
              padding-left: 1.25rem;
            }
            /* Nested lists use dash/hyphen style */
            .note-card-content ul ul {
              list-style-type: '- ';
            }
            .note-card-content ol {
              list-style-type: decimal;
              padding-left: 1.25rem;
            }
          `}</style>
          <div className={`line-clamp-6${note.is_sensitive ? ' blur-sm select-none' : ''}`}>
            <ReactMarkdown
              components={{
                h1: ({ children }) => <h1 className="text-sm font-bold mb-1">{children}</h1>,
                h2: ({ children }) => <h2 className="text-xs font-bold mb-1">{children}</h2>,
                h3: ({ children }) => <h3 className="text-xs font-semibold mb-1">{children}</h3>,
                h4: ({ children }) => <h4 className="text-xs font-semibold mb-1">{children}</h4>,
                p: ({ children }) => <p className="mb-2 last:mb-0">{children}</p>,
                strong: ({ children }) => <strong className="font-semibold">{children}</strong>,
                code: ({ children, className }) => {
                  const isBlock = className?.includes('language-');
                  return isBlock ? (
                    <code className={`${className} block bg-gray-100 p-1 rounded text-xs overflow-x-auto text-gray-800`}>{children}</code>
                  ) : (
                    <code className="bg-gray-100 px-1 py-0.5 rounded text-xs font-mono text-gray-800">{children}</code>
                  );
                },
                pre: ({ children }) => <pre className="bg-gray-100 p-2 rounded text-xs overflow-x-auto mb-2 text-gray-800">{children}</pre>,
                ul: ({ children }) => <ul className="mb-2 space-y-0.5 ml-5 pl-0">{children}</ul>,
                ol: ({ children }) => <ol className="mb-2 space-y-0.5 ml-5 pl-0">{children}</ol>,
                li: ({ children }) => <li className="mb-0.5 ml-0">{children}</li>,
                // Don't render images in account view preview
                img: () => null,
                a: ({ children, href }) => <MdLink href={href} className="underline">{children}</MdLink>,
              }}
            >
              {cleanMarkdownContent(note.content)}
            </ReactMarkdown>
          </div>
        </div>
      )}

      {/* Image indicator and Tags - own row */}
      {(hasEmbeddedImages || (note.tags && note.tags.length > 0)) && (
        <div className="flex items-center gap-3 mb-3 text-xs text-apple-gray-600">
          {hasEmbeddedImages && (
            <span title="Contains embedded images">
              <Image className="w-4 h-4 text-success flex-shrink-0" />
            </span>
          )}
          {note.tags && note.tags.length > 0 && (
            <div className="flex items-center gap-1.5">
              <Tag className="w-4 h-4 flex-shrink-0" />
              <div className="flex flex-wrap gap-1">
                {note.tags.map((tag) => (
                  <span
                    key={tag}
                    className="px-1.5 py-0.5 bg-apple-blue-50 text-apple-blue-700 rounded text-xs"
                  >
                    {tag}
                  </span>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Note Type, Location and Date - own row */}
      {(note.meeting_type || note.due_date) && (() => {
        const noteType = normalizeNoteType(note.meeting_type as MeetingType | string);
        const meta = noteType ? NOTE_TYPE_META[noteType] : undefined;
        return (
          <div className="flex flex-wrap items-center gap-4 mb-3 text-xs text-apple-gray-600">
            {/* Note Type Indicator */}
            {meta && (() => {
              const { label, icon, text, Icon } = meta;
              return (
                <div className="flex items-center gap-1.5" title={`${label} note`}>
                  <Icon className={`w-4 h-4 ${icon}`} />
                  <span className={text}>{label}</span>
                  {noteType === 'onsite' && note.location_city && (
                    <span className="text-apple-gray-500">
                      {` • ${note.location_city}`}
                      {note.location_address && `, ${note.location_address}`}
                    </span>
                  )}
                </div>
              );
            })()}
            {note.due_date && (
              <div className="flex items-center gap-1">
                <Calendar className="w-4 h-4" />
                <span>{formatBerlinDate(note.due_date)}</span>
              </div>
            )}
          </div>
        );
      })()}

      {/* People - own row */}
      {note.assigned_persons && note.assigned_persons.length > 0 && (
        <div className="flex items-center gap-1 mb-3 text-xs text-apple-gray-600">
          <Users className="w-4 h-4" />
          <span>{note.assigned_persons.map((p) => p.name).join(', ')}</span>
        </div>
      )}

      {/* OI and Links */}
      {opportunities.length > 0 && (() => {
        const { opportunities: oiLinks, otherLinks } = separateOpportunitiesAndLinks(opportunities);
        return (
          <>
            {oiLinks.length > 0 && (
              <div className="mb-3">
                <div className="text-xs font-semibold text-apple-gray-500 uppercase mb-1">
                  OI
                </div>
                <div className="flex flex-wrap gap-2 items-center">
                  {oiLinks.map((opportunity, index) => {
                    const linkInfo = getLinkIconInfo(opportunity.link);
                    return (
                      <a
                        key={`${opportunity.link}-${index}`}
                        href={opportunity.link}
                        target="_blank"
                        rel="noreferrer"
                        onClick={(event) => event.stopPropagation()}
                        className="flex items-center gap-1 text-xs text-apple-blue-600 hover:text-apple-blue-700 underline"
                        title={linkInfo.name}
                      >
                        <span className="flex-shrink-0">{linkInfo.icon}</span>
                        <span><MaskedText text={opportunity.title} accounts={accounts} maskEnabled={maskAccountNames} /></span>
                      </a>
                    );
                  })}
                </div>
              </div>
            )}
            {otherLinks.length > 0 && (
              <div className="mb-3">
                <div className="text-xs font-semibold text-apple-gray-500 uppercase mb-1">
                  Links
                </div>
                <div className="flex flex-wrap gap-2 items-center">
                  {otherLinks.map((link, index) => {
                    const linkInfo = getLinkIconInfo(link.link);
                    return (
                      <a
                        key={`${link.link}-${index}`}
                        href={link.link}
                        target="_blank"
                        rel="noreferrer"
                        onClick={(event) => event.stopPropagation()}
                        className="flex items-center gap-1 text-xs text-apple-blue-600 hover:text-apple-blue-700 underline"
                        title={linkInfo.name}
                      >
                        <span className="flex-shrink-0">{linkInfo.icon}</span>
                        <span><MaskedText text={link.title} accounts={accounts} maskEnabled={maskAccountNames} /></span>
                      </a>
                    );
                  })}
                </div>
              </div>
            )}
          </>
        );
      })()}


      {/* Attachments row */}
      {attachments.length > 0 && (
        <div className="mt-3 flex items-center gap-1.5 flex-wrap">
          <Paperclip className="w-3.5 h-3.5 text-apple-gray-400 flex-shrink-0" />
          {attachments.map(a => {
            const name = a.original_filename || a.filename;
            return (
              <span
                key={a.id}
                className="group inline-flex items-center gap-1 max-w-[160px] px-1.5 py-0.5 rounded bg-apple-gray-100 text-apple-gray-700 text-[11px]"
                title={name}
              >
                <FileText className="w-3 h-3 flex-shrink-0 text-apple-gray-500" />
                <span className="truncate flex-1 min-w-0">{name}</span>
                <AttachmentAiDot file={a} />
                <button
                  type="button"
                  onClick={(e) => { e.stopPropagation(); handleDeleteAttachment(a.id, name); }}
                  title={`Delete ${name}`}
                  className="flex-shrink-0 w-3.5 h-3.5 rounded flex items-center justify-center text-apple-gray-400 hover:text-red-600 hover:bg-red-100 transition-colors opacity-0 group-hover:opacity-100"
                >
                  <Trash2 className="w-2.5 h-2.5" />
                </button>
              </span>
            );
          })}
        </div>
      )}

      <div className="mt-4 flex items-center justify-between text-xs text-apple-gray-500">
        <div className="flex items-center gap-3">
          <span className="font-mono bg-apple-gray-100 px-1.5 py-0.5 rounded" title="Note ID">
            #{note.id}
          </span>
          <span>Created: {formatBerlinDateTime(note.created_at)}</span>
          {note.updated_at !== note.created_at && (
            <span>Updated: {formatBerlinDateTime(note.updated_at)}</span>
          )}
        </div>
        <div className="flex items-center gap-2">
          <button data-ai-control
            onClick={handleSummarize}
            className={`px-2 py-1 rounded text-xs transition-colors flex items-center gap-1 ${
              isSummarizing
                ? 'bg-apple-gray-100 text-apple-gray-600 hover:bg-apple-gray-200'
                : note.embedding_ready
                ? 'bg-apple-blue-50 text-apple-blue-700 hover:bg-apple-blue-100'
                : 'bg-apple-gray-100 text-apple-gray-600 hover:bg-apple-gray-200'
            }`}
            title={isSummarizing ? 'Summarizing… click to stop' : aiStatus.state === 'down' ? 'AI Summarize (Ollama is offline)' : note.embedding_ready ? "AI Summarize (using Milvus embeddings)" : "AI Summarize (no Milvus embeddings available)"}
            data-ai-down={aiStatus.state === 'down' ? 'true' : undefined}
          >
            <Sparkles className={`w-3 h-3${isSummarizing ? ' ai-spinning' : ''}`} />
            {isSummarizing ? 'Stop' : 'AI Summarize'}
          </button>
          {summaryModelUsed && (
            <span 
              className="px-2 py-1 rounded text-xs bg-success-light text-success-dark border border-success"
              title="Model used for summary"
            >
              {summaryModelUsed}
            </span>
          )}
        </div>
      </div>

      {isSummarizing && !summary && (
        <div role="presentation" className="mt-4 p-3 rounded-lg bg-apple-blue-50 border border-apple-blue-200 text-apple-blue-600" onClick={(e) => e.stopPropagation()}>
          <div className="ai-wait-stack">
            <AiBubbles variant="field" label="Summarizing…" />
            <AiStopButton onStop={stopSummary} />
          </div>
        </div>
      )}

      {aiError && !isSummarizing && (
        <div className="mt-4" onClick={(e) => e.stopPropagation()}>
          <AiInlineError error={aiError} onRetry={() => { setAiError(null); void handleSummarize({ stopPropagation() {} } as React.MouseEvent); }} />
        </div>
      )}

      {showSummary && summary && (
        <div className="mt-4 p-3 rounded-lg bg-apple-gray-50 border border-apple-gray-200">
          <div className="flex items-start justify-between mb-2">
            <h4 className="text-xs font-semibold text-apple-gray-700">AI Summary</h4>
            <button
              onClick={(e) => {
                e.stopPropagation();
                setShowSummary(false);
              }}
              className="text-apple-gray-400 hover:text-apple-gray-600"
            >
              ×
            </button>
          </div>
          <div className="prose prose-sm max-w-none text-xs text-apple-gray-700">
            <ReactMarkdown
              components={{
                p: ({ children }) => <p className="mb-2 last:mb-0">{children}</p>,
                strong: ({ children }) => <strong className="font-semibold">{children}</strong>,
                code: ({ children }) => <code className="bg-gray-200 px-1 py-0.5 rounded text-xs font-mono text-gray-800">{children}</code>,
                pre: ({ children }) => <pre className="bg-gray-200 p-2 rounded text-xs overflow-x-auto mb-2 text-gray-800">{children}</pre>,
                ul: ({ children }) => <ul className="list-disc list-inside mb-2 space-y-1">{children}</ul>,
                ol: ({ children }) => <ol className="list-decimal list-inside mb-2 space-y-1">{children}</ol>,
                a: ({ children, href }) => <MdLink href={href} className="underline">{children}</MdLink>,
              }}
            >
              {cleanMarkdownContent(summary)}
            </ReactMarkdown>
          </div>
        </div>
      )}

      {showDeleteConfirm && (
        <ModalDialog
          title="Delete note"
          message="Are you sure you want to delete this note?"
          confirmLabel="Delete"
          cancelLabel="Cancel"
          onConfirm={() => {
            setShowDeleteConfirm(false);
            handleDelete();
          }}
          onCancel={() => setShowDeleteConfirm(false)}
        />
      )}

      {errorMessage && (
        <ModalDialog
          title="Something went wrong"
          message={errorMessage}
          onConfirm={() => setErrorMessage(null)}
        />
      )}

      {showMilvusData && (
        <MilvusDataModal
          noteId={note.id}
          noteTitle={note.title}
          onClose={() => setShowMilvusData(false)}
        />
      )}

      {pendingAttachDelete && (
        <ModalDialog
          title="Delete attachment"
          message={`Delete "${pendingAttachDelete.name}"? This also removes its text from AI search.`}
          confirmLabel="Delete"
          cancelLabel="Cancel"
          onConfirm={confirmDeleteAttachment}
          onCancel={() => setPendingAttachDelete(null)}
        />
      )}
    </div>
  );
}

export default NoteCard;
