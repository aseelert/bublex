import { useEffect, useState, useCallback, type MouseEvent } from 'react';
import { X, Edit, Copy, Calendar, MapPin, Database, Car, FileText, MapPinned, StickyNote, Handshake, Network, ShieldAlert, Eye, EyeOff, Mail, CalendarPlus } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import MarkdownView from '../common/MarkdownView';
import MdLink from '../common/MdLink';
import type { Note, SalesforceOpportunity, Account } from '../../types';
import { getProductHighlights, getAccounts, type ProductHighlight } from '../../services/api';
import { highlightProductNames, WIKI_LINKED_CLASS } from '../../utils/formatting';
import { linkedProductNames, topicFor, useWikiTopics } from '../personal-sources/wikiTopics';
import { isPlainLeftClick, wikiHref } from '../personal-sources/shared';
import { highlightDates } from '../../utils/formatting';
import { highlightEmails } from '../../utils/formatting';
import { highlightLinks } from '../../utils/formatting';
import { noteIcsUrl } from '../../utils/calendar/calendarUrls';
import { wrapAccountNamesWithBlur } from '../../utils/account';
import MilvusDataModal from '../dev-tools/MilvusDataModal';
import { NoteDependencyViewer } from '../common/lazyModals';
import { useEscapeClose } from '../../hooks/useDialogClose';

// Helper functions to protect code blocks from highlighting
function protectCodeBlocks(content: string): {
  protectedContent: string;
  codeBlocks: string[]
} {
  const codeBlocks: string[] = [];
  let protectedContent = content;
  
  // Protect fenced code blocks (``` or ~~~) - must be done first
  protectedContent = protectedContent.replace(/(```[\s\S]*?```|~~~[\s\S]*?~~~)/g, (match) => {
    const index = codeBlocks.length;
    codeBlocks.push(match);
    return `\u200B__CODEBLOCK_${index}__\u200B`;
  });
  
  // Protect inline code (`) - single backticks
  protectedContent = protectedContent.replace(/`[^`\n]+`/g, (match) => {
    const index = codeBlocks.length;
    codeBlocks.push(match);
    return `\u200B__CODEBLOCK_${index}__\u200B`;
  });
  
  // Protect indented code blocks (4 spaces or tab at line start)
  // BUT exclude lines that are list items (start with -, *, +, or numbers after indentation)
  protectedContent = protectedContent.replace(/^([ ]{4}|\t)(.+)$/gm, (match, _indent, content) => {
    // Check if this is a list item (starts with -, *, +, or digit followed by . or ))
    if (/^\s*[-*+]/.test(content) || /^\s*\d+[.)]/.test(content)) {
      // This is a list item, don't protect it
      return match;
    }
    // This is an indented code block, protect it
    const index = codeBlocks.length;
    codeBlocks.push(match);
    return `\u200B__CODEBLOCK_${index}__\u200B`;
  });
  
  return { protectedContent, codeBlocks };
}

function restoreCodeBlocks(content: string, codeBlocks: string[]): string {
  let restored = content;
  codeBlocks.forEach((block, index) => {
    // Use global replace to handle all occurrences
    const placeholder = `\u200B__CODEBLOCK_${index}__\u200B`;
    restored = restored.split(placeholder).join(block);
  });
  return restored;
}

// Image Lightbox Component
interface ImageLightboxProps {
  src: string;
  alt: string;
  onClose: () => void;
}

function ImageLightbox({ src, alt, onClose }: ImageLightboxProps) {
  useEscapeClose(onClose);

  return (
    <div role="presentation" 
      className="fixed inset-0 bg-black/80 backdrop-blur-sm z-[100] flex items-center justify-center p-4"
      onClick={onClose}
    >
      <button
        onClick={onClose}
        className="absolute top-4 right-4 p-2 bg-white/10 hover:bg-white/20 rounded-full transition-colors"
        title="Close (ESC)"
      >
        <X className="w-6 h-6 text-white" />
      </button>
      <img role="presentation"
        src={src}
        alt={alt}
        className="max-w-[90vw] max-h-[90vh] object-contain rounded-lg shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      />
    </div>
  );
}

interface NoteViewerProps {
  note: Note;
  accountId?: number; // Optional, not used in component but kept for API compatibility
  account?: any; // Account object for brand color
  opportunities?: SalesforceOpportunity[];
  maskAccountNames?: boolean;
  masked?: boolean; // When true, blur the content and suppress the raw-text view
  onClose: () => void;
  onEdit: () => void;
  onDuplicate?: () => void;
  isInlineMode?: boolean; // When true, renders without modal backdrop
  onNavigateToActivity?: (activityId: number) => void; // Callback to navigate to activity dashboard
}

const formatBerlinDate = (value: string) =>
  new Intl.DateTimeFormat('de-DE', {
    timeZone: 'Europe/Berlin',
    year: 'numeric',
    month: 'short',
    day: '2-digit',
  }).format(new Date(`${value}T00:00:00Z`));


function NoteViewer({ note, opportunities = [], maskAccountNames = false, masked, onClose, onEdit, onDuplicate, isInlineMode = false, onNavigateToActivity }: NoteViewerProps) {
  const [lightboxImage, setLightboxImage] = useState<{ src: string; alt: string } | null>(null);
  const [showMilvusData, setShowMilvusData] = useState(false);
  const [showRawText, setShowRawText] = useState(false);
  const [showDependencyView, setShowDependencyView] = useState(false);
  const navigate = useNavigate();
  const [productHighlights, setProductHighlights] = useState<ProductHighlight[]>([]);
  // products with a wiki page (Personal sources): their pill in the text opens the page
  const wikiTopics = useWikiTopics();
  const openProductPage = (e: MouseEvent<HTMLDivElement>) => {
    const pill = (e.target as HTMLElement).closest(`.${WIKI_LINKED_CLASS}`);
    const topic = pill && isPlainLeftClick(e) ? topicFor(wikiTopics, 'products', pill.textContent) : undefined;
    if (topic) {
      e.preventDefault();
      navigate(wikiHref(topic.slug));
    }
  };
  const [accounts, setAccounts] = useState<Account[]>([]);
  // Standalone reveal state used only when no `masked` prop is provided.
  // Session-only, defaults to masked for sensitive notes, never persisted.
  const [selfRevealed, setSelfRevealed] = useState(false);
  useEffect(() => {
    setSelfRevealed(false);
  }, [note.id]);

  // When a `masked` prop is supplied, the parent owns reveal state. Otherwise
  // a sensitive note defaults to masked with its own internal reveal state.
  const isMasked = masked !== undefined ? masked : ((note.is_sensitive ?? false) && !selfRevealed);

  // Load product highlights and accounts
  useEffect(() => {
    const loadProductHighlights = async () => {
      try {
        const highlights = await getProductHighlights();
        setProductHighlights(highlights);
      } catch (error) {
        console.error('Failed to load product highlights:', error);
      }
    };
    
    const loadAccounts = async () => {
      try {
        const data = await getAccounts();
        setAccounts(data);
      } catch (error) {
        console.error('Failed to load accounts:', error);
      }
    };
    
    loadProductHighlights();
    loadAccounts();
  }, []);

  const closeLightbox = useCallback(() => {
    setLightboxImage(null);
  }, []);

  // The lightbox registers after the viewer, so it gets Esc first.
  useEscapeClose(onClose);

  // Conditional wrapper based on mode
  const ContentWrapper = isInlineMode ? 'div' : 'div';
  const wrapperClass = isInlineMode ? 'p-6' : 'modal-backdrop';
  const contentClass = isInlineMode ? '' : 'modal-content';

  return (
    <>
      {lightboxImage && (
        <ImageLightbox
          src={lightboxImage.src}
          alt={lightboxImage.alt}
          onClose={closeLightbox}
        />
      )}
      {showMilvusData && (
        <MilvusDataModal
          noteId={note.id}
          noteTitle={note.title}
          onClose={() => setShowMilvusData(false)}
        />
      )}
      {showDependencyView && (
        <NoteDependencyViewer
          note={note}
          opportunities={opportunities}
          onClose={() => setShowDependencyView(false)}
          onNavigateToNote={(noteId) => {
            setShowDependencyView(false);
            navigate(`/?account=${note.account_id}&note=${noteId}`);
          }}
          onNavigateToActivity={onNavigateToActivity}
        />
      )}
      <ContentWrapper className={wrapperClass} onClick={isInlineMode ? undefined : onClose}>
        <div role="presentation" className={contentClass} onClick={(e) => isInlineMode ? undefined : e.stopPropagation()}>
        {!isInlineMode && (
          <div className="mb-4">
            <div className="flex justify-between items-start gap-4 mb-2">
              <div className="flex-1">
                <h2 className="text-xl font-semibold text-apple-gray-900 flex items-center gap-1.5">
                  {note.is_sensitive && (
                    <><ShieldAlert className="w-5 h-5 text-amber-500 flex-shrink-0" aria-hidden="true" /><span className="sr-only">Sensitive note</span></>
                  )}
                  {note.title}
                </h2>
              </div>
              <div className="flex gap-2">
                {note.is_sensitive && masked === undefined && (
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      setSelfRevealed((v) => !v);
                    }}
                    className={`px-2 py-1 rounded text-xs transition-colors flex items-center gap-1 ${
                      selfRevealed
                        ? 'bg-amber-500 text-white hover:bg-amber-600'
                        : 'bg-apple-gray-100 text-apple-gray-700 hover:bg-apple-gray-200'
                    }`}
                    title={selfRevealed ? 'Hide sensitive content' : 'Reveal sensitive content'}
                  >
                    {selfRevealed ? <EyeOff className="w-3 h-3" /> : <Eye className="w-3 h-3" />}
                    <span>{selfRevealed ? 'Hide' : 'Reveal'}</span>
                  </button>
                )}
                {onDuplicate && (
                  <button
                    onClick={onDuplicate}
                    className="p-2 hover:bg-apple-gray-100 rounded-lg transition-colors"
                    title="Duplicate note"
                  >
                    <Copy className="w-4 h-4 text-apple-gray-600" />
                  </button>
                )}
                {note.due_date && (
                  <a
                    href={noteIcsUrl(note.id)}
                    download
                    className="p-2 hover:bg-apple-gray-100 rounded-lg transition-colors"
                    title="Add to calendar (.ics): a busy block 08:00-20:00 on the note date"
                    aria-label="Add to calendar"
                  >
                    <CalendarPlus className="w-4 h-4 text-apple-gray-600" />
                  </a>
                )}
                <button
                  onClick={onEdit}
                  className="p-2 hover:bg-apple-gray-100 rounded-lg transition-colors"
                  title="Edit note"
                >
                  <Edit className="w-4 h-4 text-apple-gray-600" />
                </button>
                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    setShowRawText(!showRawText);
                  }}
                  className={`px-2 py-1 rounded text-xs transition-colors flex items-center gap-1 ${
                    showRawText
                      ? 'bg-techsales-light text-techsales-dark hover:bg-techsales-light'
                      : 'bg-apple-gray-100 text-apple-gray-700 hover:bg-apple-gray-200'
                  }`}
                  title="Toggle raw text view - See markdown formatting (**, ```, etc.)"
                >
                  <FileText className="w-3 h-3" />
                  <span>{showRawText ? 'Rendered' : 'Raw'}</span>
                </button>
                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    setShowDependencyView(true);
                  }}
                  className="px-2 py-1 rounded text-xs transition-colors flex items-center gap-1 bg-techsales-light text-techsales-dark hover:bg-techsales-light"
                  title="View all note dependencies - See related notes, images, activities, links, and persons"
                >
                  <Network className="w-3 h-3" />
                  <span>Dependencies</span>
                </button>
                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    setShowMilvusData(true);
                  }}
                  className="px-2 py-1 rounded text-xs transition-colors flex items-center gap-1 bg-apple-blue-50 text-apple-blue-700 hover:bg-apple-blue-100"
                  title="View Milvus data (debug) - Click to see embedding details"
                >
                  <Database className="w-3 h-3" />
                  <span>Milvus</span>
                </button>
                <button
                  onClick={onClose}
                  className="p-2 hover:bg-apple-gray-100 rounded-lg transition-colors"
                  title="Close"
                >
                  <X className="w-4 h-4 text-apple-gray-600" />
                </button>
              </div>
            </div>
            {/* Meeting Type, Date, Location - all in one row below title */}
            <div className="flex flex-wrap items-center gap-3 text-xs text-apple-gray-600">
              {note.meeting_type && (() => {
                // 5-type taxonomy. Treat the legacy 'online' value as 'customer'
                // for display; 'onsite' is its own On-site Customer type.
                const raw = String(note.meeting_type);
                const meetingType = raw === 'online' ? 'customer' : raw;
                const ICONS: Record<string, typeof FileText> = {
                  customer: Car, onsite: MapPinned, email: Mail, partner: Handshake, internal: FileText, generic: StickyNote,
                };
                const COLORS: Record<string, string> = {
                  customer: 'bg-meeting-customer text-white',
                  onsite: 'bg-meeting-onsite text-white',
                  email: 'bg-meeting-email text-white',
                  partner: 'bg-meeting-partner text-white',
                  internal: 'bg-meeting-internal text-white',
                  generic: 'bg-meeting-generic text-white',
                };
                const LABELS: Record<string, string> = {
                  customer: 'Customer', onsite: 'On-site Customer', email: 'E-Mail', partner: 'Partner', internal: 'Internal', generic: 'Generic',
                };
                const MeetingIcon = ICONS[meetingType] || FileText;
                const cls = COLORS[meetingType] || COLORS.internal;
                return (
                  <span className={`flex items-center gap-1.5 px-2 py-1 rounded ${cls}`}>
                    <MeetingIcon className="w-3.5 h-3.5" />
                    <span>{LABELS[meetingType] || raw}</span>
                  </span>
                );
              })()}
              {note.due_date && (
                <div className="flex items-center gap-1.5">
                  <Calendar className="w-3.5 h-3.5" />
                  <span>{formatBerlinDate(note.due_date)}</span>
                </div>
              )}
              {String(note.meeting_type) === 'onsite' && note.location_city && (
                <div className="flex items-center gap-1.5">
                  <MapPin className="w-3.5 h-3.5 text-techsales" />
                  <span>
                    {note.location_city}
                    {note.location_address && `, ${note.location_address}`}
                  </span>
                </div>
              )}
            </div>
          </div>
        )}

        {note.content && (() => {
          // If showing raw text, display it in a pre-formatted block.
          // While masked we suppress the raw-markdown view entirely so the
          // underlying text can never leak through the blur.
          if (showRawText && !isMasked) {
            return (
              <div className="mb-4 min-h-[220px]">
                <pre className="bg-gray-50 border border-gray-300 rounded-md overflow-x-auto p-4 font-mono text-xs text-gray-800 whitespace-pre-wrap">
                  {note.content}
                </pre>
              </div>
            );
          }
          
          // Protect code blocks from highlighting
          const { protectedContent, codeBlocks } = protectCodeBlocks(note.content);
          
          // Apply product highlighting, date highlighting, email highlighting, link highlighting, and account name masking to non-code content
          let processedContent = highlightProductNames(protectedContent, productHighlights, linkedProductNames(wikiTopics));
          
          // Apply date highlighting
          processedContent = highlightDates(processedContent);
          
          // Apply email highlighting
          processedContent = highlightEmails(processedContent);
          
          // Apply link highlighting
          processedContent = highlightLinks(processedContent);
          
          // Apply account name masking if enabled
          if (maskAccountNames && accounts.length > 0) {
            processedContent = wrapAccountNamesWithBlur(processedContent, accounts, maskAccountNames);
          }
          
          // Restore code blocks after all highlighting
          processedContent = restoreCodeBlocks(processedContent, codeBlocks);
          
          return (
            <div
              className={`prose prose-sm max-w-none text-apple-gray-700 mb-4 min-h-[220px] note-content${
                isMasked ? ' blur-md select-none pointer-events-none' : ''
              }`}
              aria-hidden={isMasked || undefined}
              style={{ fontSize: '13px' }}
              onClick={openProductPage}
            >
              <style>{`
                /* First level list uses disc bullets */
                .note-content ul {
                  list-style-type: disc;
                }
                /* Nested lists use dash/hyphen style */
                .note-content ul ul {
                  list-style-type: '- ';
                }
                /* Product highlight styling - own products (blue text only) */
                .product-highlight {
                  font-weight: bold;
                  color: var(--color-highlight-product);
                }
                /* A product with a wiki page: a click opens the page */
                .note-content .has-wiki {
                  cursor: pointer;
                  text-decoration: underline dotted;
                  text-underline-offset: 3px;
                }
                /* Competitor product highlight styling (red text only) */
                .product-highlight-competitor {
                  font-weight: bold;
                  color: var(--color-highlight-competitor);
                }
                /* Email highlight styling - green underline like meeting type */
                .email-highlight {
                  text-decoration: underline;
                  text-decoration-color: var(--color-highlight-email);
                  text-decoration-thickness: 2px;
                  text-underline-offset: 2px;
                }
                /* Link highlight styling - blue underline */
                .link-highlight {
                  text-decoration: underline;
                  text-decoration-color: var(--color-highlight-product);
                  text-decoration-thickness: 2px;
                  text-underline-offset: 2px;
                }
              `}</style>
              <MarkdownView
                components={{
                a: ({ href, children }) => {
                  if (!href) return <a>{children}</a>;
                  
                  const lowerHref = href.toLowerCase();
                  
                  // Check for YouTube
                  if (lowerHref.includes('youtube.com') || lowerHref.includes('youtu.be')) {
                    let videoId = '';
                    if (lowerHref.includes('youtube.com/watch')) {
                      const url = new URL(href);
                      videoId = url.searchParams.get('v') || '';
                    } else if (lowerHref.includes('youtu.be/')) {
                      videoId = href.split('youtu.be/')[1]?.split('?')[0] || '';
                    }
                    
                    if (videoId) {
                      return (
                        <div className="my-4 max-w-3xl">
                          <div className="relative" style={{ paddingBottom: '56.25%' }}>
                            <iframe
                              src={`https://www.youtube.com/embed/${videoId}`}
                              frameBorder="0"
                              allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                              allowFullScreen
                              className="absolute top-0 left-0 w-full h-full rounded-lg"
                            />
                          </div>
                        </div>
                      );
                    }
                  }
                  
                  // Check for Vimeo
                  if (lowerHref.includes('vimeo.com/')) {
                    const videoId = href.split('vimeo.com/')[1]?.split('?')[0] || '';
                    if (videoId) {
                      return (
                        <div className="my-4 max-w-3xl">
                          <div className="relative" style={{ paddingBottom: '56.25%' }}>
                            <iframe
                              src={`https://player.vimeo.com/video/${videoId}`}
                              frameBorder="0"
                              allow="autoplay; fullscreen; picture-in-picture"
                              allowFullScreen
                              className="absolute top-0 left-0 w-full h-full rounded-lg"
                            />
                          </div>
                        </div>
                      );
                    }
                  }
                  
                  // Check for video files
                  const videoExtensions = ['.mp4', '.webm', '.ogg', '.mov'];
                  if (videoExtensions.some(ext => lowerHref.endsWith(ext))) {
                    return (
                      <div className="my-4 max-w-3xl">
                        <video controls className="w-full rounded-lg">
                          <source src={href} />
                          Your browser does not support the video tag.
                        </video>
                      </div>
                    );
                  }
                  
                  // Check for audio files
                  const audioExtensions = ['.mp3', '.wav', '.ogg', '.m4a'];
                  if (audioExtensions.some(ext => lowerHref.endsWith(ext))) {
                    return (
                      <div className="my-4 max-w-2xl">
                        <audio controls className="w-full">
                          <source src={href} />
                          Your browser does not support the audio tag.
                        </audio>
                      </div>
                    );
                  }
                  
                  // Check if this is a mailto link (email) - use green styling
                  if (href.startsWith('mailto:')) {
                    return (
                      <a
                        href={href}
                        className="email-highlight"
                      >
                        {children}
                      </a>
                    );
                  }
                  
                  // Regular links - use blue styling
                  return (
                    <MdLink href={href} className="link-highlight">
                      {children}
                    </MdLink>
                  );
                },
                h1: ({ children }) => <h1 className="font-bold mb-2 mt-3" style={{ fontSize: '15px' }}>{children}</h1>,
                h2: ({ children }) => <h2 className="font-bold mb-2 mt-3" style={{ fontSize: '13px' }}>{children}</h2>,
                h3: ({ children }) => <h3 className="font-bold mb-1 mt-2" style={{ fontSize: '13px' }}>{children}</h3>,
                h4: ({ children }) => <h4 className="font-semibold mb-1 mt-2" style={{ fontSize: '13px' }}>{children}</h4>,
                p: ({ children }) => <p className="mb-2 last:mb-0">{children}</p>,
                strong: ({ children }) => <strong className="font-semibold">{children}</strong>,
                code: ({ children, className }) => {
                  // Code blocks have a language class or are wrapped in <pre>
                  const isBlock = className?.includes('language-');
                  
                  // Always trim string content to remove markdown formatting whitespace
                  let content = children;
                  if (typeof children === 'string') {
                    content = children.replace(/^\n+|\n+$/g, ''); // Remove leading/trailing newlines only
                  } else if (Array.isArray(children)) {
                    content = children.map(child =>
                      typeof child === 'string' ? child.replace(/^\n+|\n+$/g, '') : child
                    );
                  }
                  
                  if (isBlock) {
                    return (
                      <code
                        className={`${className} font-mono text-gray-900`}
                        style={{ fontSize: '12px', lineHeight: '1.6' }}
                      >
                        {content}
                      </code>
                    );
                  }
                  
                  // Inline code - with background, padding, and rounded corners for visibility
                  return (
                    <code
                      className="bg-gray-100 px-1.5 py-0.5 rounded font-mono text-gray-800"
                      style={{ fontSize: '12px' }}
                    >
                      {content}
                    </code>
                  );
                },
                pre: ({ children }) => (
                  <pre
                    className="bg-gray-100 border border-gray-300 rounded-md overflow-x-auto mb-3 p-3 font-mono [&>code]:block [&>code]:whitespace-pre"
                    style={{
                      fontSize: '12px',
                      lineHeight: '1.6',
                      backgroundColor: '#f3f4f6'
                    }}
                  >
                    {children}
                  </pre>
                ),
                ul: ({ children }) => <ul className="mb-2 space-y-0.5 ml-5 pl-0">{children}</ul>,
                ol: ({ children }) => <ol className="list-decimal mb-2 space-y-0.5 ml-5 pl-0">{children}</ol>,
                li: ({ children }) => <li className="mb-0.5 ml-0">{children}</li>,
                table: ({ children }) => (
                  <div className="overflow-x-auto my-3">
                    <table className="min-w-full border-collapse border border-apple-gray-300" style={{ fontSize: '13px' }}>
                      {children}
                    </table>
                  </div>
                ),
                thead: ({ children }) => <thead className="bg-apple-gray-100">{children}</thead>,
                tbody: ({ children }) => <tbody>{children}</tbody>,
                tr: ({ children }) => <tr className="border-b border-apple-gray-200">{children}</tr>,
                th: ({ children }) => (
                  <th className="border border-apple-gray-300 px-3 py-2 text-left font-semibold text-apple-gray-700">
                    {children}
                  </th>
                ),
                td: ({ children }) => (
                  <td className="border border-apple-gray-300 px-3 py-2 text-apple-gray-600">
                    {children}
                  </td>
                ),
                img: ({ src, alt }) => {
                  // Images scale to fit note width, clickable to view full size
                  // Retina images (2x) will appear at half their pixel size
                  return (
                    <img
                      src={src}
                      alt={alt || 'Image'}
                      className="rounded-lg my-4 cursor-pointer hover:opacity-90 transition-opacity shadow-sm hover:shadow-md"
                      style={{
                        maxWidth: '55% !important',  // Reduced by 45% from 100%, force override
                        width: '55%',
                        height: 'auto',
                      }}
                      title="Click to view full size"
                      onClick={() => src && setLightboxImage({ src, alt: alt || 'Image' })}
                    />
                  );
                },
                }}
              >
                {processedContent}
              </MarkdownView>
            </div>
          );
        })()}

        </div>
        </ContentWrapper>
    </>
    );
  }
  
  export default NoteViewer;
