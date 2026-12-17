/**
 * AIChat Component
 * ================
 * 
 * AI chat interface for querying notes using natural language. This component holds the state and the
 * requests; AccountChatBubble.tsx draws the panel (model chosen by the `chat` feature route).
 * 
 * Features:
 *   - Natural language queries about account notes
 *   - Model selection (persisted to SQLite via user preferences)
 *   - Ollama connection check (shown as connected / not connected)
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
 *   - ollamaError: set when the Ollama status cannot be read
 *   - milvusTitles: Note titles in current Milvus context
 *   - messages: Chat history (not persisted)
 * 
 * Chat Flow:
 *   1. User enters message
 *   2. POST /api/ai/chat with message, account_id, model
 *   3. Backend: QueryService classifies query → Milvus search → Ollama chat
 *   4. Response rendered by AccountChatBubble
 * 
 * Related Files:
 *   - backend/app/api/ai.py: Chat endpoint
 *   - backend/app/services/query_service.py: Query classification
 *   - backend/app/services/ollama_service.py: Ollama API client
 *   - src/services/api.ts: chat(), getOllamaStatus(), getUserPreferences()
 */
import { useState, useEffect, useMemo, useRef } from 'react';
import { chatStream, getOllamaStatus, listAccountNotes } from '../../services/api';
import { useCancelableRequest } from '../../hooks/useCancelableRequest';
import { isAiStopped } from '../../utils/ai/aiStop';
import {
  ALL_TIME,
  filterNotesByRange,
  isRangeActive,
} from '../../utils/ai/chatDateRange';
import type { ChatDateRange } from '../../utils/ai/chatDateRange';
import type { ChatCitation } from '../../utils/ai/citations';
import { useEscapeClose } from '../../hooks/useDialogClose';
import AccountChatBubble from './AccountChatBubble';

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
  const [messages, setMessages] = useState<Message[]>([]);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [ollamaError, setOllamaError] = useState<string | null>(null);
  const [useAllAccounts, setUseAllAccounts] = useState(false);
  const [includeArchived, setIncludeArchived] = useState(false);
  const chatRequest = useCancelableRequest(); // closing the chat or asking again stops the running answer
  const undoQuestion = useRef<(() => void) | null>(null);
  
  // Note filtering state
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
    // A stop puts the chat back to before the question: the question returns to the input field.
    undoQuestion.current = () => {
      undoQuestion.current = null;
      setMessages((prev) => {
        const next = prev.slice();
        if (next[next.length - 1]?.role === 'assistant' && next[next.length - 1]?.streaming) next.pop();
        if (next[next.length - 1]?.role === 'user' && next[next.length - 1]?.content === userMessage) next.pop();
        return next;
      });
      setInput((current) => current || userMessage);
      setLoading(false);
    };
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
      if (isAiStopped(error)) {
        // stopped from the AI indicator: same as the Stop button here; an aborted request was already put back
        if (!signal.aborted) undoQuestion.current?.();
        return;
      }
      console.error('Failed to get AI response:', error);
      const detail = error instanceof Error && error.message ? ` (${error.message})` : '';
      const failed: Message = { role: 'assistant', content: `Sorry, I encountered an error${detail}. Please try again.` };
      setMessages((prev) => (streamed ? [...prev.slice(0, -1), failed] : [...prev, failed]));
    } finally {
      if (!signal.aborted) { undoQuestion.current = null; setLoading(false); }
    }
  };
  const handleStop = () => {
    if (!loading) return;
    chatRequest.stop();
    undoQuestion.current?.();
  };

  const refreshOllamaStatus = async () => {
    setOllamaError(null);
    try {
      await getOllamaStatus();
    } catch (error) {
      console.error('Failed to fetch Ollama status:', error);
      setOllamaError('Failed to fetch Ollama status.');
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


  return (
    <AccountChatBubble
      accountId={accountId}
      onClose={onClose}
      messages={messages}
      loading={loading}
      input={input}
      setInput={setInput}
      onSend={() => void handleSend()}
      onStop={handleStop}
      onClear={() => { undoQuestion.current = null; chatRequest.cancel(); setLoading(false); setMessages([]); }}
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

export default AIChat;
