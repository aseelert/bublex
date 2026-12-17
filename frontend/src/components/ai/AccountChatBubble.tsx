/**
 * AccountChatBubble
 * =================
 * The Bubble-layout look of the account "AI Assistant" chat (opened with the Chat button of the
 * notes panel). Presentation only: AIChat keeps the state and the request, this file renders it in
 * the same shape as "My AI Bubbler" (AgentChat): bubble panel, indigo/soft message bubbles, source
 * chips, flowing-bubbles thinking state and a round composer with the model pill, mic and send.
 *
 * The model is chosen per feature (`chat`) in Settings; the pill in the composer shows it and
 * the backend routes the request, so no model is passed from here.
 * Styles: styles/bubble/account-chat.css (reuses the --bx-* tokens and the bx-bubbler classes).
 */
import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowUp, Calendar, Check, ChevronDown, ChevronUp, Copy, FileText, Filter, Loader2, Lock, Maximize2, Mic, Minimize2, Square, Trash2, X } from 'lucide-react';
import AiBubbles from '../common/AiBubbles';
import AiStopButton from '../common/AiStopButton';
import AiModelPill from '../common/AiModelPill';
import PromptSelector from '../common/PromptSelector';
import { CopyButton, Markdown } from './AgentParts';
import { DateRangePicker, formatDateRangeDisplay } from '../common/DateRangePicker';
import { CHAT_RANGE_CHIPS, rangeFromPickerPreset } from '../../utils/ai/chatDateRange';
import { germanDate } from '../../utils/noteMerge';
import type { ChatDateRange } from '../../utils/ai/chatDateRange';
import { citationHref, citationMeta, citationTooltip, stripSourcesSection } from '../../utils/ai/citations';
import type { ChatCitation } from '../../utils/ai/citations';
import { getAccountNameClass } from '../../utils/account/maskAccountNames';
import { useAccountMask } from '../../utils/account/accountMask';
import type { AgentSize } from '../../utils/agent/agentFormat';
import { appendDictation, nextSize } from '../../utils/agent/agentFormat';
import { useVoiceInput } from '../../hooks/useVoiceInput';
import { formatDuration } from '../notes/voiceUtils';
import VoiceLanguageMenu from './VoiceLanguageMenu';
import { getString, setString } from '../../utils/storage';

export interface AccountChatMessage {
  role: 'user' | 'assistant';
  content: string;
  /** True while the answer is still being written. */
  streaming?: boolean;
  /** Milliseconds until the first piece of the answer arrived. */
  firstTokenMs?: number;
  milvusTitles?: string[];
  citations?: ChatCitation[];
  debugInfo?: { has_context?: boolean; results_count?: number; query_type?: string; error?: string };
}

export interface ChatNoteRow {
  id: number;
  title: string;
  created_at: string;
  /** The meeting date, when the note has one: the list groups by it, so it is the date shown. */
  due_date?: string | null;
  tags: string[];
}

interface Props {
  accountId?: number;
  onClose?: () => void;
  messages: AccountChatMessage[];
  loading: boolean;
  /** Stop the running answer; the question goes back into the input field. */
  onStop: () => void;
  input: string;
  setInput: (v: string | ((cur: string) => string)) => void;
  onSend: () => void;
  onClear: () => void;
  /** Notes of the account (all, in range, after the tag filter) and the current selection. */
  availableCount: number;
  rangeCount: number;
  filteredNotes: ChatNoteRow[];
  notesByTimeGroup: Record<string, ChatNoteRow[]>;
  timeGroupLabels: Record<string, string>;
  selectedNoteIds: number[];
  onToggleNote: (id: number) => void;
  onSelectAll: () => void;
  onClearSelection: () => void;
  availableTags: string[];
  selectedTag: string;
  onSelectTag: (t: string) => void;
  useAllAccounts: boolean;
  onUseAllAccounts: (v: boolean) => void;
  includeArchived: boolean;
  onIncludeArchived: (v: boolean) => void;
  dateRange: ChatDateRange;
  onDateRange: (r: ChatDateRange) => void;
  rangeActive: boolean;
  rangeHasNoNotes: boolean;
  connected: boolean;
}

export default function AccountChatBubble(p: Props) {
  const navigate = useNavigate();
  const mask = useAccountMask();
  const nameClass = getAccountNameClass(mask);
  const [size, setSize] = useState<AgentSize>('wide');
  const [showFilter, setShowFilter] = useState(false);
  const [showPicker, setShowPicker] = useState(false);
  const [copied, setCopied] = useState<number | null>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const [voiceLanguage, setVoiceLanguage] = useState<string>(() => getString('bublex.agent.voiceLang') || '');
  const voice = useVoiceInput((text) => { p.setInput((cur) => appendDictation(cur, text)); window.setTimeout(() => inputRef.current?.focus(), 0); }, voiceLanguage);

  useEffect(() => { endRef.current?.scrollIntoView({ behavior: 'smooth' }); }, [p.messages, p.loading]);

  const copy = async (i: number, text: string) => {
    try { await navigator.clipboard.writeText(text); setCopied(i); window.setTimeout(() => setCopied(null), 1500); } catch { /* clipboard not available */ }
  };
  const partial = p.selectedNoteIds.length > 0 && p.selectedNoteIds.length < p.availableCount;
  const sendDisabled = p.loading || !p.input.trim() || p.rangeHasNoNotes || voice.phase !== 'idle';

  return (
    <aside data-size={size} className="bx-bubbler bx-acchat" aria-label="AI Assistant">
      <header className="bx-bh">
        <svg width="26" height="26" viewBox="0 0 40 40" aria-hidden="true" className="bx-mark"><circle cx="17" cy="21" r="14" className="bx-mark-a" /><circle cx="29.5" cy="9.5" r="6.5" className="bx-mark-b" /><circle cx="12" cy="17" r="3.2" fill="#fff" /></svg>
        <h3 className="bx-title">AI Assistant</h3>
        <span className={`bx-pill ${p.connected ? 'is-on' : ''}`} title={p.connected ? 'The AI service is reachable' : 'Not connected: check Ollama or the provider'}>
          {p.useAllAccounts ? 'All accounts' : `${p.selectedNoteIds.length || p.rangeCount} notes`}
        </span>
        <span className="bx-spacer" />
        {p.messages.length > 0 && (
          <button type="button" onClick={p.onClear} className="bx-ic" title="Clear the conversation" aria-label="Clear chat"><Trash2 className="h-4 w-4" /></button>
        )}
        <button type="button" onClick={() => setSize(nextSize(size))} className="bx-ic" title={`Size: ${size} (click to change)`} aria-label="Change size">
          {size === 'full' ? <Minimize2 className="h-4 w-4" /> : <Maximize2 className="h-4 w-4" />}
        </button>
        {p.onClose && <button type="button" onClick={p.onClose} className="bx-ic" title="Close" aria-label="Close"><X className="h-4 w-4" /></button>}
      </header>

      {p.accountId && (
        <div className="bx-ac-scope">
          <div className="bx-ac-chips" role="group" aria-label="Time period">
            <Calendar className="bx-ac-cal h-3.5 w-3.5" aria-hidden="true" />
            {CHAT_RANGE_CHIPS.map((chip) => (
              <button key={chip.preset} type="button" title={chip.hint} disabled={p.useAllAccounts}
                onClick={() => p.onDateRange({ preset: chip.preset, start: null, end: null })}
                className={`bx-ac-chip ${p.dateRange.preset === chip.preset ? 'is-on' : ''}`}>{chip.label}</button>
            ))}
            <button type="button" disabled={p.useAllAccounts} onClick={() => setShowPicker(true)}
              className={`bx-ac-chip ${p.dateRange.preset === 'custom' ? 'is-on' : ''}`}>
              {p.dateRange.preset === 'custom' ? formatDateRangeDisplay('custom', { start: p.dateRange.start, end: p.dateRange.end }) : 'Custom…'}
            </button>
            <button type="button" onClick={() => setShowFilter(!showFilter)} className={`bx-ac-chip bx-ac-notes ${showFilter ? 'is-on' : ''}`} aria-expanded={showFilter}>
              <Filter className="h-3 w-3" />
              Notes{p.selectedNoteIds.length > 0 ? ` (${p.selectedNoteIds.length})` : ''}
              {showFilter ? <ChevronUp className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />}
            </button>
          </div>
          {p.useAllAccounts && <div className="bx-ac-note">The time period applies to the current account only.</div>}
          {p.rangeHasNoNotes && <div className="bx-ac-note is-warn">No notes in this period. Pick a longer period to ask a question.</div>}

          {showFilter && (
            <div className="bx-ac-filter">
              <div className="bx-ac-opts">
                <button type="button" aria-pressed={p.useAllAccounts} onClick={() => p.onUseAllAccounts(!p.useAllAccounts)}
                  className={`bx-ac-chip bx-ac-toggle ${p.useAllAccounts ? 'is-on' : ''}`} title="Search the notes of all accounts, not just this one">
                  <span className="bx-ac-dot" aria-hidden="true">{p.useAllAccounts && <Check className="h-2.5 w-2.5" />}</span>All accounts
                </button>
                <button type="button" aria-pressed={p.includeArchived} onClick={() => p.onIncludeArchived(!p.includeArchived)}
                  className={`bx-ac-chip bx-ac-toggle ${p.includeArchived ? 'is-on' : ''}`} title="Also use archived notes">
                  <span className="bx-ac-dot" aria-hidden="true">{p.includeArchived && <Check className="h-2.5 w-2.5" />}</span>Archived notes
                </button>
                <div className="bx-ac-prompt"><PromptSelector application="rag_chat" variant="label" /></div>
              </div>
              {!p.useAllAccounts && p.availableTags.length > 0 && (
                <div className="bx-ac-chips">
                  <button type="button" onClick={() => p.onSelectTag('')} className={`bx-ac-chip ${!p.selectedTag ? 'is-on' : ''}`}>All tags</button>
                  {p.availableTags.map((tag) => (
                    <button key={tag} type="button" onClick={() => p.onSelectTag(tag)} className={`bx-ac-chip ${p.selectedTag === tag ? 'is-on' : ''}`}>{tag}</button>
                  ))}
                </div>
              )}
              {p.useAllAccounts ? (
                <div className="bx-ac-note">Note filtering is off while searching all accounts.</div>
              ) : (
                <>
                  <div className="bx-ac-sel">
                    <button type="button" onClick={p.onSelectAll}>Select all ({p.filteredNotes.length})</button>
                    <button type="button" onClick={p.onClearSelection}>Clear</button>
                  </div>
                  <div className="bx-ac-notelist">
                    {p.availableCount === 0 ? (
                      <div className="bx-ac-note">No notes with embeddings found for this account. Notes need to be saved with embeddings to appear here.</div>
                    ) : p.filteredNotes.length === 0 ? (
                      <div className="bx-ac-note">No notes match the selected tag and date filters.</div>
                    ) : Object.entries(p.notesByTimeGroup).map(([group, notes]) => (
                      <div key={group}>
                        <div className="bx-ac-group">{p.timeGroupLabels[group] ?? group}</div>
                        {notes.map((note) => (
                          <label key={note.id} className={`bx-ac-noterow ${p.selectedNoteIds.includes(note.id) ? 'is-on' : ''}`}>
                            <input type="checkbox" className="bx-ac-box" checked={p.selectedNoteIds.includes(note.id)} onChange={() => p.onToggleNote(note.id)} />
                            <span className="bx-ac-notetitle">{note.title}</span>
                            <span className="bx-ac-notedate">{germanDate(note.due_date || note.created_at)}</span>
                          </label>
                        ))}
                      </div>
                    ))}
                  </div>
                </>
              )}
            </div>
          )}
        </div>
      )}
      {showPicker && (
        <DateRangePicker
          selectedPreset={p.dateRange.preset === 'custom' ? 'custom' : 'all'}
          customRange={{ start: p.dateRange.start, end: p.dateRange.end }}
          onApply={(preset, custom) => p.onDateRange(rangeFromPickerPreset(preset, custom))}
          onClose={() => setShowPicker(false)}
        />
      )}

      <div className="bx-body min-h-0 flex-1 overflow-y-auto">
        {p.messages.length === 0 && !p.loading && (
          <div className="bx-ac-empty">
            <p>Ask about this account</p>
            <span>Answers come from your notes{p.rangeActive ? ' in the chosen period' : ''}, with links to the sources.</span>
          </div>
        )}
        {p.messages.map((m, i) => m.role === 'user' ? (
          <div key={i} className="group relative flex justify-end bx-row-me">
            <CopyButton text={m.content} label="Copy question" className="!right-auto !top-0 left-0" />
            <div className="bx-me whitespace-pre-wrap break-words">{m.content}</div>
          </div>
        ) : (
          <div key={i} className="min-w-0 bx-row-ai group">
            <div className="bx-ai">
              {m.debugInfo && m.debugInfo.has_context === false && <div className="bx-ac-warn">No notes found matching your question</div>}
              <Markdown text={m.citations && m.citations.length > 0 ? stripSourcesSection(m.content) : m.content} />
              {m.citations && m.citations.length > 0 && (
                <div className="bx-sources">
                  <div className="flex flex-wrap gap-1.5">
                    {m.citations.map((c) => (
                      <a key={c.note_id} href={citationHref(c)} title={citationTooltip(c)}
                        onClick={(e) => {
                          if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
                          e.preventDefault(); navigate(citationHref(c)); p.onClose?.();
                        }}
                        className="bx-chip inline-flex max-w-full items-center gap-1.5">
                        <span className="shrink-0">{c.is_sensitive ? <Lock className="h-3 w-3" /> : <FileText className="h-3 w-3" />}</span>
                        <span className="truncate">{c.title}</span>
                        {citationMeta(c, p.useAllAccounts) && <span className={`bx-ac-meta ${p.useAllAccounts ? nameClass : ''}`}>{citationMeta(c, p.useAllAccounts)}</span>}
                      </a>
                    ))}
                  </div>
                </div>
              )}
            </div>
            <div className="bx-ac-tools">
              <button type="button" onClick={() => void copy(i, m.content)} aria-label="Copy answer" title="Copy answer">
                {copied === i ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
              </button>
              {m.firstTokenMs !== undefined && <span title="Time until the first words of the answer">first words {(m.firstTokenMs / 1000).toFixed(1)} s</span>}
              {m.debugInfo?.results_count !== undefined && <span>{m.debugInfo.results_count} note{m.debugInfo.results_count === 1 ? '' : 's'} searched</span>}
            </div>
          </div>
        ))}
        {p.loading && !p.messages[p.messages.length - 1]?.streaming && (
          <div className="bx-busy" role="status"><AiBubbles variant="field" label="Reading your notes…" /></div>
        )}
        <div ref={endRef} />
      </div>

      <div className="bx-foot px-3 pb-3 pt-1">
        {partial && (
          <div className="bx-ac-note bx-ac-partial">
            Using {p.selectedNoteIds.length} selected note{p.selectedNoteIds.length !== 1 ? 's' : ''} {p.rangeActive ? '(the time period stays until you change it)' : '(resets to all after the question)'}
          </div>
        )}
        <form onSubmit={(e) => { e.preventDefault(); if (!sendDisabled) p.onSend(); }} className="bx-composer">
          <textarea
            ref={inputRef}
            value={p.input}
            onChange={(e) => p.setInput(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); if (!sendDisabled) p.onSend(); } }}
            rows={1}
            placeholder="Ask about your notes…"
            disabled={p.loading}
            className="block max-h-40 w-full resize-none bg-transparent focus:outline-none disabled:opacity-60"
          />
          <div className="flex items-center gap-2">
            <AiModelPill feature="chat" className="bx-ac-pill" />
            <span className="bx-hint flex-1 truncate text-right">
              {voice.phase === 'recording' ? 'Recording… click the square to transcribe' : voice.phase === 'transcribing' ? 'Transcribing on this computer…' : p.messages.length > 0 ? '' : 'Enter to send · Shift+Enter for a new line'}
            </span>
            {voice.availability !== 'off' && (
              <>
                {voice.phase === 'idle' && voice.availability === 'idle' && (
                  <VoiceLanguageMenu value={voiceLanguage} onChange={(value) => {
                    setVoiceLanguage(value);
                    setString('bublex.agent.voiceLang', value);
                  }} />
                )}
                {voice.phase === 'recording' ? (
                  <>
                    <span className="text-[11px] tabular-nums text-red-600">{formatDuration(voice.seconds)}</span>
                    <button type="button" onClick={voice.cancel} className="px-2 py-1 text-[11px]" aria-label="Discard recording">Discard</button>
                    <button type="button" onClick={voice.stop} className="flex h-7 w-7 animate-pulse items-center justify-center bg-red-600 text-white" aria-label="Stop and transcribe" title="Stop and transcribe"><Square className="h-3 w-3 fill-current" /></button>
                  </>
                ) : (
                  <button type="button" onClick={() => void voice.start()} disabled={p.loading || voice.phase !== 'idle' || voice.availability !== 'idle'} aria-label="Dictate"
                    title={voice.availability === 'idle' ? 'Dictate: speak, and the text is added here (transcribed locally with Whisper)' : voice.availability === 'unavailable' ? 'This browser cannot record audio.' : `Voice is switched on but not ready: ${voice.status?.message ?? ''}`}
                    className="flex items-center justify-center disabled:opacity-40">
                    {voice.phase === 'transcribing' ? <Loader2 className="h-4 w-4 animate-spin" /> : <Mic className="h-4 w-4" />}
                  </button>
                )}
              </>
            )}
            {p.loading
              ? <AiStopButton onStop={p.onStop} title="Stop the answer. The question goes back into the field." />
              : <button type="submit" disabled={sendDisabled} className="flex items-center justify-center disabled:opacity-30" aria-label="Send"><ArrowUp className="h-4 w-4" /></button>}
          </div>
        </form>
        {voice.error && (
          <div className="mt-1.5 flex items-start justify-between gap-2 px-1 text-[11px] text-red-600" role="alert">
            <span className="min-w-0 break-words">{voice.error}</span>
            <button type="button" onClick={voice.clearError} aria-label="Dismiss">x</button>
          </div>
        )}
      </div>
    </aside>
  );
}
