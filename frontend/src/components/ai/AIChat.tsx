/**
 * AIChat Component
 * ================
 * 
 * AI chat interface for querying notes using natural language.
 * 
 * Features:
 *   - Natural language queries about account notes
 *   - Model selection (persisted to SQLite via user preferences)
 *   - Ollama connection status indicator
 *   - Milvus context display (which notes are being searched)
 *   - Markdown rendering for AI responses
 *   - Options: use all notes, Milvus-only mode
 *   - Time period: limit the chat to notes created in the last week / month / 3 months
 *     or a custom range (applied client-side as the selected note ids)
 * 
 * Props:
 *   - accountId: Optional account ID to filter context
 *   - onClose: Callback to close the chat panel
 * 
 * State Management:
 *   - selectedModel: Loaded from/saved to SQLite user_preferences
 *   - ollamaStatus: Connection status and available models
 *   - milvusTitles: Note titles in current Milvus context
 *   - messages: Chat history (not persisted)
 * 
 * Chat Flow:
 *   1. User enters message
 *   2. POST /api/ai/chat with message, account_id, model
 *   3. Backend: QueryService classifies query → Milvus search → Ollama chat
 *   4. Response rendered with ReactMarkdown
 * 
 * Related Files:
 *   - backend/app/api/ai.py: Chat endpoint
 *   - backend/app/services/query_service.py: Query classification
 *   - backend/app/services/ollama_service.py: Ollama API client
 *   - src/services/api.ts: chat(), getOllamaStatus(), getUserPreferences()
 */
import { useState, useRef, useEffect, useMemo } from 'react';
import { Send, Bot, User, X, RefreshCw, ChevronDown, ChevronUp, Filter, Lock, FileText, Calendar } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import ReactMarkdown from 'react-markdown';
import { chatStream, getOllamaStatus, listAccountNotes } from '../../services/api';
import { isRequestCanceled, useCancelableRequest } from '../../hooks/useCancelableRequest';
import type { OllamaStatus } from '../../types';
import PromptSelector from '../common/PromptSelector';
import { DateRangePicker, formatDateRangeDisplay } from '../common/DateRangePicker';
import {
  ALL_TIME,
  CHAT_RANGE_CHIPS,
  filterNotesByRange,
  isRangeActive,
  rangeFromPickerPreset,
} from '../../utils/ai/chatDateRange';
import type { ChatDateRange } from '../../utils/ai/chatDateRange';
import { citationHref, citationMeta, citationTooltip, stripSourcesSection } from '../../utils/ai/citations';
import type { ChatCitation } from '../../utils/ai/citations';
import { useEscapeClose } from '../../hooks/useDialogClose';
import { useLayoutContext } from '../../contexts/LayoutContext';
import AccountChatBubble from './AccountChatBubble';
import AiModelPill from '../common/AiModelPill';
import AiBubbles from '../common/AiBubbles';

interface Message {
  role: 'user' | 'assistant';
  content: string;
  /** True while the answer is still being written (streamed text). */
  streaming?: boolean;
  /** Milliseconds until the first piece of the answer arrived. */
  firstTokenMs?: number;
  milvusTitles?: string[];
  citations?: ChatCitation[];
  debugInfo?: {
    query_type?: string;
    account_id?: number;
    use_all_notes?: boolean;
    milvus_only?: boolean;
    context_length?: number;
    results_count?: number;
    has_context?: boolean;
    error?: string;
  };
}

interface AIChatProps {
  accountId?: number;
  onClose?: () => void;
}

function AIChat({ accountId, onClose }: AIChatProps) {
  const navigate = useNavigate();
  const bx = useLayoutContext().layout === 'bubble'; // Bubble layout: AccountChatBubble (model chosen by the `chat` feature route)
  const [messages, setMessages] = useState<Message[]>([]);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [ollamaStatus, setOllamaStatus] = useState<OllamaStatus | null>(null);
  const [ollamaError, setOllamaError] = useState<string | null>(null);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [useAllAccounts, setUseAllAccounts] = useState(false);
  const [includeArchived, setIncludeArchived] = useState(false);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const chatRequest = useCancelableRequest(); // closing the chat or asking again stops the running answer
  
  // Note filtering state
  const [showNoteFilter, setShowNoteFilter] = useState(false);
  const [availableNotes, setAvailableNotes] = useState<Array<{
    id: number;
    title: string;
    created_at: string;
    tags: string[];
    assigned_persons: Array<{ id: number; name: string; role_type: string }>;
    content_preview: string;
    time_group: string;
    due_date?: string | null;
  }>>([]);
  const [selectedNoteIds, setSelectedNoteIds] = useState<number[]>([]);
  const [availableTags, setAvailableTags] = useState<string[]>([]);
  const [selectedTagFilter, setSelectedTagFilter] = useState<string>('');

  // Time period: narrows the selected notes to those dated in the range (meeting date, else creation)
  const [dateRange, setDateRange] = useState<ChatDateRange>(ALL_TIME);
  const [showRangePicker, setShowRangePicker] = useState(false);
  const rangeActive = isRangeActive(dateRange);
  const notesInRange = useMemo(
    () => filterNotesByRange(availableNotes, dateRange),
    [availableNotes, dateRange]
  );

  // The selection follows the range (all notes when there is no range). Not applied while
  // searching all accounts: the note list belongs to the current account only.
  useEffect(() => {
    if (!accountId || useAllAccounts) return;
    setSelectedNoteIds(notesInRange.map((note) => note.id));
  }, [accountId, useAllAccounts, notesInRange]);

  useEffect(() => {
    scrollToBottom();
  }, [messages]);

  useEscapeClose(() => onClose?.(), !!onClose);

  useEffect(() => {
    void refreshOllamaStatus();
  }, []);

  // Load available notes when account or includeArchived changes
  useEffect(() => {
    const loadNotes = async () => {
      if (!accountId) {
        setAvailableNotes([]);
        setAvailableTags([]);
        setSelectedNoteIds([]);
        return;
      }
      
      try {
        const data = await listAccountNotes(accountId, includeArchived);
        setAvailableNotes(data.notes);
        setAvailableTags(data.available_tags);
        // Select all notes by default (RAG for the account)
        setSelectedNoteIds(data.notes.map(note => note.id));
      } catch (error) {
        console.error('Failed to load notes:', error);
      }
    };
    
    void loadNotes();
  }, [accountId, includeArchived]);

  const scrollToBottom = () => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  };

  // An empty selection would search every note, so a range without notes must not send.
  const rangeHasNoNotes = !useAllAccounts && rangeActive && selectedNoteIds.length === 0;

  const handleSend = async () => {
    if (!input.trim() || loading || rangeHasNoNotes) return;

    const userMessage = input.trim();
    setInput('');
    setMessages((prev) => [...prev, { role: 'user', content: userMessage }]);
    setLoading(true);

    // Use selectedNoteIds if any are selected
    const noteIdsToUse = selectedNoteIds.length > 0 ? selectedNoteIds : undefined;
    
    // Check if this is a partial selection (not all notes selected)
    // A date range keeps its selection between questions.
    const isPartialSelection = !rangeActive && selectedNoteIds.length > 0 &&
                               selectedNoteIds.length < availableNotes.length;

    const signal = chatRequest.start();
    let streamed = false;
    try {
      const { done: response, firstTokenMs } = await chatStream(
        userMessage,
        accountId,
        useAllAccounts,
        noteIdsToUse,
        includeArchived,
        {
          signal,
          // no model sent: the `chat` feature route (Settings → AI → Models per feature) decides
          onToken: (_piece, text) => {
            setMessages((prev) => {
              if (!streamed) { streamed = true; return [...prev, { role: 'assistant', content: text, streaming: true }]; }
              const next = prev.slice();
              next[next.length - 1] = { ...next[next.length - 1], content: text };
              return next;
            });
          },
        }
      );
      const finalMessage: Message = {
        role: 'assistant',
        content: response.response,
        firstTokenMs: firstTokenMs ?? undefined,
        milvusTitles: response.milvus_titles ?? [],
        citations: response.citations ?? [],
        debugInfo: response.debug_info,
      };
      setMessages((prev) => (streamed ? [...prev.slice(0, -1), finalMessage] : [...prev, finalMessage]));

      // Only reset note selection if it was a partial selection
      // Keep selection if all notes were selected (default RAG behavior)
      if (isPartialSelection) {
        setSelectedNoteIds(availableNotes.map(note => note.id)); // Reset to all notes
      }
    } catch (error) {
      if (isRequestCanceled(error)) {
        // stopped on purpose: drop the half-written answer
        if (streamed) setMessages((prev) => prev.slice(0, -1));
        return;
      }
      console.error('Failed to get AI response:', error);
      const detail = error instanceof Error && error.message ? ` (${error.message})` : '';
      const failed: Message = { role: 'assistant', content: `Sorry, I encountered an error${detail}. Please try again.` };
      setMessages((prev) => (streamed ? [...prev.slice(0, -1), failed] : [...prev, failed]));
    } finally {
      if (!signal.aborted) setLoading(false);
    }
  };

  const handleKeyPress = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSend();
    }
  };

  const refreshOllamaStatus = async () => {
    setIsRefreshing(true);
    setOllamaError(null);
    try {
      const status = await getOllamaStatus();
      setOllamaStatus(status);
    } catch (error) {
      console.error('Failed to fetch Ollama status:', error);
      setOllamaError('Failed to fetch Ollama status.');
    } finally {
      setIsRefreshing(false);
    }
  };

  const toggleNoteSelection = (noteId: number) => {
    setSelectedNoteIds((prev) =>
      prev.includes(noteId) ? prev.filter((id) => id !== noteId) : [...prev, noteId]
    );
  };

  const selectAllNotes = () => {
    setSelectedNoteIds(filteredNotes.map((note) => note.id));
  };

  const clearNoteSelection = () => {
    setSelectedNoteIds([]);
  };

  // Filter notes by selected tag
  const filteredNotes = selectedTagFilter
    ? notesInRange.filter((note) => note.tags.includes(selectedTagFilter))
    : notesInRange;

  // Group notes by time period
  const notesByTimeGroup = filteredNotes.reduce((acc, note) => {
    const group = note.time_group || 'older';
    if (!acc[group]) acc[group] = [];
    acc[group].push(note);
    return acc;
  }, {} as Record<string, typeof availableNotes>);

  const timeGroupLabels: Record<string, string> = {
    today: 'Today',
    this_week: 'This Week',
    this_month: 'This Month',
    older: 'Older',
  };


  if (bx) {
    return (
      <AccountChatBubble
        accountId={accountId}
        onClose={onClose}
        messages={messages}
        loading={loading}
        input={input}
        setInput={setInput}
        onSend={() => void handleSend()}
        onClear={() => { chatRequest.cancel(); setLoading(false); setMessages([]); }}
        availableCount={availableNotes.length}
        rangeCount={notesInRange.length}
        filteredNotes={filteredNotes}
        notesByTimeGroup={notesByTimeGroup}
        timeGroupLabels={timeGroupLabels}
        selectedNoteIds={selectedNoteIds}
        onToggleNote={toggleNoteSelection}
        onSelectAll={selectAllNotes}
        onClearSelection={clearNoteSelection}
        availableTags={availableTags}
        selectedTag={selectedTagFilter}
        onSelectTag={setSelectedTagFilter}
        useAllAccounts={useAllAccounts}
        onUseAllAccounts={(v) => { setUseAllAccounts(v); if (v) setSelectedNoteIds([]); }}
        includeArchived={includeArchived}
        onIncludeArchived={setIncludeArchived}
        dateRange={dateRange}
        onDateRange={setDateRange}
        rangeActive={rangeActive}
        rangeHasNoNotes={rangeHasNoNotes}
        connected={!ollamaError}
      />
    );
  }

  return (
    <div className="flex flex-col h-full bg-surface rounded-2xl shadow-apple-lg overflow-hidden">
      {onClose && (
        <div className="flex justify-between items-center p-4 border-b border-apple-gray-200">
          <h3 className="text-lg font-semibold text-apple-gray-900">AI Assistant</h3>
          <button
            onClick={onClose}
            className="p-2 hover:bg-apple-gray-100 rounded-lg transition-colors"
          >
            <X className="w-5 h-5 text-apple-gray-600" />
          </button>
        </div>
      )}

      <div className="flex-1 overflow-y-auto p-6 space-y-4">
        <div className="rounded-lg border border-apple-gray-200 bg-apple-gray-50 px-3 py-2 text-xs text-apple-gray-700">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <span
                className={`h-2 w-2 rounded-full ${
                  ollamaStatus?.connected ? 'bg-success-light0' : 'bg-apple-gray-300'
                }`}
                aria-label={ollamaStatus?.connected ? 'Ollama connected' : 'Ollama disconnected'}
              />
              <span className="text-xs">
                {ollamaStatus?.connected ? 'Connected' : 'Disconnected'}
              </span>
            </div>
            <div className="flex items-center gap-2">
            <PromptSelector application="rag_chat" variant="label" />
            <button
              type="button"
              onClick={refreshOllamaStatus}
              disabled={isRefreshing}
              className="inline-flex items-center gap-1 text-xs text-apple-blue-600 hover:text-apple-blue-700 disabled:opacity-60"
            >
              <RefreshCw className={`h-3 w-3 ${isRefreshing ? 'animate-spin' : ''}`} />
              Refresh
            </button>
            </div>
          </div>
          <div className="mt-2 flex items-center gap-2">
            <span className="text-xs whitespace-nowrap">Chat model:</span>
            <AiModelPill feature="chat" />
          </div>
          {ollamaError && <div className="mt-2 text-xs text-error">{ollamaError}</div>}
        </div>

        {/* Time period */}
        {accountId && (
          <div className="rounded-2xl border border-apple-gray-200 bg-surface px-4 py-3 text-xs">
            <div className="flex items-center justify-between gap-2 mb-2">
              <div className="flex items-center gap-2 font-semibold text-apple-gray-700">
                <Calendar className="w-4 h-4 text-apple-blue-600" />
                <span>Time period</span>
              </div>
              <span className="text-[11px] text-apple-gray-500">
                {useAllAccounts
                  ? 'Applies to the current account only'
                  : `${notesInRange.length} of ${availableNotes.length} notes`}
              </span>
            </div>
            <div className="flex flex-wrap gap-1">
              {CHAT_RANGE_CHIPS.map((chip) => (
                <button
                  key={chip.preset}
                  type="button"
                  title={chip.hint}
                  disabled={useAllAccounts}
                  onClick={() => setDateRange({ preset: chip.preset, start: null, end: null })}
                  className={`px-2 py-1 rounded text-[11px] disabled:opacity-50 ${
                    dateRange.preset === chip.preset
                      ? 'bg-apple-blue-100 text-apple-blue-700'
                      : 'bg-apple-gray-100 text-apple-gray-600 hover:bg-apple-gray-200'
                  }`}
                >
                  {chip.label}
                </button>
              ))}
              <button
                type="button"
                disabled={useAllAccounts}
                onClick={() => setShowRangePicker(true)}
                className={`px-2 py-1 rounded text-[11px] disabled:opacity-50 ${
                  dateRange.preset === 'custom'
                    ? 'bg-apple-blue-100 text-apple-blue-700'
                    : 'bg-apple-gray-100 text-apple-gray-600 hover:bg-apple-gray-200'
                }`}
              >
                {dateRange.preset === 'custom'
                  ? formatDateRangeDisplay('custom', { start: dateRange.start, end: dateRange.end })
                  : 'Custom…'}
              </button>
            </div>
            {rangeHasNoNotes && (
              <div className="mt-2 text-[11px] text-warning-dark">
                No notes in this period. Pick a longer period to ask a question.
              </div>
            )}
          </div>
        )}
        {showRangePicker && (
          <DateRangePicker
            selectedPreset={dateRange.preset === 'custom' ? 'custom' : 'all'}
            customRange={{ start: dateRange.start, end: dateRange.end }}
            onApply={(preset, custom) => setDateRange(rangeFromPickerPreset(preset, custom))}
            onClose={() => setShowRangePicker(false)}
          />
        )}

        {/* Note Filter Panel */}
        {accountId && (
          <div className="rounded-2xl border border-apple-gray-200 bg-surface text-xs">
            <button
              onClick={() => setShowNoteFilter(!showNoteFilter)}
              className="w-full flex items-center justify-between px-4 py-2.5 hover:bg-apple-gray-50 transition-colors"
            >
              <div className="flex items-center gap-2">
                <Filter className="w-4 h-4 text-apple-blue-600" />
                <span className="font-semibold text-apple-gray-700">
                  Note Filter {selectedNoteIds.length > 0 && `(${selectedNoteIds.length} selected)`}
                </span>
              </div>
              {showNoteFilter ? (
                <ChevronUp className="w-4 h-4 text-apple-gray-600" />
              ) : (
                <ChevronDown className="w-4 h-4 text-apple-gray-600" />
              )}
            </button>
            
            {showNoteFilter && (
              <div className="px-4 pb-3 border-t border-apple-gray-200">
                {/* Account scope toggle */}
                <div className="mt-2 mb-3">
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={useAllAccounts}
                      onChange={(e) => {
                        setUseAllAccounts(e.target.checked);
                        if (e.target.checked) {
                          setSelectedNoteIds([]); // Clear note selection when switching to all accounts
                        }
                      }}
                      className="h-3.5 w-3.5 rounded border-apple-gray-300 text-apple-blue-600 focus:ring-apple-blue-500"
                    />
                    <span className="text-[11px] text-apple-gray-700">
                      Search all accounts (not just current account)
                    </span>
                  </label>
                </div>

                {/* Include archived notes toggle */}
                <div className="mt-2 mb-3">
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={includeArchived}
                      onChange={(e) => setIncludeArchived(e.target.checked)}
                      className="h-3.5 w-3.5 rounded border-apple-gray-300 text-apple-blue-600 focus:ring-apple-blue-500"
                    />
                    <span className="text-[11px] text-apple-gray-700">
                      Include archived notes in search
                    </span>
                  </label>
                </div>

                {/* Tag filter */}
                {!useAllAccounts && availableTags.length > 0 && (
                  <div className="mt-2 mb-3">
                    <label className="block text-[11px] text-apple-gray-600 mb-1">
                      Filter by tag:
                    </label>
                    <div className="flex flex-wrap gap-1">
                      <button
                        onClick={() => setSelectedTagFilter('')}
                        className={`px-2 py-1 rounded text-[11px] ${
                          !selectedTagFilter
                            ? 'bg-apple-blue-100 text-apple-blue-700'
                            : 'bg-apple-gray-100 text-apple-gray-600 hover:bg-apple-gray-200'
                        }`}
                      >
                        All
                      </button>
                      {availableTags.map((tag) => (
                        <button
                          key={tag}
                          onClick={() => setSelectedTagFilter(tag)}
                          className={`px-2 py-1 rounded text-[11px] ${
                            selectedTagFilter === tag
                              ? 'bg-apple-blue-100 text-apple-blue-700'
                              : 'bg-apple-gray-100 text-apple-gray-600 hover:bg-apple-gray-200'
                          }`}
                        >
                          {tag}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {/* Note selection only available for single account */}
                {useAllAccounts ? (
                  <div className="text-center py-4 text-xs text-apple-gray-500">
                    Note filtering is disabled when searching all accounts.
                  </div>
                ) : (
                  <>
                    {/* Selection controls */}
                    <div className="flex gap-2 mb-2">
                      <button
                        onClick={selectAllNotes}
                        className="px-2 py-1 text-[11px] text-apple-blue-600 hover:text-apple-blue-700 hover:bg-apple-blue-50 rounded"
                      >
                        Select All ({filteredNotes.length})
                      </button>
                      <button
                        onClick={clearNoteSelection}
                        className="px-2 py-1 text-[11px] text-apple-gray-600 hover:text-apple-gray-700 hover:bg-apple-gray-100 rounded"
                      >
                        Clear
                      </button>
                    </div>

                    {/* Notes list grouped by time */}
                    <div className="max-h-64 overflow-y-auto space-y-2">
                      {availableNotes.length === 0 ? (
                    <div className="text-center py-4 text-xs text-apple-gray-500">
                      No notes with embeddings found for this account.
                      <br />
                      <span className="text-[10px]">Notes need to be saved with embeddings to appear here.</span>
                    </div>
                  ) : filteredNotes.length === 0 ? (
                    <div className="text-center py-4 text-xs text-apple-gray-500">
                      No notes match the selected tag and date filters.
                    </div>
                  ) : (
                    Object.entries(notesByTimeGroup).map(([group, notes]) => (
                      <div key={group}>
                        <div className="text-[10px] font-semibold text-apple-gray-500 uppercase mb-1">
                          {timeGroupLabels[group]}
                        </div>
                        {notes.map((note) => (
                        <label
                          key={note.id}
                          className="flex items-start gap-2 p-2 hover:bg-apple-gray-50 rounded cursor-pointer"
                        >
                          <input
                            type="checkbox"
                            checked={selectedNoteIds.includes(note.id)}
                            onChange={() => toggleNoteSelection(note.id)}
                            className="mt-0.5 h-3.5 w-3.5 rounded border-apple-gray-300 text-apple-blue-600 focus:ring-apple-blue-500"
                          />
                          <div className="flex-1 min-w-0">
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className="text-[11px] font-medium text-apple-gray-900 truncate">
                                {note.title}
                              </span>
                              <span className="text-[10px] text-apple-gray-500 whitespace-nowrap">
                                {new Date(note.created_at).toLocaleDateString()}
                              </span>
                              {note.tags.length > 0 && (
                                <div className="flex flex-wrap gap-1">
                                  {note.tags.map((tag) => (
                                    <span
                                      key={tag}
                                      className="px-1.5 py-0.5 bg-apple-gray-100 text-apple-gray-600 rounded text-[9px]"
                                    >
                                      {tag}
                                    </span>
                                  ))}
                                </div>
                              )}
                            </div>
                          </div>
                        </label>
                          ))}
                        </div>
                      ))
                    )}
                  </div>
                </>
              )}
            </div>
          )}
        </div>
      )}
        {messages.map((message, index) => (
          <div
            key={index}
            className={`flex gap-3 ${
              message.role === 'user' ? 'justify-end' : 'justify-start'
            }`}
          >
            {message.role === 'assistant' && (
              <div className="flex-shrink-0 w-8 h-8 rounded-full bg-apple-blue-100 flex items-center justify-center">
                <Bot className="w-5 h-5 text-apple-blue-600" />
              </div>
            )}
            <div className="max-w-[80%] flex flex-col gap-2">
              <div
                className={`rounded-2xl px-3 py-2 text-xs ${
                  message.role === 'user'
                    ? 'bg-apple-blue-500 text-white'
                    : 'bg-apple-gray-100 text-apple-gray-900'
                }`}
              >
                {message.role === 'assistant' ? (
                  <>
                    {message.debugInfo && !message.debugInfo.has_context && (
                      <div className="mb-2 px-2 py-1 bg-warning-light text-warning-dark text-[11px] rounded border border-warning">
                        ⚠️ No notes found matching your query
                      </div>
                    )}
                    <div className="prose prose-sm max-w-none chat-markdown text-xs">
                      <ReactMarkdown>
                        {message.citations && message.citations.length > 0 ? stripSourcesSection(message.content) : message.content}
                      </ReactMarkdown>
                    </div>
                    {message.citations && message.citations.length > 0 && (
                      <div className="mt-2 pt-2 border-t border-apple-gray-200">
                        <div className="text-[11px] font-semibold text-apple-gray-600 mb-1">Sources</div>
                        <ul className="flex flex-col gap-1">
                          {message.citations.map((citation) => (
                            <li key={citation.note_id}>
                              <a
                                href={citationHref(citation)}
                                title={citationTooltip(citation)}
                                onClick={(event) => {
                                  // Plain click opens the note in this workspace; modified clicks keep the browser default.
                                  if (event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return;
                                  event.preventDefault();
                                  navigate(citationHref(citation));
                                  onClose?.();
                                }}
                                className="flex items-center gap-1.5 rounded-md border border-apple-gray-200 bg-white px-2 py-1 text-[11px] text-apple-blue-700 hover:bg-apple-blue-50"
                              >
                                {citation.is_sensitive ? <Lock className="w-3 h-3 shrink-0 text-apple-gray-500" /> : <FileText className="w-3 h-3 shrink-0" />}
                                <span className="font-medium truncate">{citation.title}</span>
                                <span className="ml-auto pl-2 text-apple-gray-500 whitespace-nowrap">{citationMeta(citation, useAllAccounts)}</span>
                              </a>
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}
                    {message.firstTokenMs !== undefined && (
                      <div className="mt-1 text-[10px] text-apple-gray-400">First words after {(message.firstTokenMs / 1000).toFixed(1)} s</div>
                    )}
                    {message.debugInfo && message.debugInfo.results_count !== undefined && (
                      <div className="mt-2 pt-2 border-t border-apple-gray-200 text-[11px] text-apple-gray-600">
                        📊 {message.debugInfo.results_count} note(s) searched
                        {message.debugInfo.query_type && ` • Type: ${message.debugInfo.query_type}`}
                      </div>
                    )}
                  </>
                ) : (
                  <p className="whitespace-pre-wrap text-xs">{message.content}</p>
                )}
              </div>
            </div>
            {message.role === 'user' && (
              <div className="flex-shrink-0 w-8 h-8 rounded-full bg-apple-gray-200 flex items-center justify-center">
                <User className="w-5 h-5 text-apple-gray-700" />
              </div>
            )}
          </div>
        ))}
        {loading && !messages[messages.length - 1]?.streaming && (
          <div className="flex gap-3 justify-start">
            <div className="flex-shrink-0 w-8 h-8 rounded-full bg-apple-blue-100 flex items-center justify-center">
              <Bot className="w-5 h-5 text-apple-blue-600" />
            </div>
            <div className="bg-apple-gray-100 rounded-2xl px-4 py-3">
              <AiBubbles variant="dots" label="Thinking" />
            </div>
          </div>
        )}
        <div ref={messagesEndRef} />
      </div>

      <div className="border-t border-apple-gray-200 p-3">
        {selectedNoteIds.length > 0 && selectedNoteIds.length < availableNotes.length && (
          <div className="mb-2 px-2 py-1.5 bg-apple-blue-50 text-apple-blue-700 text-xs rounded border border-apple-blue-200">
            🎯 Filtering to {selectedNoteIds.length} selected note{selectedNoteIds.length !== 1 ? 's' : ''}{' '}
            {rangeActive ? '(time period stays until you change it)' : '(will reset to all after query)'}
          </div>
        )}
        <div className="flex gap-2">
          <input
            type="text"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyPress={handleKeyPress}
            placeholder="Ask me anything about your notes..."
            className="flex-1 input text-sm py-2"
            disabled={loading}
          />
          <button
            onClick={handleSend}
            disabled={loading || !input.trim() || rangeHasNoNotes}
            className="btn btn-primary px-4 py-2"
          >
            <Send className="w-4 h-4" />
          </button>
        </div>
      </div>
    </div>
  );
}

export default AIChat;
