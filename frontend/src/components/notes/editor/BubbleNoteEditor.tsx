/**
 * BubbleNoteEditor
 * ================
 *
 * The note editor of the Bubble layout, built after the clickable mockup (backlog/mocks/bublex-2026/c-bubble.html,
 * `#editor`): one full-window sheet with a single top bar (formatting pills on the left, Record / AI rewrite /
 * Template / Cancel / Save on the right), a plain wide writing area and a 320px rail with the note fields.
 *
 * It only draws; all state and behaviour come from `useNoteEditorLogic` (NoteEditorLogic.ts) and the attachment
 * state of NoteEditor.tsx. Styles: styles/bubble/editor.css.
 */
import { useEffect, useRef, useState, type RefObject, type MutableRefObject } from 'react';
import {
  AlertCircle, Calendar, Check, ChevronDown, Contact, Download, FileText, Link2, Paperclip, Plus, RefreshCw,
  Sparkles, Trash2, WandSparkles, LayoutTemplate, X as XIcon, Users,
} from 'lucide-react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { getAccount, getDownloadUrl, markNoteSensitive, unmarkNoteSensitive, type NoteImage } from '../../../services/api';
import { getLinkIconInfo } from '../../../utils/ui';
import { diffLines, summarizeDiff } from '../../../utils/editor/textDiff';
import { countOpenSuggestions, customerKey, entityMatchLabel, personKey, tagKey, tagSourceLabel } from '../../../utils/editor/metadataSuggestions';
import { describeDraftTime, parseServerTime } from '../../../utils/editor/noteDraft';
import LexicalEditor, { LexicalFormatBar } from '../../ai/LexicalEditor';
import SmartTextarea from '../../common/SmartTextarea';
import PromptSelector from '../../common/PromptSelector';
import VoiceRecorder from '../VoiceRecorder';
import NoteTemplateSelector from '../NoteTemplateSelector';
import { AttachmentAiBadges, TranscriptToggle } from '../AttachmentAiInfo';
import RewriteDiffView from './RewriteDiffView';
import { PRODUCT_TAGS } from './NoteEditorTypes';
import { useTagOptions } from '../../../hooks/useTagOptions';
import { canonicalTag, groupTagOptions, type TagOption } from '../../../utils/editor/tagOptions';
import AiModelPill from '../../common/AiModelPill';
import AiBubbles from '../../common/AiBubbles';
import AiStopButton from '../../common/AiStopButton';
import type { NoteEditorProps } from './NoteEditorTypes';
import type { useNoteEditorLogic } from './NoteEditorLogic';
import type { MeetingType } from '../../../types';
import BxSelect from '../../common/BxSelect';
import { clampTitle } from '../../../utils/editor/noteTitle';
import NoteTitleCounter from '../../common/NoteTitleCounter';
import { floatingLayerOpen, isOutside } from '../../../utils/floatingLayer';

type Logic = ReturnType<typeof useNoteEditorLogic>;

export interface BubbleAttachState {
  noteId: number | null;
  items: NoteImage[];
  busy: boolean;
  inputRef: MutableRefObject<HTMLInputElement | null>;
  accept: string;
  onPicked: (e: React.ChangeEvent<HTMLInputElement>) => void;
  onDelete: (id: string, name: string) => void;
  onPreview: (file: NoteImage) => void;
  onTranscript: (id: string, value: boolean) => void;
  onVectorize: (id: string, value: boolean) => void;
}

interface Props {
  logic: Logic;
  props: NoteEditorProps;
  editorKey: string;
  attach: BubbleAttachState;
  onDraw: () => void;
  onVoiceDone: () => void;
  onVoiceText: (text: string) => void;
}

const MEETING_PILLS: ReadonlyArray<{ value: MeetingType; label: string; full: string }> = [
  { value: 'customer', label: 'Customer', full: 'Customer' },
  { value: 'onsite', label: 'On-site', full: 'On-site Customer' },
  { value: 'internal', label: 'Internal', full: 'Internal' },
  { value: 'email', label: 'E-Mail', full: 'E-Mail' },
  { value: 'partner', label: 'Partner', full: 'Partner' },
  { value: 'generic', label: 'Generic', full: 'Generic' },
];

const AVATAR_TONES = ['sky', 'peach', 'mint', 'lilac', 'butter'] as const;
const initials = (name: string) => name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]?.toUpperCase()).join('') || '?';
const toneFor = (id: number) => AVATAR_TONES[Math.abs(id) % AVATAR_TONES.length];
const clock = (d: Date) => d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false });

/** Close a popover on an outside click or Escape (Escape is consumed so it does not close the whole editor). */
export function useDismiss(ref: RefObject<HTMLElement | null>, open: boolean, close: () => void) {
  useEffect(() => {
    if (!open) return;
    const down = (e: MouseEvent) => { if (isOutside(ref.current, e.target)) close(); };
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape' && !floatingLayerOpen()) { e.preventDefault(); e.stopPropagation(); close(); } };
    document.addEventListener('mousedown', down);
    document.addEventListener('keydown', key, true);
    return () => { document.removeEventListener('mousedown', down); document.removeEventListener('keydown', key, true); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
}

export function Avatar({ name, id }: { name: string; id: number }) {
  return <span className={`bxe-av tone-${toneFor(id)}`} aria-hidden="true">{initials(name)}</span>;
}

interface PickItem { id: number; name: string; sub?: string }

/** Chips plus an "Add…" field that opens a searchable picker (persons and customer contacts). */
function EntityPicker({ items, selected, onToggle, onNew, icon, tag, newLabel }: {
  items: PickItem[]; selected: number[]; onToggle: (id: number) => void; onNew: () => void; icon: 'person' | 'contact'; tag: string; newLabel: string;
}) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const ref = useRef<HTMLDivElement | null>(null);
  useDismiss(ref, open, () => setOpen(false));
  const chosen = items.filter((i) => selected.includes(i.id));
  const matches = items.filter((i) => !q.trim() || `${i.name} ${i.sub ?? ''}`.toLowerCase().includes(q.trim().toLowerCase()));
  return (
    <div className="bxe-epick" ref={ref}>
      <div className="bxe-field bxe-field-chips" onClick={() => setOpen(true)}>
        {chosen.map((i) => (
          <span key={i.id} className={`bxe-tag ${icon === 'contact' ? 'is-cust' : 'is-person'}`}>
            {icon === 'person' && <Avatar name={i.name} id={i.id} />}
            {i.name}
            <button type="button" aria-label={`Remove ${i.name}`} onClick={(e) => { e.stopPropagation(); onToggle(i.id); }}><XIcon /></button>
          </span>
        ))}
        <input
          value={q}
          onChange={(e) => { setQ(e.target.value); setOpen(true); }}
          onFocus={() => setOpen(true)}
          placeholder="Add…"
          aria-label={`Add ${tag}`}
        />
      </div>
      {open && (
        <div className="bxe-menu" role="listbox" aria-label={tag}>
          <button type="button" className="bxe-menu-new" onClick={() => { setOpen(false); onNew(); }}>
            <Plus /> {newLabel}
          </button>
          {matches.length === 0 && <div className="bxe-menu-empty">Nothing found</div>}
          {matches.map((i) => {
            const on = selected.includes(i.id);
            return (
              <button key={i.id} type="button" role="option" aria-selected={on} className={`bxe-menu-row ${on ? 'is-on' : ''}`} onClick={() => onToggle(i.id)}>
                {icon === 'person' ? <Avatar name={i.name} id={i.id} /> : <Contact className="bxe-menu-ic" />}
                <span className="bxe-menu-tx"><b>{i.name}</b>{i.sub && <small>{i.sub}</small>}</span>
                {on && <Check className="bxe-menu-ck" />}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

export default function BubbleNoteEditor({ logic, props, editorKey, attach, onDraw, onVoiceDone, onVoiceText }: Props) {
  const { note } = props;
  const [accountName, setAccountName] = useState('');
  const [showTemplates, setShowTemplates] = useState(false);
  const [rewriteMenu, setRewriteMenu] = useState(false);
  const [dateKey, setDateKey] = useState(0);
  const [tagOpen, setTagOpen] = useState(false);
  const [tagMore, setTagMore] = useState(false);
  const { options: tagOptions } = useTagOptions(PRODUCT_TAGS);
  const [linkDraft, setLinkDraft] = useState('');
  const [allLinks, setAllLinks] = useState(false);
  const [pendingLink, setPendingLink] = useState<string | null>(null);
  const [sensitive, setSensitive] = useState(!!note?.is_sensitive);
  const [sensitiveBusy, setSensitiveBusy] = useState(false);
  const rewriteRef = useRef<HTMLDivElement | null>(null);
  const tagRef = useRef<HTMLDivElement | null>(null);
  const dateRef = useRef<HTMLInputElement | null>(null);
  useDismiss(rewriteRef, rewriteMenu, () => setRewriteMenu(false));
  useDismiss(tagRef, tagOpen, () => { setTagOpen(false); setTagMore(false); });

  useEffect(() => {
    let live = true;
    getAccount(props.accountId).then((a) => { if (live) setAccountName(a.name); }).catch(() => {});
    return () => { live = false; };
  }, [props.accountId]);

  // Add a link typed into the single Links field: title = host name; the logic adds it (and checks duplicates).
  useEffect(() => {
    if (pendingLink && logic.opportunityLink === pendingLink && logic.opportunityTitle.trim()) {
      setPendingLink(null);
      void logic.addOpportunity();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingLink, logic.opportunityLink, logic.opportunityTitle]);

  const submitLink = () => {
    const raw = linkDraft.trim();
    if (!raw) return;
    const url = /^[a-z][a-z0-9+.-]*:/i.test(raw) ? raw : `https://${raw}`;
    let title = url;
    try { title = new URL(url).hostname.replace(/^www\./, ''); } catch { /* keep the url */ }
    logic.setOpportunityTitle(title);
    logic.setOpportunityLink(url);
    setPendingLink(url);
    setLinkDraft('');
  };

  const noteId = note?.id ?? logic.autoSavedNoteId;
  const rich = !logic.showRawText && !logic.showPreview && !(logic.showRewritePreview && logic.rewrittenContent);
  const mode: 'edit' | 'preview' | 'raw' = logic.showRawText ? 'raw' : logic.showPreview ? 'preview' : 'edit';
  const setMode = (m: 'edit' | 'preview' | 'raw') => { logic.setShowRawText(m === 'raw'); logic.setShowPreview(m === 'preview'); };

  const savedAt = logic.lastAutoSavedAt ?? (note?.updated_at ? (() => { const t = parseServerTime(note.updated_at); return t === null ? null : new Date(t); })() : null);
  const statusText = logic.saveStatus === 'success' ? 'saved' : logic.saveStatus === 'error' ? 'save failed' : savedAt ? `saved ${clock(savedAt)}` : 'not saved yet';

  const dateLabel = logic.dueDate
    ? new Date(`${logic.dueDate}T00:00:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })
    : 'Pick a date';

  const toggleSensitive = async () => {
    if (!note?.id || sensitiveBusy) return;
    setSensitiveBusy(true);
    try {
      if (sensitive) await unmarkNoteSensitive(note.id); else await markNoteSensitive(note.id);
      setSensitive(!sensitive);
    } catch (e) {
      console.error('Sensitive toggle failed', e);
      logic.setErrorMessage('Could not change the sensitive flag. Please try again.');
    } finally {
      setSensitiveBusy(false);
    }
  };

  const applyTemplate = (r: { content: string; title: string; meeting_type: string; tags: string[] }) => {
    if (r.content) logic.setContent(logic.content.trim() ? `${logic.content.replace(/\s+$/, '')}\n\n${r.content}` : r.content);
    if (r.title && !logic.title.trim()) logic.setTitle(r.title);
    const mt = MEETING_PILLS.find((m) => m.value === r.meeting_type)?.value ?? (r.meeting_type === 'online' ? 'customer' : null);
    if (mt) logic.setMeetingType(mt);
    r.tags?.forEach((t) => { if (!logic.selectedTags.includes(t)) logic.toggleTag(t); });
  };

  const tagQuery = logic.tagInput.trim();
  const tagGroups = groupTagOptions(tagOptions, logic.selectedTags, tagQuery);
  const tagIsNew = !!tagQuery && !tagOptions.some((o) => o.tag.toLowerCase() === tagQuery.toLowerCase())
    && !logic.selectedTags.some((t) => t.toLowerCase() === tagQuery.toLowerCase());
  const pickTag = (tag: string) => {
    if (!logic.selectedTags.some((t) => t.toLowerCase() === tag.toLowerCase())) logic.toggleTag(tag);
    logic.setTagInput('');
  };
  const tagRow = (o: TagOption) => (
    <button key={o.tag} type="button" role="option" aria-selected={false} className="bxe-menu-row" onClick={() => pickTag(o.tag)}>
      <span className="bxe-menu-tx"><b>{o.tag}</b></span>
      {o.count > 0 && <span className="bxe-tag-count" title={`Used on ${o.count} ${o.count === 1 ? 'note' : 'notes'}`}>{o.count}</span>}
    </button>
  );

  const files = attach.items.filter((a) => a.kind === 'file');
  const busy = logic.loading;
  const canSave = !busy && !!logic.title.trim();

  return (
    <div role="presentation" className="bxe-ed-scrim" onClick={logic.handleCloseRequest} data-testid="bubble-note-editor">
      <div className="bxe-ed" role="dialog" aria-label={note?.id ? 'Edit note' : 'New note'} onClick={(e) => e.stopPropagation()}>
        {/* ---------- top bar ---------- */}
        <div className="bxe-ed-bar">
          <LexicalFormatBar disabled={!rich} onDraw={onDraw} />
          <div className="bxe-seg" role="group" aria-label="Editor view">
            {(['edit', 'preview', 'raw'] as const).map((m) => (
              <button
                key={m}
                type="button"
                aria-pressed={mode === m}
                className={mode === m ? 'is-on' : ''}
                onClick={() => setMode(m)}
                title={m === 'edit' ? 'Write in the editor' : m === 'preview' ? 'Preview the rendered markdown' : 'Show the raw markdown (**, ```, etc.)'}
              >
                {m === 'edit' ? 'Edit' : m === 'preview' ? 'Preview' : 'Raw'}
              </button>
            ))}
          </div>
          <span className="bxe-grow" />
          <VoiceRecorder
            variant="bubble"
            noteId={noteId ?? null}
            accountId={props.accountId}
            autoStart={!!props.startRecording && !props.note}
            onTranscribed={onVoiceDone}
            onInsertText={onVoiceText}
          />
          <div className="bxe-rec" ref={rewriteRef}>
            <button data-ai-control
              type="button"
              className="bxe-btn"
              onClick={logic.handleRewrite}
              disabled={logic.isRewriting || !logic.content.trim()}
              title="AI Rewrite - Improve formatting and clarity while preserving all information"
            >
              {logic.isRewriting ? <AiBubbles variant="dots" /> : <WandSparkles />} <span>{logic.isRewriting ? 'Rewriting' : 'AI rewrite'}</span>
            </button>
            {logic.isRewriting && <AiStopButton compact onStop={logic.stopRewrite} label="Stop the rewrite" />}
            <button type="button" className="bxe-btn bxe-caret" aria-label="AI rewrite options" aria-expanded={rewriteMenu} onClick={() => setRewriteMenu((v) => !v)}>
              <ChevronDown />
            </button>
            {rewriteMenu && (
              <div className="bxe-pop" role="dialog" aria-label="AI rewrite options">
                <div className="bxe-pop-row"><span>Model</span><AiModelPill feature="rewrite" /></div>
                <label className="bxe-pop-row">
                  <span>Output language</span>
                  <BxSelect value={logic.targetLanguage} onChange={(e) => logic.setTargetLanguage(e.target.value as 'auto' | 'de' | 'en')} title="Select output language for rewrite">
                    <option value="auto">Auto (same as input)</option>
                    <option value="de">German</option>
                    <option value="en">English</option>
                  </BxSelect>
                </label>
                <div className="bxe-pop-row"><span>Prompt</span><PromptSelector application="rewrite" variant="label" /></div>
                {logic.rewriteModelUsed && <p className="bxe-pop-note">Last rewrite used {logic.rewriteModelUsed}.</p>}
              </div>
            )}
          </div>
          <button type="button" className="bxe-btn" onClick={() => setShowTemplates(true)} title="Start from a note template">
            <LayoutTemplate /> <span>Template</span>
          </button>
          <div className="bxe-saves">
            <button type="button" className="bxe-btn is-line" onClick={logic.handleCloseRequest} disabled={busy}>Cancel</button>
            <button type="button" className="bxe-btn is-line is-acc" onClick={logic.handleSaveWithoutClose} disabled={!canSave} aria-busy={busy} title="Save and keep editing">
              {busy && <RefreshCw className="animate-spin" />} {busy ? 'Saving…' : 'Save'}
            </button>
            <button type="button" className="bxe-btn is-pri" onClick={logic.handleSave} disabled={!canSave} aria-busy={busy}>
              Save &amp; Close
            </button>
          </div>
        </div>

        <div className="bxe-ed-body">
          {/* ---------- writing area ---------- */}
          <div className="bxe-ed-w">
            {logic.draftBanner && (
              <div role="alert" data-testid="draft-banner" className="bxe-banner">
                <b>{logic.draftBanner.kind === 'conflict' ? 'An unsaved draft from before a newer save was found' : 'Unsaved changes were found for this note'}</b>
                <span>
                  Draft kept in this browser, {describeDraftTime(logic.draftBanner.savedAt)}.
                  {logic.draftBanner.kind === 'conflict' && ' Restoring the draft and saving would replace the newer saved version.'}
                </span>
                <span className="bxe-banner-act">
                  <button type="button" className="bxe-btn is-pri" onClick={logic.restoreDraft}>Restore draft</button>
                  <button type="button" className="bxe-btn is-line" onClick={logic.discardDraft}>{logic.draftBanner.kind === 'conflict' ? 'Keep the saved version' : 'Discard draft'}</button>
                </span>
              </div>
            )}

            <div className="bxe-status" aria-live="polite">
              <span>{accountName || 'Account'} · {note?.id ? 'edited' : 'new note'} · {logic.saveStatus === 'error' && <AlertCircle className="bxe-inl" />}{statusText}</span>
              <button
                type="button"
                role="switch"
                aria-checked={logic.autoSaveEnabled}
                className={`bxe-auto ${logic.autoSaveEnabled ? 'is-on' : ''}`}
                onClick={() => logic.setAutoSaveEnabled(!logic.autoSaveEnabled)}
                title={logic.autoSaveEnabled ? 'Auto-save is on (click to turn off)' : 'Auto-save is off (click to turn on)'}
              >
                <i className="bxe-tgl" /> Auto-save
              </button>
              {note?.id && (
                <button
                  type="button"
                  className="bxe-mini"
                  data-vector-control
                  onClick={logic.handleRegenerateEmbedding}
                  disabled={logic.isEmbedding}
                  title={logic.isEmbedding ? 'Regenerating embedding…' : 'Regenerate embedding'}
                  aria-label="Regenerate embedding"
                >
                  <RefreshCw className={logic.isEmbedding ? 'animate-spin' : ''} />
                </button>
              )}
            </div>

            <div className="bxe-title-row">
              <label htmlFor="note-title" className="sr-only">Title (required)</label>
              <input
                id="note-title"
                type="text"
                value={logic.title}
                onChange={(e) => logic.setTitle(clampTitle(e.target.value))}
                onBlur={logic.validateTitle}
                aria-required="true"
                aria-invalid={logic.titleError ? true : undefined}
                aria-describedby={logic.titleError ? 'note-title-error' : undefined}
                className="bxe-title"
                placeholder="Note title"
                required
              />
              <PromptSelector application="title" variant="icon" className="bxe-title-prompt" />
              <button data-ai-control
                type="button"
                className="bxe-btn"
                onClick={logic.handleGenerateTitle}
                disabled={!logic.content.trim() || logic.isGeneratingTitle}
                title="Generate title from content using AI"
              >
                {logic.isGeneratingTitle ? <AiBubbles variant="dots" /> : <Sparkles />} <span>{logic.isGeneratingTitle ? 'Generating' : 'Title'}</span>
              </button>
              {logic.isGeneratingTitle && <AiStopButton compact onStop={logic.stopGenerateTitle} label="Stop the title" />}
              <NoteTitleCounter length={logic.title.length} />
              <AiModelPill feature="title" />
            </div>
            {logic.titleError && (
              <p id="note-title-error" role="alert" className="bxe-err"><AlertCircle /> {logic.titleError}</p>
            )}

            {logic.rewriteUndo && !logic.showRewritePreview && (
              <div className="bxe-banner is-acc" role="status">
                <b>AI rewrite applied. Not saved yet.</b>
                <span className="bxe-banner-act">
                  <button type="button" className="bxe-btn is-pri" onClick={logic.handleUndoRewrite} title="Put the text back as it was before the rewrite">Undo rewrite</button>
                  <button type="button" className="bxe-btn is-line" onClick={logic.dismissRewriteUndo}>Keep</button>
                </span>
              </div>
            )}

            {logic.showRewritePreview && logic.rewrittenContent ? (
              <div className="bxe-rewrite">
                <div className="bxe-banner is-acc">
                  <b><Sparkles className="bxe-inl" /> AI rewritten version</b>
                  <span aria-label="Summary of changes">
                    {(() => {
                      const s = summarizeDiff(diffLines(logic.content, logic.editableRewrittenContent));
                      return s.changed ? `+${s.added} / -${s.removed} lines` : 'no changes';
                    })()}
                  </span>
                  <span className="bxe-banner-act">
                    <span className="bxe-seg" role="group" aria-label="Compare view">
                      {(['changes', 'side'] as const).map((m) => (
                        <button key={m} type="button" aria-pressed={logic.rewriteViewMode === m} className={logic.rewriteViewMode === m ? 'is-on' : ''} onClick={() => logic.setRewriteViewMode(m)}>
                          {m === 'changes' ? 'Changes' : 'Side by side'}
                        </button>
                      ))}
                    </span>
                    <button type="button" className="bxe-btn is-pri" onClick={logic.handleApplyRewrite}><Check /> Apply</button>
                    <button type="button" className="bxe-btn is-line" onClick={logic.handleCancelRewrite}>Cancel</button>
                  </span>
                </div>
                {logic.rewriteViewMode === 'changes' ? (
                  <RewriteDiffView before={logic.content} after={logic.editableRewrittenContent} />
                ) : (
                  <div className="bxe-side">
                    <div>
                      <div className="bxe-cap">Original</div>
                      <div className="bxe-pane note-content">{logic.content || '*No content yet*'}</div>
                    </div>
                    <div>
                      <div className="bxe-cap">
                        AI rewritten
                        <button type="button" className="bxe-mini-txt" onClick={() => logic.setShowRewriteRenderedPreview(!logic.showRewriteRenderedPreview)}>
                          {logic.showRewriteRenderedPreview ? 'Edit' : 'Preview'}
                        </button>
                      </div>
                      {logic.showRewriteRenderedPreview ? (
                        <div className="bxe-pane note-content"><ReactMarkdown remarkPlugins={[remarkGfm]}>{logic.editableRewrittenContent}</ReactMarkdown></div>
                      ) : (
                        <SmartTextarea
                          autoGrow={false}
                          value={logic.editableRewrittenContent}
                          onChange={(e) => logic.setEditableRewrittenContent(e.target.value)}
                          className="bxe-pane bxe-raw"
                          placeholder="AI rewritten content (you can edit this before applying)..."
                        />
                      )}
                    </div>
                  </div>
                )}
              </div>
            ) : logic.showRawText ? (
              <SmartTextarea
                value={logic.content}
                onChange={(e) => logic.setContent(e.target.value)}
                onSave={() => { if (!busy && logic.title.trim()) void logic.handleSaveWithoutClose(); }}
                className="bxe-raw"
                placeholder="*No content yet*"
                spellCheck={false}
              />
            ) : logic.showPreview ? (
              <div className="note-content bxe-preview">
                <ReactMarkdown remarkPlugins={[remarkGfm]}>{logic.content || '*No content yet*'}</ReactMarkdown>
              </div>
            ) : (
              <LexicalEditor
                key={editorKey}
                value={logic.content}
                onChange={logic.setContent}
                placeholder="Type / for blocks, paste an image, or drop an .eml file…"
                className="bxe-lex"
                noteId={noteId}
                onImageUpload={logic.handleImageUpload}
                hideToolbar
                onSave={() => { if (!busy && logic.title.trim()) void logic.handleSaveWithoutClose(); }}
              />
            )}

            {/* attachments */}
            <div className="bxe-attach">
              <div className="bxe-attach-hd">
                <span className="bxe-lbl"><Paperclip /> Attachments</span>
                {attach.noteId ? (
                  <>
                    <input ref={attach.inputRef} type="file" accept={attach.accept} className="hidden" onChange={attach.onPicked} />
                    <button type="button" className="bxe-btn" onClick={() => attach.inputRef.current?.click()} disabled={attach.busy}>
                      {attach.busy ? <RefreshCw className="animate-spin" /> : <Paperclip />} <span>{attach.busy ? 'Uploading…' : 'Attach file'}</span>
                    </button>
                  </>
                ) : (
                  <span className="bxe-hint">Save the note first to attach files.</span>
                )}
              </div>
              {attach.noteId && files.length === 0 && (
                <p className="bxe-hint">PDF, Word, PowerPoint, Excel, text/CSV and Teams transcripts (.vtt). Tick “Vectorize” to include a file’s text in AI search and summaries.</p>
              )}
              {files.map((a) => (
                <div key={a.id} className="bxe-file">
                  <FileText className="bxe-file-ic" />
                  <button type="button" className="bxe-file-nm" onClick={() => attach.onPreview(a)} title={`Preview ${a.original_filename || a.filename}`}>
                    {a.original_filename || a.filename}
                  </button>
                  <a href={getDownloadUrl(a.id)} className="bxe-mini-txt"><Download /> Download</a>
                  <AttachmentAiBadges file={a} className="flex-shrink-0" />
                  <TranscriptToggle file={a} onChange={(v) => attach.onTranscript(a.id, v)} className="flex-shrink-0" />
                  <label className="bxe-mini-txt" title="Add file text to AI search/embeddings">
                    <input type="checkbox" checked={!!a.vectorize} onChange={(e) => attach.onVectorize(a.id, e.target.checked)} /> Vectorize
                  </label>
                  <button type="button" className="bxe-mini" onClick={() => attach.onDelete(a.id, a.original_filename || a.filename)} title="Delete attachment" aria-label="Delete attachment">
                    <Trash2 />
                  </button>
                </div>
              ))}
            </div>
          </div>

          {/* ---------- right rail ---------- */}
          <aside className="bxe-rail">
            <div className="bxe-fld">
              <span className="bxe-lbl">Date</span>
              <div className="bxe-field bxe-date" onClick={() => dateRef.current?.showPicker?.()}>
                <Calendar />
                <span>{dateLabel}</span>
                <input key={dateKey} ref={dateRef} type="date" value={logic.dueDate} onChange={(e) => { logic.setDueDate(e.target.value); setDateKey((k) => k + 1); }} aria-label="Date" />
              </div>
            </div>

            <div className="bxe-fld">
              <span className="bxe-lbl">Meeting type</span>
              <div className="bxe-chips" role="radiogroup" aria-label="Meeting type">
                {MEETING_PILLS.map((m) => (
                  <button key={m.value} type="button" role="radio" aria-checked={logic.meetingType === m.value} aria-label={m.full} className={`bxe-chip ${logic.meetingType === m.value ? 'is-on' : ''}`} onClick={() => logic.setMeetingType(m.value)}>
                    {m.label}
                  </button>
                ))}
              </div>
              {logic.meetingType === 'onsite' && (
                <div className="bxe-loc">
                  <input className="bxe-field" type="text" value={logic.locationCity} onChange={(e) => logic.setLocationCity(e.target.value)} placeholder="City" aria-label="City" />
                  <input className="bxe-field" type="text" value={logic.locationAddress} onChange={(e) => logic.setLocationAddress(e.target.value)} placeholder="Address" aria-label="Address" />
                </div>
              )}
            </div>

            <div className="bxe-fld">
              <span className="bxe-lbl">Persons</span>
              <EntityPicker
                items={logic.filteredPersons.map((p) => ({ id: p.id, name: p.name, sub: p.role_type || p.role?.name }))}
                selected={logic.selectedPersons}
                onToggle={logic.togglePerson}
                onNew={() => logic.setShowNewPerson(true)}
                icon="person"
                tag="person"
                newLabel="New person"
              />
            </div>

            <div className="bxe-fld">
              <span className="bxe-lbl">Customer contacts</span>
              <EntityPicker
                items={logic.filteredCustomers.map((c) => ({ id: c.id, name: c.name, sub: c.title }))}
                selected={logic.selectedCustomers}
                onToggle={logic.toggleCustomer}
                onNew={() => logic.setShowNewCustomer(true)}
                icon="contact"
                tag="customer contact"
                newLabel="New contact"
              />
            </div>

            <div className="bxe-fld">
              <span className="bxe-lbl">Tags</span>
              <div className="bxe-epick" ref={tagRef}>
                <div className="bxe-field bxe-field-chips" onClick={() => setTagOpen(true)}>
                  {logic.selectedTags.map((t) => (
                    <span key={t} className="bxe-tag">
                      {t}
                      <button type="button" aria-label={`Remove ${t}`} title="Remove tag" onClick={(e) => { e.stopPropagation(); logic.toggleTag(t); }}><XIcon /></button>
                    </span>
                  ))}
                  <input
                    value={logic.tagInput}
                    onChange={(e) => { logic.setTagInput(e.target.value); setTagOpen(true); }}
                    onFocus={() => setTagOpen(true)}
                    onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); if (tagQuery) pickTag(canonicalTag(tagQuery, tagOptions)); } }}
                    placeholder="Add…"
                    aria-label="Add tag"
                  />
                </div>
                {tagOpen && (tagGroups.top.length > 0 || tagIsNew) && (
                  <div className="bxe-menu bxe-tag-menu" role="listbox" aria-label="Tags" data-testid="tag-menu">
                    {tagIsNew && (
                      <button type="button" className="bxe-menu-new" onClick={() => pickTag(tagQuery)}><Plus /> Add “{tagQuery}” as a new tag</button>
                    )}
                    {!tagQuery && tagGroups.top.length > 0 && <div className="bxe-menu-head">Most used</div>}
                    {tagGroups.top.map(tagRow)}
                    {tagGroups.more.length > 0 && (tagMore ? (
                      <>
                        <div className="bxe-menu-head">All other tags</div>
                        {tagGroups.more.map(tagRow)}
                      </>
                    ) : (
                      <button type="button" className="bxe-menu-more" onClick={() => setTagMore(true)} aria-expanded={false}>
                        <ChevronDown /> More tags ({tagGroups.more.length})
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </div>

            <div className="bxe-fld">
              <span className="bxe-lbl">Links</span>
              <div className="bxe-field bxe-link">
                <Link2 />
                <input
                  type="text"
                  value={linkDraft}
                  onChange={(e) => setLinkDraft(e.target.value)}
                  onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); submitLink(); } }}
                  placeholder="Salesforce, Box, Mural…"
                  aria-label="Add link"
                />
                {linkDraft.trim() && <button type="button" className="bxe-mini-txt" onClick={submitLink}>Add</button>}
              </div>
              {(logic.noteOpportunities.length > 0 || logic.availableOpportunities.length > 0) && (
                <div className="bxe-chips bxe-links">
                  {logic.noteOpportunities.map((o, i) => (
                    <span key={`${o.link}-${i}`} className="bxe-tag is-link">
                      <a href={o.link} target="_blank" rel="noopener noreferrer" title={o.link}>{getLinkIconInfo(o.link).icon}{o.title}</a>
                      <button type="button" aria-label={`Unassign ${o.title}`} title="Unassign from this note (link remains in account)" onClick={() => logic.removeOpportunity(i)}><XIcon /></button>
                    </span>
                  ))}
                  {(allLinks ? logic.availableOpportunities : logic.availableOpportunities.slice(0, 4)).map((o) => (
                    <button key={o.id ?? o.link} type="button" className="bxe-tag is-ghost" title={`Assign ${o.link}`} onClick={() => logic.assignExistingOpportunity(o)}>
                      <Plus /> {o.title}
                    </button>
                  ))}
                  {logic.availableOpportunities.length > 4 && (
                    <button type="button" className="bxe-mini-txt" onClick={() => setAllLinks((v) => !v)}>
                      {allLinks ? 'Show fewer account links' : `+${logic.availableOpportunities.length - 4} more account links`}
                    </button>
                  )}
                </div>
              )}
            </div>

            <div className="bxe-fld bxe-sugg">
              <div className="bxe-sugg-hd">
                <span className="bxe-lbl">Suggestions</span>
                <button
                  type="button"
                  className="bxe-mini-txt"
                  onClick={logic.handleSuggestMetadata}
                  disabled={logic.suggestionsBusy || !(logic.title.trim() || logic.content.trim())}
                  title="Look for products, tags, people and customer contacts mentioned in the text. Nothing changes until you accept a suggestion."
                >
                  <Sparkles /> {logic.suggestionsBusy ? 'Looking…' : 'Suggest tags and links'}
                </button>
              </div>
              {logic.suggestionsError && <p className="bxe-err">{logic.suggestionsError}</p>}
              {logic.suggestions && countOpenSuggestions(logic.openMetadataSuggestions) === 0 && <p className="bxe-hint">Nothing new found in the text.</p>}
              {logic.suggestions && countOpenSuggestions(logic.openMetadataSuggestions) > 0 && (
                <div className="bxe-chips">
                  {logic.openMetadataSuggestions.tags.map((s) => (
                    <span key={`st-${s.tag}`} className="bxe-sg" title={tagSourceLabel(s.source)}>
                      <button type="button" onClick={() => logic.acceptTagSuggestion(s.tag)}>{s.tag} +</button>
                      <button type="button" aria-label={`Dismiss ${s.tag}`} onClick={() => logic.dismissSuggestion(tagKey(s.tag))}><XIcon /></button>
                    </span>
                  ))}
                  {logic.openMetadataSuggestions.people.map((s) => (
                    <span key={`sp-${s.id}`} className="bxe-sg" title={`Person: ${entityMatchLabel(s.match)}`}>
                      <button type="button" onClick={() => logic.acceptPersonSuggestion(s.id)}><Users /> {s.name} +</button>
                      <button type="button" aria-label={`Dismiss ${s.name}`} onClick={() => logic.dismissSuggestion(personKey(s.id))}><XIcon /></button>
                    </span>
                  ))}
                  {logic.openMetadataSuggestions.customers.map((s) => (
                    <span key={`sc-${s.id}`} className="bxe-sg" title={`Customer contact: ${entityMatchLabel(s.match)}`}>
                      <button type="button" onClick={() => logic.acceptCustomerSuggestion(s.id)}><Contact /> {s.name} +</button>
                      <button type="button" aria-label={`Dismiss ${s.name}`} onClick={() => logic.dismissSuggestion(customerKey(s.id))}><XIcon /></button>
                    </span>
                  ))}
                </div>
              )}
            </div>

            <div className="bxe-opt">
              <span className="bxe-lbl is-strong">Sensitive note</span>
              <button
                type="button"
                role="switch"
                aria-checked={sensitive}
                aria-label="Sensitive note"
                className={`bxe-switch ${sensitive ? 'is-on' : ''}`}
                onClick={toggleSensitive}
                disabled={!note?.id || sensitiveBusy}
                title={note?.id ? 'Hide this note’s content from search results, reports and AI context' : 'Save the note first, then mark it sensitive'}
              >
                <i />
              </button>
            </div>
          </aside>
        </div>
      </div>

      {showTemplates && (
        // The picker sits inside the backdrop: keep its clicks from reaching the backdrop's "close the editor" handler
        <div role="presentation" onClick={(e) => e.stopPropagation()}>
          <NoteTemplateSelector accountName={accountName || undefined} onApply={applyTemplate} onClose={() => setShowTemplates(false)} />
        </div>
      )}
    </div>
  );
}
