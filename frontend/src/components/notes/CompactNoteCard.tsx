import { pastelAvatar, isDarkMode } from '../../utils/bubbleAvatar';
import { rowButtonProps } from '../../utils/a11y';
import { GripVertical, Users, FileText, Image, Handshake, StickyNote, MapPinned, ShieldAlert, Mail, Pin, PinOff, type LucideIcon } from 'lucide-react';
import { memo, useState, useEffect, useRef } from 'react';
import { getActionItems } from '../../services/api';
import type { Note, ActionItem, Account, MeetingType } from '../../types';
import { wrapAccountNamesWithBlur } from '../../utils/account';
import { MaskedText } from '../common/MaskedText';

// Note-type taxonomy. Legacy 'online' value maps to 'customer';
// 'onsite' (On-site Customer) is its own type.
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

// Label + meeting-type color tokens per note type. Tokens: meeting-customer /
// meeting-onsite / meeting-partner / meeting-internal / meeting-generic (defined
// in theme.css + tailwind.config). Full class strings are spelled out so
// Tailwind's JIT keeps them.
const NOTE_TYPE_META: Record<
  NoteType,
  { label: string; badge: string; Icon: LucideIcon }
> = {
  customer: { label: 'Customer', badge: 'bg-meeting-customer-light text-meeting-customer-dark', Icon: Users },
  onsite: { label: 'On-site Customer', badge: 'bg-meeting-onsite-light text-meeting-onsite-dark', Icon: MapPinned },
  email: { label: 'E-Mail', badge: 'bg-meeting-email-light text-meeting-email-dark', Icon: Mail },
  partner: { label: 'Partner', badge: 'bg-meeting-partner-light text-meeting-partner-dark', Icon: Handshake },
  internal: { label: 'Internal', badge: 'bg-meeting-internal-light text-meeting-internal-dark', Icon: FileText },
  generic: { label: 'Generic', badge: 'bg-meeting-generic-light text-meeting-generic-dark', Icon: StickyNote },
};

interface CompactNoteCardProps {
  note: Note;
  isSelected: boolean;
  onClick: () => void;
  /** Shows the pin button (on hover, always while the note is pinned). */
  onTogglePin?: () => void;
  dragHandleProps?: Record<string, any>;
  accountBrandColor?: string;
  maskAccountNames?: boolean;
  accounts?: Account[];
}

// Cards of a long list unmount and mount again while you scroll (see WindowedItem): keep the last
// answer for a short while and share a running request, so scrolling does not refetch every card.
const ACTION_CACHE_MS = 10_000;
const actionCache = new Map<number, { at: number; items: ActionItem[] }>();
const actionInflight = new Map<number, Promise<ActionItem[]>>();
function loadActionItemsCached(noteId: number): Promise<ActionItem[]> {
  const hit = actionCache.get(noteId);
  if (hit && Date.now() - hit.at < ACTION_CACHE_MS) return Promise.resolve(hit.items);
  const running = actionInflight.get(noteId);
  if (running) return running;
  const request = getActionItems({ note_id: noteId })
    .then((items) => { actionCache.set(noteId, { at: Date.now(), items }); return items; })
    .finally(() => { actionInflight.delete(noteId); });
  actionInflight.set(noteId, request);
  return request;
}

function CompactNoteCard({
  note,
  isSelected,
  onClick: onClickProp,
  onTogglePin,
  dragHandleProps,
  accountBrandColor,
  maskAccountNames = false,
  accounts = [],
}: CompactNoteCardProps) {
  // The click handler is an inline closure at every call site; keep the latest one in a ref so the
  // card can be memoised (see the comparator below) without ever calling a stale handler.
  const onClickRef = useRef(onClickProp);
  onClickRef.current = onClickProp;
  const onClick = () => onClickRef.current();
  const onTogglePinRef = useRef(onTogglePin);
  onTogglePinRef.current = onTogglePin;
  const [actionItems, setActionItems] = useState<ActionItem[]>(() => actionCache.get(note.id)?.items ?? []);
  const assignees = [
    ...(note.assigned_persons ?? []).map(p => ({ id: p.id, name: p.name, kind: 'person' as const })),
    ...(note.assigned_customers ?? []).map(c => ({ id: c.id, name: c.name, kind: 'customer' as const })),
  ];

  // Load action items for this note
  useEffect(() => {
    const loadActionItems = async () => {
      try {
        const items = await loadActionItemsCached(note.id);
        setActionItems(items);
      } catch (error) {
        console.error('Failed to load action items:', error);
      }
    };
    loadActionItems();
  }, [note.id]);
  
  const formatDate = (value?: string) => {
    if (!value) return '';
    const hasTimezone = /[zZ]|[+\-]\d{2}:?\d{2}$/.test(value);
    const normalized = hasTimezone ? value : `${value.replace(' ', 'T')}Z`;
    const date = new Date(normalized);
    const now = new Date();
    const diffMs = now.getTime() - date.getTime();
    const diffMins = Math.floor(diffMs / 60000);
    const diffHours = Math.floor(diffMs / 3600000);
    const diffDays = Math.floor(diffMs / 86400000);
    
    // Show relative time for recent updates
    if (diffMins < 1) return '<1m ago';
    if (diffMins < 60) return `${diffMins}m ago`;
    if (diffHours < 24) return `${diffHours}h ago`;
    if (diffDays < 7) return `${diffDays}d ago`;
    
    // Show date/time for older updates
    return new Intl.DateTimeFormat('de-DE', {
      timeZone: 'Europe/Berlin',
      month: 'short',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
    }).format(date);
  };

  // Resolve the note-type, mapping any legacy values to the new taxonomy.
  const noteType = normalizeNoteType(note.meeting_type as MeetingType | string);

  const getContentPreview = () => {
    if (!note.content) return null;
    
    // Apply account name masking if enabled
    let content = note.content;
    if (maskAccountNames && accounts.length > 0) {
      content = wrapAccountNamesWithBlur(content, accounts, maskAccountNames);
    }
    
    // plain prose in the Bubble list: drop table syntax and emphasis markers
    content = content
      .replace(/^\s*\|?[\s:|-]*-{3,}[\s:|-]*\|?\s*$/gm, ' ')
      .replace(/\|/g, ' ')
      .replace(/(\*\*|__)(.+?)\1/g, '$2')
      .replace(/\*\*|__/g, '')
      .replace(/(^|\s)[*_]([^*_\n]+)[*_](?=\s|[.,;:!?]|$)/g, '$1$2');

    // Process markdown to keep bold formatting but remove other markdown
    let processed = content
      .replace(/<[^>]*>/g, '') // Remove HTML tags
      .replace(/#{1,6}\s/g, '') // Remove markdown headers
      .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1') // Convert links to text
      .replace(/`([^`]+)`/g, '$1') // Remove inline code markers
      .replace(/^[-*+]\s/gm, '') // Remove list markers
      .replace(/^\d+\.\s/gm, '') // Remove numbered list markers
      .replace(/\n+/g, ' ') // Replace newlines with spaces
      .replace(/\s+/g, ' ') // Normalize whitespace
      .trim();
    
    // Truncate at 100 chars while trying to keep complete words
    const maxLength = 100;
    let truncated = processed.slice(0, maxLength);
    const needsTruncation = processed.length > maxLength;
    
    if (needsTruncation) {
      // Try to cut at last complete word
      const lastSpace = truncated.lastIndexOf(' ');
      if (lastSpace > maxLength * 0.8) { // Only if we're not cutting too much
        truncated = truncated.slice(0, lastSpace);
      }
    }
    
    // Parse bold markdown (**text** or __text__) and convert to React elements
    const parts: (string | JSX.Element)[] = [];
    let lastIndex = 0;
    const boldRegex = /(\*\*|__)([^*_]+)(\*\*|__)/g;
    let match;
    
    while ((match = boldRegex.exec(truncated)) !== null) {
      // Add text before the bold
      if (match.index > lastIndex) {
        parts.push(truncated.slice(lastIndex, match.index));
      }
      // Add bold text
      parts.push(<strong key={match.index}>{match[2]}</strong>);
      lastIndex = match.index + match[0].length;
    }
    
    // Add remaining text
    if (lastIndex < truncated.length) {
      parts.push(truncated.slice(lastIndex));
    }
    
    // Add ellipsis if truncated
    if (needsTruncation) {
      parts.push('...');
    }
    
    return parts.length > 0 ? parts : truncated + (needsTruncation ? '...' : '');
  };

  return (
    <div
      data-hotkey-item data-item-id={note.id}
      className={`note-card${isSelected ? ' is-selected' : ''}`}
      style={accountBrandColor ? ({ ['--acct' as string]: accountBrandColor } as React.CSSProperties) : undefined}
    >
      {/* Title Section with Background - Full Width including drag handle */}
      <div className="note-card-head flex items-center">
        {/* Drag Handle - Color indicates embedding status */}
        {dragHandleProps && (
          <div
            {...Object.fromEntries(
              Object.entries(dragHandleProps).filter(([key]) => key !== 'role')
            )}
            data-vector-hint
            className={`flex-shrink-0 w-5 flex items-center justify-center cursor-grab active:cursor-grabbing py-2 ${
              note.embedding_ready
                ? 'text-apple-gray-400 hover:text-apple-gray-600'
                : 'text-warning hover:text-warning'
            }`}
            title={note.embedding_status === 'pending' ? 'Indexing…' : note.embedding_status === 'failed' ? 'Indexing failed — will be retried' : note.embedding_ready ? 'Embedding in sync' : 'Embedding needs update'}
          >
            <GripVertical className="w-3.5 h-3.5" />
          </div>
        )}
        
        {/* Title and Date */}
        <div className="flex-1 px-2.5 py-2 flex items-center justify-between gap-2 cursor-pointer" {...rowButtonProps(onClick)}>
          <div className="flex items-center gap-1.5 flex-1 min-w-0">
            {note.is_sensitive && <ShieldAlert className="w-4 h-4 text-amber-500 flex-shrink-0" />}
            <h3
              className="text-[13px] font-semibold text-apple-gray-900 flex-1 line-clamp-1 min-w-0"
            >
              <MaskedText text={note.title} accounts={accounts} maskEnabled={maskAccountNames} />
            </h3>
          </div>
          <span className="text-[10px] text-apple-gray-500 whitespace-nowrap flex-shrink-0">
            {formatDate(note.updated_at || note.created_at)}
          </span>
        </div>
        {onTogglePin && (
          <button
            type="button"
            className={`nc-pin${note.is_pinned ? ' is-on' : ''}`}
            aria-pressed={!!note.is_pinned}
            aria-label={note.is_pinned ? `Unpin ${note.title}` : `Pin ${note.title}`}
            title={note.is_pinned ? 'Unpin' : 'Pin to the top of the list'}
            onPointerDown={e => e.stopPropagation()}
            onClick={() => onTogglePinRef.current?.()}
          >
            {note.is_pinned ? <><Pin className="nc-pin-on" /><PinOff className="nc-pin-off" /></> : <Pin />}
          </button>
        )}
      </div>

      {/* Card Content */}
      <div className="cursor-pointer" onClick={onClick} role="presentation">

          {/* Rest of Card Content */}
          <div className="px-2.5 pb-2.5 pt-1.5">

            {/* Compact Metadata Row */}
            <div className="flex items-center gap-1.5 mb-1.5">
            {/* Note Type badge - color-coded via meeting-type tokens */}
            {noteType && (() => {
              const { label, badge, Icon } = NOTE_TYPE_META[noteType];
              return (
                <span
                  className={`flex items-center gap-0.5 px-1.5 py-0.5 rounded text-[9px] font-medium ${badge}`}
                  title={label}
                >
                  <Icon className="w-2.5 h-2.5" />
                  <span>{label}</span>
                </span>
              );
            })()}
            
            {/* Image Indicator - Show if note has images */}
            {note.content && note.content.includes('![') && (
              <span
                className="flex items-center gap-0.5 px-1.5 py-0.5 rounded text-[9px] bg-techsales-light text-techsales-dark font-medium"
                title="Contains images"
              >
                <Image className="w-2.5 h-2.5" />
              </span>
            )}
            
            {/* Tags - Show only first tag */}
            {note.tags && note.tags.length > 0 && (
              <span className="px-1.5 py-0.5 rounded text-[9px] bg-apple-blue-50 text-apple-blue-700 font-medium">
                {note.tags[0]}
                {note.tags.length > 1 && ` +${note.tags.length - 1}`}
              </span>
            )}
            
            {/* Action Items Count */}
            {actionItems.length > 0 && (
              <span
                className="inline-flex items-center justify-center min-w-[16px] h-[16px] px-1 rounded-full text-[9px] font-bold"
                style={
                  accountBrandColor
                    ? (() => {
                        const hex = accountBrandColor.replace('#', '');
                        const r = parseInt(hex.slice(0, 2), 16);
                        const g = parseInt(hex.slice(2, 4), 16);
                        const b = parseInt(hex.slice(4, 6), 16);
                        const bgColor = `rgba(${r}, ${g}, ${b}, 0.15)`;
                        
                        return {
                          backgroundColor: bgColor,
                          // lifted towards white in dark mode (--chip-lift), unchanged in light mode
                          color: `color-mix(in srgb, ${accountBrandColor} 55%, var(--chip-lift, ${accountBrandColor}))`
                        };
                      })()
                    : {
                        backgroundColor: "#F3F4F6",
                        color: "#6B7280"
                      }
                }
              >
                {actionItems.length}
              </span>
            )}

            {/* Assignees: people (blue) and customer contacts (green) as initials */}
            {assignees.length > 0 && (
              <span
                className={`ml-auto flex items-center -space-x-1 flex-shrink-0${note.is_sensitive ? ' blur-sm select-none' : ''}`}
                title={assignees.map(a => a.name).join(', ')}
              >
                {assignees.slice(0, 3).map(a => (
                  <span
                    key={`${a.kind}-${a.id}`}
                    className={`w-4 h-4 rounded-full border border-white text-[8px] font-bold flex items-center justify-center ${
                      a.kind === 'customer' ? 'bg-emerald-100 text-emerald-700' : 'bg-apple-blue-100 text-apple-blue-700'
                    }`}
                    style={pastelAvatar(a.name, isDarkMode())}
                  >
                    {a.name.trim().split(/\s+/).slice(0, 2).map((w) => w[0]).join('').toUpperCase()}
                  </span>
                ))}
                {assignees.length > 3 && (
                  <span className="w-4 h-4 rounded-full border border-white bg-apple-gray-100 text-apple-gray-600 text-[8px] font-bold flex items-center justify-center">
                    +{assignees.length - 3}
                  </span>
                )}
              </span>
            )}
            
          </div>

          {/* Content Preview - More compact (blurred when the note is sensitive) */}
          {getContentPreview() && (
            <div className={`text-[10px] text-apple-gray-500 line-clamp-1 mb-1.5${note.is_sensitive ? ' blur-sm select-none' : ''}`}>
              {getContentPreview()}
            </div>
          )}

        </div>
      </div>
    </div>
  );
}

const shallowSame = (a?: Record<string, unknown>, b?: Record<string, unknown>) => {
  if (a === b) return true;
  if (!a || !b) return false;
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every(k => a[k] === b[k]);
};

/** Re-render only when what the card shows changes (not when the parent list re-renders). */
export default memo(CompactNoteCard, (prev, next) =>
  prev.note === next.note &&
  prev.isSelected === next.isSelected &&
  !prev.onTogglePin === !next.onTogglePin &&
  prev.accountBrandColor === next.accountBrandColor &&
  prev.maskAccountNames === next.maskAccountNames &&
  prev.accounts === next.accounts &&
  shallowSame(prev.dragHandleProps, next.dragHandleProps));
