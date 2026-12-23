/**
 * BubbleActionItemEditor
 * ======================
 *
 * The activity editor of the Bubble layout, built like the Bubble note editor (BubbleNoteEditor.tsx): one full-window
 * sheet with a single top bar (formatting pills on the left; Record, AI rewrite, Cancel, Save on the right), a plain
 * wide writing area (status line, big title, description without a box) and a 320px rail with the fields
 * (account, status, due, owners, customer contacts, linked notes, archive, delete).
 *
 * It only draws. All state and behaviour stay in ActionItemEditor.tsx and
 * arrive through the `s` prop. Styles: styles/bubble/editor.css (shared bxe-*) and styles/bubble/activity-editor.css (bxa-*).
 */
import { useEffect, useRef, useState } from 'react';
import {
  AlertCircle, Archive, ArchiveRestore, Calendar, CalendarPlus, Check, ChevronDown, Contact, Eye, FileText, Globe,
  RefreshCw, Search, Sparkles, Trash2, UserX, WandSparkles, X as XIcon,
} from 'lucide-react';
import MarkdownView from '../common/MarkdownView';
import type { Dispatch, ReactNode, SetStateAction } from 'react';
import type { ActionItem, ActionItemStatus, Account, Customer, Note, Person } from '../../types';
import { getAccountBrand } from '../../utils/account';
import { highlightDates, highlightEmails, highlightLinks, highlightProductNames, type ProductHighlight } from '../../utils/formatting';
import { parseServerTime } from '../../utils/editor/noteDraft';
import { activityIcsUrl } from '../../utils/calendar/calendarUrls';
import { getCalendarInfo } from '../../services/api';
import type { RewriteUndoEntry } from '../../utils/editor/rewriteUndo';
import LexicalEditor, { LexicalFormatBar } from '../ai/LexicalEditor';
import SmartTextarea from '../common/SmartTextarea';
import PromptSelector from '../common/PromptSelector';
import AiModelPill from '../common/AiModelPill';
import AiBubbles from '../common/AiBubbles';
import AiStopButton from '../common/AiStopButton';
import VoiceRecorder from '../notes/VoiceRecorder';
import { appendTranscript } from '../notes/voiceUtils';
import RewriteDiffView from '../notes/editor/RewriteDiffView';
import { Avatar, useDismiss } from '../notes/editor/BubbleNoteEditor';
import { getRoleLabel } from './PersonAvatar';
import { addMinutes, archivedLabel, dueSummary, dueTimesError, endOptions, quickDates, shiftEnd, startOptions } from './activityUtils';
import BxSelect from '../common/BxSelect';
import { useFocusTrap } from '../../hooks/useFocusTrap';

const STATUSES: ReadonlyArray<readonly [ActionItemStatus, string]> = [
  ['open', 'Open'], ['in_progress', 'In progress'], ['completed', 'Completed'], ['cancelled', 'Cancelled'],
];

export interface BubbleActivityState {
  item: ActionItem | null;
  accounts: Account[];
  allowNoAccount: boolean;
  defaultAccount: { id: number; name: string } | null;
  accountId: number;
  setAccountId: (id: number) => void;

  title: string;
  setTitle: (v: string) => void;
  description: string;
  setDescription: Dispatch<SetStateAction<string>>;
  isGeneratingTitle: boolean;
  onStopTitle: () => void;
  onGenerateTitle: () => void;

  isRewriting: boolean;
  onStopRewrite: () => void;
  onRewrite: () => void;
  targetLanguage: 'auto' | 'de' | 'en';
  setTargetLanguage: (v: 'auto' | 'de' | 'en') => void;
  rewriteModelUsed: string | null;
  showRewritePreview: boolean;
  editableRewrittenContent: string;
  setEditableRewrittenContent: (v: string) => void;
  showRewriteRenderedPreview: boolean;
  setShowRewriteRenderedPreview: (v: boolean) => void;
  showRewriteChanges: boolean;
  setShowRewriteChanges: (v: boolean) => void;
  rewriteUndo: RewriteUndoEntry | null;
  onUndoRewrite: () => void;
  onKeepRewrite: () => void;
  onApplyRewrite: () => void;
  onCancelRewrite: () => void;
  productHighlights: ProductHighlight[];

  status: ActionItemStatus;
  setStatus: (v: ActionItemStatus) => void;
  completedText: string | null;
  archived: boolean;
  archiveInfo: Pick<ActionItem, 'archived_by' | 'archived_at'>;
  archiving: boolean;
  onArchiveToggle: () => void;
  onDelete?: () => void;

  dueDate: string;
  setDueDate: (v: string) => void;
  allDay: boolean;
  setAllDay: (v: boolean) => void;
  dueTime: string;
  setDueTime: (v: string) => void;
  dueEndTime: string;
  setDueEndTime: (v: string) => void;
  inCalendar: boolean;
  setInCalendar: (v: boolean) => void;

  availablePersons: Person[];
  loadingPersons: boolean;
  selectedPersonIds: number[];
  setSelectedPersonIds: Dispatch<SetStateAction<number[]>>;
  togglePerson: (id: number) => void;
  availableCustomers: Customer[];
  loadingCustomers: boolean;
  selectedCustomerIds: number[];
  toggleCustomer: (id: number) => void;
  availableNotes: Note[];
  loadingNotes: boolean;
  selectedNoteIds: number[];
  toggleNote: (id: number) => void;
  onPreviewNote: (id: number) => void;

  loading: boolean;
  isDirty: boolean;
  errorMessage: string | null;
  onSave: (closeAfterSave: boolean) => void;
  requestClose: () => void;
}

interface PickItem { id: number; name: string; sub?: string; searchText?: string; }

/** Chips plus an "Add…" field with a searchable list. Used for owners, customer contacts and linked notes. */
function RailPicker({ items, selected, onToggle, kind, tag, extraRow, onPreview, emptyText }: {
  items: PickItem[];
  selected: number[];
  onToggle: (id: number) => void;
  kind: 'person' | 'contact' | 'note';
  tag: string;
  /** e.g. "Unassigned": a first row that clears the selection. */
  extraRow?: { label: string; onClick: () => void };
  /** Click on a chip (and the eye in the list) opens a preview. */
  onPreview?: (id: number) => void;
  emptyText?: string;
}) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const ref = useRef<HTMLDivElement | null>(null);
  useDismiss(ref, open, () => setOpen(false));
  const byId = new Map(items.map((i) => [i.id, i]));
  const chosen = selected.map((id) => byId.get(id) ?? (kind === 'note' ? { id, name: `Note #${id}` } : null)).filter((i): i is PickItem => !!i);
  const needle = q.trim().toLowerCase();
  const matches = items.filter((i) => !needle || `${i.name} ${i.sub ?? ''} ${i.searchText ?? ''}`.toLowerCase().includes(needle));
  const chipClass = kind === 'contact' ? 'is-cust' : kind === 'note' ? 'is-note' : 'is-person';
  return (
    <div className="bxe-epick" ref={ref}>
      <div className="bxe-field bxe-field-chips" onClick={() => setOpen(true)}>
        {chosen.map((i) => (
          <span key={i.id} className={`bxe-tag ${chipClass}`}>
            {kind === 'person' && <Avatar name={i.name} id={i.id} />}
            {kind === 'note' && <FileText />}
            {kind === 'contact' && <Contact />}
            {onPreview ? (
              <button type="button" className="bxa-chip-open" title="Preview" onClick={(e) => { e.stopPropagation(); onPreview(i.id); }}>{i.name}</button>
            ) : i.name}
            <button type="button" aria-label={`Remove ${i.name}`} title="Remove" onClick={(e) => { e.stopPropagation(); onToggle(i.id); }}><XIcon /></button>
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
          {extraRow && (
            <button type="button" className="bxe-menu-new" onClick={() => { extraRow.onClick(); setOpen(false); }}>
              <UserX /> {extraRow.label}
            </button>
          )}
          {matches.length === 0 && <div className="bxe-menu-empty">{items.length === 0 ? (emptyText ?? 'Nothing available') : 'Nothing found'}</div>}
          {matches.map((i) => {
            const on = selected.includes(i.id);
            return (
              <div key={i.id} className={`bxa-menu-line ${on ? 'is-on' : ''}`}>
                <button type="button" role="option" aria-selected={on} className={`bxe-menu-row ${on ? 'is-on' : ''}`} onClick={() => onToggle(i.id)}>
                  {kind === 'person' ? <Avatar name={i.name} id={i.id} /> : kind === 'note' ? <FileText className="bxe-menu-ic" /> : <Contact className="bxe-menu-ic" />}
                  <span className="bxe-menu-tx"><b>{i.name}</b>{i.sub && <small>{i.sub}</small>}</span>
                  {on && <Check className="bxe-menu-ck" />}
                </button>
                {onPreview && (
                  <button type="button" className="bxe-mini" title="Preview this note" aria-label={`Preview ${i.name}`} onClick={() => onPreview(i.id)}><Eye /></button>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

function AccountPicker({ accounts, accountId, onPick, allowNoAccount, defaultAccount }: {
  accounts: Account[]; accountId: number; onPick: (id: number) => void; allowNoAccount: boolean; defaultAccount: { id: number; name: string } | null;
}) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const ref = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  useDismiss(ref, open, () => { setOpen(false); setQ(''); });
  useEffect(() => { if (open) inputRef.current?.focus(); }, [open]);
  const general = !accountId || accountId === defaultAccount?.id;
  const current = accounts.find((a) => a.id === accountId);
  const brand = current ? getAccountBrand(current) : null;
  const list = accounts
    .filter((a) => a.id !== defaultAccount?.id)
    .filter((a) => a.name.toLowerCase().includes(q.trim().toLowerCase()))
    .sort((a, b) => a.name.localeCompare(b.name));
  const pick = (id: number) => { onPick(id); setOpen(false); setQ(''); };
  return (
    <div className="bxe-epick" ref={ref}>
      <button type="button" className={`bxe-field bxa-select ${!accountId ? 'is-missing' : ''}`} aria-haspopup="listbox" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
        {general && accountId ? <Globe /> : brand ? <brand.Icon style={{ color: brand.iconColor || brand.bgColor || undefined }} /> : <Search />}
        <span className={general && accountId ? '' : 'acct-name'}>{general && accountId ? 'No account · general activity' : current?.name ?? 'Select account…'}</span>
        <ChevronDown className="bxa-caret-ic" />
      </button>
      {open && (
        <div className="bxe-menu" role="listbox" aria-label="Account">
          <div className="bxa-menu-search">
            <Search />
            <input ref={inputRef} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search accounts…" aria-label="Search accounts" />
          </div>
          {allowNoAccount && (
            <button type="button" className={`bxe-menu-row ${general && accountId ? 'is-on' : ''}`} onClick={() => pick(defaultAccount?.id ?? 0)}>
              <Globe className="bxe-menu-ic" /><span className="bxe-menu-tx"><b>No account · general activity</b></span>
              {general && accountId ? <Check className="bxe-menu-ck" /> : null}
            </button>
          )}
          {list.length === 0 && <div className="bxe-menu-empty">Nothing found</div>}
          {list.map((a) => {
            const b = getAccountBrand(a);
            return (
              <button key={a.id} type="button" role="option" aria-selected={a.id === accountId} className={`bxe-menu-row ${a.id === accountId ? 'is-on' : ''}`} onClick={() => pick(a.id)}>
                <b.Icon className="bxe-menu-ic" style={{ color: b.iconColor || b.bgColor || undefined }} />
                <span className="bxe-menu-tx"><b className="acct-name">{a.name}</b></span>
                {a.id === accountId && <Check className="bxe-menu-ck" />}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

function Switch({ on, onChange, label, testId }: { on: boolean; onChange: (v: boolean) => void; label: ReactNode; testId?: string }) {
  return (
    <div className="bxe-opt">
      <span className="bxe-lbl is-strong">{label}</span>
      <button type="button" role="switch" aria-checked={on} aria-label={typeof label === 'string' ? label : undefined} className={`bxe-switch ${on ? 'is-on' : ''}`} onClick={() => onChange(!on)} data-testid={testId}>
        <i />
      </button>
    </div>
  );
}

const mdHighlight = (text: string, highlights: ProductHighlight[]) => highlightLinks(highlightEmails(highlightDates(highlightProductNames(text, highlights))));

export default function BubbleActionItemEditor({ s }: { s: BubbleActivityState }) {
  const { item } = s;
  const [view, setView] = useState<'edit' | 'preview' | 'raw'>('edit');
  const [rewriteMenu, setRewriteMenu] = useState(false);
  const [dateKey, setDateKey] = useState(0);
  const [calendarOn, setCalendarOn] = useState(true);
  const rewriteRef = useRef<HTMLDivElement | null>(null);
  const dateRef = useRef<HTMLInputElement | null>(null);
  useDismiss(rewriteRef, rewriteMenu, () => setRewriteMenu(false));
  const boxRef = useRef<HTMLDivElement>(null);
  const titleRef = useRef<HTMLInputElement>(null);
  useFocusTrap(boxRef, true, titleRef);

  useEffect(() => {
    let live = true;
    getCalendarInfo().then((i) => { if (live) setCalendarOn(i.enabled); }).catch(() => undefined);
    return () => { live = false; };
  }, []);

  const rich = view === 'edit' && !s.showRewritePreview;
  const busy = s.loading;
  const canSave = !busy && !!s.title.trim() && !!s.accountId;
  const dueMode = s.allDay ? 'date' : 'range';
  const timeError = s.dueDate ? dueTimesError(dueMode, s.dueTime, s.dueEndTime) : null;

  const account = s.accounts.find((a) => a.id === s.accountId);
  const general = !s.accountId || s.accountId === s.defaultAccount?.id;
  const accountLabel = general ? 'General activity' : account?.name ?? 'Account';
  const updated = item?.updated_at ? parseServerTime(item.updated_at) : null;
  const clock = (t: number) => new Date(t).toLocaleString([], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false });
  const statusText = s.isDirty ? 'unsaved changes' : updated !== null ? `saved ${clock(updated)}` : item ? 'saved' : 'not saved yet';

  const dateLabel = s.dueDate
    ? new Date(`${s.dueDate}T00:00:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })
    : 'No due date';

  const onAllDay = (on: boolean) => {
    s.setAllDay(on);
    if (!on && !s.dueTime) {
      s.setDueTime('09:00');
      s.setDueEndTime(addMinutes('09:00', 60));
    }
  };

  const canIcs = !!item && !!s.dueDate && s.inCalendar && calendarOn;

  return (
    <div role="presentation" className="bxe-ed-scrim bxa-ed" onClick={s.requestClose} data-testid="bubble-activity-editor">
      <div ref={boxRef} className="bxe-ed" role="dialog" aria-modal="true" aria-label={item ? 'Edit activity' : 'New activity'} onClick={(e) => e.stopPropagation()}>
        {/* ---------- top bar ---------- */}
        <div className="bxe-ed-bar">
          <LexicalFormatBar disabled={!rich} />
          <div className="bxe-seg" role="group" aria-label="Editor view">
            {(['edit', 'preview', 'raw'] as const).map((m) => (
              <button
                key={m}
                type="button"
                aria-pressed={view === m}
                className={view === m ? 'is-on' : ''}
                onClick={() => setView(m)}
                title={m === 'edit' ? 'Write in the editor' : m === 'preview' ? 'Preview the rendered markdown' : 'Show the raw markdown (**, ```, etc.)'}
              >
                {m === 'edit' ? 'Edit' : m === 'preview' ? 'Preview' : 'Raw'}
              </button>
            ))}
          </div>
          <span className="bxe-grow" />
          <VoiceRecorder
            variant="bubble"
            noteId={null}
            accountId={s.accountId || 0}
            place="the description"
            onTranscribed={() => undefined}
            onInsertText={(text) => s.setDescription((current) => appendTranscript(current, text))}
          />
          <div className="bxe-rec" ref={rewriteRef}>
            <button data-ai-control
              type="button"
              className="bxe-btn"
              onClick={s.onRewrite}
              disabled={s.isRewriting || !s.description.trim()}
              title="AI Rewrite - Improve formatting and clarity while preserving all information"
            >
              {s.isRewriting ? <AiBubbles variant="dots" /> : <WandSparkles />} <span>{s.isRewriting ? 'Rewriting' : 'AI rewrite'}</span>
            </button>
            {s.isRewriting && <AiStopButton compact onStop={s.onStopRewrite} label="Stop the rewrite" />}
            <button type="button" className="bxe-btn bxe-caret" aria-label="AI rewrite options" aria-expanded={rewriteMenu} onClick={() => setRewriteMenu((v) => !v)}>
              <ChevronDown />
            </button>
            {rewriteMenu && (
              <div className="bxe-pop" role="dialog" aria-label="AI rewrite options">
                <div className="bxe-pop-row"><span>Model</span><AiModelPill feature="rewrite" /></div>
                <label className="bxe-pop-row">
                  <span>Output language</span>
                  <BxSelect value={s.targetLanguage} onChange={(e) => s.setTargetLanguage(e.target.value as 'auto' | 'de' | 'en')} title="Target language for AI rewrite and titles">
                    <option value="auto">Auto (same as input)</option>
                    <option value="de">German</option>
                    <option value="en">English</option>
                  </BxSelect>
                </label>
                <div className="bxe-pop-row"><span>Prompt</span><PromptSelector application="rewrite" variant="label" /></div>
                {s.rewriteModelUsed && <p className="bxe-pop-note">Last rewrite used {s.rewriteModelUsed}.</p>}
              </div>
            )}
          </div>
          <button type="button" className="bxe-btn is-line" onClick={s.requestClose} disabled={busy}>Cancel</button>
          <button type="button" className="bxe-btn is-line is-acc" onClick={() => s.onSave(false)} disabled={!canSave} aria-busy={busy} title="Save and keep editing">
            {busy && <RefreshCw className="animate-spin" />} {busy ? 'Saving…' : 'Save'}
          </button>
          <button type="button" className="bxe-btn is-pri" onClick={() => s.onSave(true)} disabled={!canSave} aria-busy={busy}>
            Save &amp; Close
          </button>
        </div>

        <div className="bxe-ed-body">
          {/* ---------- writing area ---------- */}
          <div className="bxe-ed-w">
            {s.errorMessage && <div role="alert" className="bxe-banner is-error"><AlertCircle className="bxe-inl" /> <b>{s.errorMessage}</b></div>}

            <div className="bxe-status" aria-live="polite">
              <span><span className={general ? '' : 'acct-name'}>{accountLabel}</span> · {item ? 'edited' : 'new activity'} · {statusText}</span>
              {s.archived && (
                <span className="bxa-pill"><Archive /> {archivedLabel(s.archiveInfo)}</span>
              )}
            </div>

            <div className="bxe-title-row">
              <label htmlFor="activity-title" className="sr-only">Title (required)</label>
              <input
                id="activity-title"
                ref={titleRef}
                type="text"
                value={s.title}
                onChange={(e) => s.setTitle(e.target.value)}
                aria-required="true"
                className="bxe-title"
                placeholder="Activity title"
                required
              />
              <button data-ai-control
                type="button"
                className="bxe-btn"
                onClick={s.onGenerateTitle}
                disabled={!s.description.trim() || s.isGeneratingTitle}
                title="Generate title from the description using AI"
              >
                {s.isGeneratingTitle ? <AiBubbles variant="dots" /> : <Sparkles />} <span>{s.isGeneratingTitle ? 'Generating' : 'Title'}</span>
              </button>
              {s.isGeneratingTitle && <AiStopButton compact onStop={s.onStopTitle} label="Stop the title" />}
              <AiModelPill feature="title" />
            </div>

            {s.rewriteUndo && !s.showRewritePreview && (
              <div className="bxe-banner is-acc" role="status">
                <b>AI rewrite applied. Not saved yet.</b>
                <span className="bxe-banner-act">
                  <button type="button" className="bxe-btn is-pri" onClick={s.onUndoRewrite} title="Put the text back as it was before the rewrite">Undo rewrite</button>
                  <button type="button" className="bxe-btn is-line" onClick={s.onKeepRewrite}>Keep</button>
                </span>
              </div>
            )}

            {s.showRewritePreview ? (
              <div className="bxe-rewrite">
                <div className="bxe-banner is-acc">
                  <b><Sparkles className="bxe-inl" /> AI rewritten version</b>
                  <span className="bxe-banner-act">
                    <button type="button" className="bxe-btn is-line" aria-pressed={s.showRewriteChanges} onClick={() => s.setShowRewriteChanges(!s.showRewriteChanges)}>
                      {s.showRewriteChanges ? 'Hide changes' : 'Show changes'}
                    </button>
                    <button type="button" className="bxe-btn is-pri" onClick={s.onApplyRewrite}><Check /> Apply</button>
                    <button type="button" className="bxe-btn is-line" onClick={s.onCancelRewrite}>Cancel</button>
                  </span>
                </div>
                <div className="bxe-side">
                  <div>
                    <div className="bxe-cap">Original</div>
                    <div className="bxe-pane note-content">
                      <MarkdownView>{mdHighlight(s.description, s.productHighlights) || '*No content yet*'}</MarkdownView>
                    </div>
                  </div>
                  <div>
                    <div className="bxe-cap">
                      AI rewritten (editable)
                      <button type="button" className="bxe-mini-txt" onClick={() => s.setShowRewriteRenderedPreview(!s.showRewriteRenderedPreview)}>
                        {s.showRewriteRenderedPreview ? 'Edit' : 'Preview'}
                      </button>
                    </div>
                    {s.showRewriteRenderedPreview ? (
                      <div className="bxe-pane note-content">
                        <MarkdownView>{mdHighlight(s.editableRewrittenContent, s.productHighlights)}</MarkdownView>
                      </div>
                    ) : (
                      <SmartTextarea
                        autoGrow={false}
                        value={s.editableRewrittenContent}
                        onChange={(e) => s.setEditableRewrittenContent(e.target.value)}
                        className="bxe-pane bxe-raw"
                        placeholder="Edit the AI-rewritten content before applying..."
                      />
                    )}
                  </div>
                </div>
                {s.showRewriteChanges && <RewriteDiffView before={s.description} after={s.editableRewrittenContent} />}
              </div>
            ) : view === 'raw' ? (
              <SmartTextarea
                value={s.description}
                onChange={(e) => s.setDescription(e.target.value)}
                onSave={() => { if (canSave) s.onSave(false); }}
                className="bxe-raw"
                placeholder="Additional details... (supports Markdown formatting)"
                spellCheck={false}
              />
            ) : view === 'preview' ? (
              <div className="note-content bxe-preview">
                <MarkdownView>{mdHighlight(s.description, s.productHighlights) || '*No content yet*'}</MarkdownView>
              </div>
            ) : (
              <LexicalEditor
                key={item?.id || 'new-action-item'}
                value={s.description}
                onChange={s.setDescription}
                onSave={() => { if (canSave) s.onSave(false); }}
                placeholder="Describe the activity… Type / for blocks."
                className="bxe-lex"
                hideToolbar
              />
            )}
          </div>

          {/* ---------- right rail ---------- */}
          <aside className="bxe-rail">
            <div className="bxe-fld">
              <span className="bxe-lbl">Account <span className="bxa-req">required</span></span>
              <AccountPicker accounts={s.accounts} accountId={s.accountId} onPick={s.setAccountId} allowNoAccount={s.allowNoAccount} defaultAccount={s.defaultAccount} />
            </div>

            <div className="bxe-fld">
              <span className="bxe-lbl">Status</span>
              <div className="bxe-seg bxa-status" role="group" aria-label="Status">
                {STATUSES.map(([v, l]) => (
                  <button key={v} type="button" aria-pressed={s.status === v} className={s.status === v ? 'is-on' : ''} onClick={() => s.setStatus(v)}>{l}</button>
                ))}
              </div>
              {item && s.status === 'completed' && s.completedText && <p className="bxe-hint">{s.completedText}</p>}
            </div>

            <div className="bxe-fld">
              <span className="bxe-lbl">Due</span>
              <div className="bxe-field bxe-date" onClick={() => dateRef.current?.showPicker?.()}>
                <Calendar />
                <span>{dateLabel}</span>
                <input key={dateKey} ref={dateRef} type="date" value={s.dueDate} onChange={(e) => { s.setDueDate(e.target.value); setDateKey((k) => k + 1); }} aria-label="Due date" />
              </div>
              <div className="bxe-chips">
                {quickDates().map((q) => (
                  <button key={q.label} type="button" className={`bxe-chip ${s.dueDate === q.value ? 'is-on' : ''}`} onClick={() => s.setDueDate(q.value)}>{q.label}</button>
                ))}
                {s.dueDate && <button type="button" className="bxe-chip" onClick={() => s.setDueDate('')}>Clear</button>}
              </div>
              {s.dueDate && (
                <>
                  <Switch on={s.allDay} onChange={onAllDay} label="All day" />
                  {s.allDay && <p className="bxe-hint">Busy 08:00–20:00 in the calendar.</p>}
                  {!s.allDay && (
                    <div className="bxa-times">
                      <BxSelect className="bxa-sel" value={s.dueTime} aria-label="Start time" onChange={(e) => { s.setDueEndTime(shiftEnd(s.dueTime, s.dueEndTime, e.target.value)); s.setDueTime(e.target.value); }}>
                        {startOptions(s.dueTime).map((t) => <option key={t} value={t}>{t}</option>)}
                      </BxSelect>
                      <span>to</span>
                      <BxSelect className="bxa-sel" value={s.dueEndTime} aria-label="End time" onChange={(e) => s.setDueEndTime(e.target.value)}>
                        {endOptions(s.dueTime, s.dueEndTime).map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                      </BxSelect>
                    </div>
                  )}
                  <p className="bxe-hint" data-testid="due-summary">{dueSummary(s.dueDate, s.allDay, s.dueTime, s.dueEndTime)}</p>
                  {timeError && <p className="bxe-err">{timeError}</p>}
                  <Switch on={s.inCalendar} onChange={s.setInCalendar} label="Show in my calendar" testId="include-in-calendar" />
                  {calendarOn && (
                    canIcs ? (
                      <a className="bxe-mini-txt bxa-ics" href={activityIcsUrl(item!.id)} download title="Download an .ics file; open it to add this activity to Apple Calendar or Outlook">
                        <CalendarPlus /> Add to calendar (.ics)
                      </a>
                    ) : (
                      <p className="bxe-hint">
                        {!s.inCalendar ? 'Not in the calendar feed and no .ics while this is off.' : 'Save the activity with a due date to add it to your calendar.'}
                      </p>
                    )
                  )}
                </>
              )}
            </div>

            <div className="bxe-fld">
              <span className="bxe-lbl">Owners {s.loadingPersons && <small className="bxe-hint">Loading…</small>}</span>
              <RailPicker
                kind="person"
                tag="owner"
                items={s.availablePersons.map((p) => ({ id: p.id, name: p.name, sub: getRoleLabel(p) || undefined }))}
                selected={s.selectedPersonIds}
                onToggle={s.togglePerson}
                extraRow={{ label: 'Unassigned', onClick: () => s.setSelectedPersonIds([]) }}
                emptyText="No persons for this account"
              />
            </div>

            <div className="bxe-fld">
              <span className="bxe-lbl">Customer contacts {s.loadingCustomers && <small className="bxe-hint">Loading…</small>}</span>
              <RailPicker
                kind="contact"
                tag="customer contact"
                items={s.availableCustomers.map((c) => ({ id: c.id, name: c.name, sub: c.title || undefined }))}
                selected={s.selectedCustomerIds}
                onToggle={s.toggleCustomer}
                emptyText="No customer contacts for this account"
              />
            </div>

            <div className="bxe-fld">
              <span className="bxe-lbl">Linked notes {s.loadingNotes && <small className="bxe-hint">Loading…</small>}</span>
              <RailPicker
                kind="note"
                tag="note"
                items={s.availableNotes.map((n) => ({ id: n.id, name: n.title, searchText: (n.content || '').slice(0, 400) }))}
                selected={s.selectedNoteIds}
                onToggle={s.toggleNote}
                onPreview={s.onPreviewNote}
                emptyText="No notes for this account"
              />
            </div>

            {item && (
              <div className="bxa-danger-zone">
                <button
                  type="button"
                  className="bxa-row"
                  onClick={s.onArchiveToggle}
                  disabled={busy || s.archiving}
                  title={s.archived ? (s.archiveInfo.archived_by === 'auto' ? 'Restore this activity to the lists; it will not be auto-archived again' : 'Restore this activity to the lists') : 'Hide this activity from lists and counts (status stays as it is)'}
                >
                  {s.archived ? <ArchiveRestore /> : <Archive />} {s.archiving ? 'Working…' : s.archived ? 'Unarchive' : 'Archive'}
                </button>
                {s.onDelete && (
                  <button type="button" className="bxa-row is-danger" onClick={s.onDelete} disabled={busy}>
                    <Trash2 /> Delete activity
                  </button>
                )}
              </div>
            )}
          </aside>
        </div>
      </div>
    </div>
  );
}

