/**
 * AgentChat
 * =========
 * Always-visible chat for the whole app (when the feature flag `agent_chat` is on): a translucent tab on the
 * right edge opens a drawer in the style of the AI Summary box. The drawer shows whether the MCP tools are
 * connected (green bubble), lets the user pick a provider/model, grows through three sizes and shows every
 * tool step the agent takes. Creating or changing a note or activity always waits for a click on the
 * confirmation card. External e-mail addresses in a note or activity to create are offered as customer contacts
 * (tick to add and link). Chats are kept in the browser's localStorage (history view); no AI/sparkle icons by design.
 *
 * Backend: POST /api/agent/chat/stream, the transcript travels with the client.
 * Providers (local Ollama, Claude and ChatGPT-style models through their APIs, Bob Shell) and the system prompt are
 * edited in the settings view of this drawer.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { AlertTriangle, ArrowUp, ChevronsRight, Eraser, FileText, History, Loader2, Maximize2, Mic, Minimize2, Settings, Square, SquarePen, Trash2, X } from 'lucide-react';
import { useLayoutContext } from '../../contexts/LayoutContext';
import AiBubbles from '../common/AiBubbles';
import {
  agentChat, getAgentStatus, setAgentSystemPrompt, stopAgentChat,
} from '../../services/api/agent.api';
import type {
  AgentPending, AgentStatus, AgentStep, AgentTranscriptItem, CustomerCandidate,
} from '../../services/api/agent.api';
import { HISTORY_KEY, dateTimeLabel, groupByDay, loadHistory, newConversation, remove, saveHistory, upsert, whenLabel } from '../../utils/agent/agentHistory';
import type { Conversation, Entry } from '../../utils/agent/agentHistory';
import { useVoiceInput } from '../../hooks/useVoiceInput';
import { formatDuration } from '../notes/voiceUtils';
import { SIZE_WIDTH, appendDictation, buildNameIndex, modelHint, nextSize, parseResult, toolCountLabel } from '../../utils/agent/agentFormat';
import { DateRangePicker, formatDateRangeDisplay } from '../common/DateRangePicker';
import { ALL_TIME, CHAT_RANGE_CHIPS, rangeFromPickerPreset, resolveChatRange } from '../../utils/ai/chatDateRange';
import type { ChatDateRange } from '../../utils/ai/chatDateRange';
import { Calendar, ChevronDown, ChevronUp } from 'lucide-react';
import { listAccountNotes } from '../../services/api/ai-chat.api';
import { filterNotesByRange } from '../../utils/ai/chatDateRange';
import { CopyButton, Markdown, Sources, StepGroup } from './AgentParts';
import AgentConfirm from './AgentConfirm';
import ModelMenu from './ModelMenu';
import AgentTools from './AgentTools';
import AgentProvidersPanel, { AGENT_PROVIDERS_CHANGED } from './AgentProvidersPanel';
import type { AgentSize } from '../../utils/agent/agentFormat';
import { useActiveNote, withNoteContext, type ActiveNote } from '../../utils/agent/activeNote';
import VoiceLanguageMenu from './VoiceLanguageMenu';
import IncludePrivateChip from '../common/IncludePrivateChip';
import { useIncludePrivate } from '../../hooks/useIncludePrivate';
import { useDraggableFab } from './useDraggableFab';
import { ACCOUNT_NAME_CLASS } from '../../utils/account/accountMask';
import { DATA_CHANGED_EVENT, dataChangeFromSteps } from '../../utils/agent/dataChanged';
import { getString, setString, appStorage } from '../../utils/storage';

const SIZE_KEY = 'bublex.agent.size';
const OPEN_KEY = 'bublex.agent.open';
const SELECTION_KEY = 'bublex.agent.provider';

const SUGGESTIONS: { title: string; hint: string; prompt: string }[] = [
  { title: 'What needs my attention?', hint: 'Overdue and due this week', prompt: 'What is overdue or due this week?' },
  { title: 'Catch me up on an account', hint: 'Latest notes, people, open activities', prompt: 'Give me an overview of account ' },
  { title: 'Create an activity', hint: 'With a due date and an account', prompt: 'Create an activity on account ' },
  { title: 'Write down a call', hint: 'New note with people and customers', prompt: 'Create a note on account ' },
];

/** Starter questions of the Account Bubbler: the daily work on one account, phrased for "this account" (the name stays out of the input, so masking does not blur it). */
const accountSuggestions = (): { title: string; hint: string; prompt: string }[] => [
  { title: 'What is open this week?', hint: 'Activities due or overdue', prompt: `What is open this week for this account? Group it by due date and owner.` },
  { title: 'Opportunity status', hint: 'Stage, amount, last check', prompt: `Show me the state of the opportunities of this account: stage, amount, when each was last checked and what the next step is.` },
  { title: 'Catch me up', hint: 'What happened in the chosen period', prompt: `Catch me up on this account: what happened in the chosen period, what was decided, what is still open?` },
  { title: 'Prepare my next meeting', hint: 'Context, people, open points, questions', prompt: `Prepare my next meeting with this account: latest situation, who is involved, open points and three questions I should ask.` },
  { title: 'Who is who?', hint: 'Team and customer contacts', prompt: `Who is on the team of this account and who are the customer contacts? Note roles and what each person works on.` },
  { title: 'Risks and blockers', hint: 'What could slow this account down', prompt: `What are the risks and blockers on this account, judging by the notes and open activities?` },
  { title: 'Write a follow-up', hint: 'Draft e-mail from the last notes', prompt: `Draft a short follow-up e-mail to the customer of this account based on the latest meeting note.` },
  { title: 'Create an activity', hint: 'With a due date', prompt: `Create an activity on this account: ` },
];

interface AgentChatProps {
  /** Account Bubbler: the chat is about this one account only (the backend pins every tool call to it). */
  accountId?: number;
  accountName?: string;
  onClose?: () => void;
}

export default function AgentChat({ accountId, accountName, onClose }: AgentChatProps = {}) {
  const acct = accountId !== undefined;
  const bx = useLayoutContext().layout === 'bubble';  // Bubble layout: the panel of the mockup (#bubbler), see styles/bubble/assistant.css
  // Bubble layout: the round launcher can be dragged anywhere along the right edge (place is remembered)
  const fab = useDraggableFab(bx && !acct);
  const [status, setStatus] = useState<AgentStatus | null>(null);
  const sizeKey = acct ? 'bublex.agent.account.size' : SIZE_KEY;
  const historyKey = acct ? `${HISTORY_KEY}.account.${accountId}` : HISTORY_KEY;
  const [open, setOpen] = useState(() => acct || appStorage.getItem(OPEN_KEY) === '1');
  const [size, setSize] = useState<AgentSize>(() => (appStorage.getItem(sizeKey) as AgentSize) || 'compact');
  const [view, setView] = useState<'chat' | 'settings' | 'history'>('chat');
  const [history, setHistory] = useState<Conversation[]>(() => loadHistory(appStorage, historyKey));
  const [conversationId, setConversationId] = useState<string>(() => newConversation().id);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const [candidates, setCandidates] = useState<CustomerCandidate[]>([]);
  const [ticked, setTicked] = useState<Record<string, boolean>>({});
  const [selection, setSelection] = useState<string>(() => appStorage.getItem(SELECTION_KEY) || '');
  const [entries, setEntries] = useState<Entry[]>([]);
  const [transcript, setTranscript] = useState<AgentTranscriptItem[]>([]);
  const [pending, setPending] = useState<AgentPending[] | null>(null);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  // Account Bubbler: the time period the questions are about (the same chips as the older account chat)
  const [dateRange, setDateRange] = useState<ChatDateRange>(ALL_TIME);
  const [showPicker, setShowPicker] = useState(false);
  const [acctNotes, setAcctNotes] = useState<{ created_at: string; due_date?: string | null }[] | null>(null);
  // Collapse to the top bar (only offered while both Bubblers are open, so the other one gets the space)
  const [collapsed, setCollapsed] = useState(false);
  const [bothOpen, setBothOpen] = useState(false);
  useEffect(() => {
    const root = document.documentElement;
    const read = () => setBothOpen(root.dataset.acctOpen === '1' && root.dataset.bubblerOpen !== undefined);
    read();
    const mo = new MutationObserver(read);
    mo.observe(root, { attributes: true, attributeFilter: ['data-acct-open', 'data-bubbler-open'] });
    return () => mo.disconnect();
  }, []);
  useEffect(() => {
    const root = document.documentElement;
    const key = acct ? 'acctMin' : 'bubblerMin';
    if (open && collapsed && bothOpen) root.dataset[key] = '1'; else delete root.dataset[key];
    return () => { delete root.dataset[key]; };
  }, [open, collapsed, bothOpen, acct]);
  useEffect(() => {
    if (!acct) return;
    let alive = true;
    listAccountNotes(accountId!, false).then((d) => { if (alive) setAcctNotes(d.notes as { created_at: string; due_date?: string | null }[]); }).catch(() => { if (alive) setAcctNotes([]); });
    return () => { alive = false; };
  }, [acct, accountId]);
  const [stopping, setStopping] = useState(false);
  const [liveSteps, setLiveSteps] = useState<AgentStep[]>([]);
  const activeRun = useRef<{ controller: AbortController; id?: string; stopping: boolean } | null>(null);
  // Cross-account questions may use personal accounts only while this is on (kept for this browser session)
  const [includePrivate, setIncludePrivate] = useIncludePrivate('bubbler');
  // "Bubble with this note?": the note open on screen, the one attached to this chat, and a note the user said no to.
  const activeNote = useActiveNote();
  const [noteCtx, setNoteCtx] = useState<ActiveNote | null>(null);
  const [declinedNote, setDeclinedNote] = useState<number | null>(null);
  const ctxSentRef = useRef(false);
  const endRef = useRef<HTMLDivElement>(null);
  const createdRef = useRef<number>(Date.now());
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const [filterText, setFilterText] = useState('');
  const [voiceLanguage, setVoiceLanguage] = useState<string>(() => getString('bublex.agent.voiceLang') || '');
  const voice = useVoiceInput((text) => { setInput((cur) => appendDictation(cur, text)); window.setTimeout(() => inputRef.current?.focus(), 0); }, voiceLanguage);

  // A failed check (backend busy or restarting) keeps the last known status, so the Bubbler and an open chat
  // never vanish; the dot turns grey until the next check answers.
  const [unreachable, setUnreachable] = useState(false);
  const refresh = useCallback(async () => {
    try {
      setStatus(await getAgentStatus());
      setUnreachable(false);
    } catch {
      setUnreachable(true);
    }
  }, []);
  // Providers can also be changed in Settings > AI & prompts
  useEffect(() => {
    const onProviders = () => { void refresh(); };
    window.addEventListener(AGENT_PROVIDERS_CHANGED, onProviders);
    return () => window.removeEventListener(AGENT_PROVIDERS_CHANGED, onProviders);
  }, [refresh]);

  useEffect(() => { void refresh(); }, [refresh]);
  // Every 30 s; every 5 s while the backend does not answer, so the button comes back quickly after a restart
  const retryFast = unreachable || status === null;
  useEffect(() => {
    const timer = window.setInterval(refresh, retryFast ? 5000 : 30000);
    return () => window.clearInterval(timer);
  }, [refresh, retryFast]);

  // Open Account Bubbler: tell My AI Bubbler, which then shrinks to compact and returns to its size afterwards
  useEffect(() => {
    if (!acct) return undefined;
    document.documentElement.dataset.acctOpen = '1';
    window.dispatchEvent(new CustomEvent('bublex:account-bubbler', { detail: { open: true } }));
    return () => { delete document.documentElement.dataset.acctOpen; window.dispatchEvent(new CustomEvent('bublex:account-bubbler', { detail: { open: false } })); };
  }, [acct]);
  const sizeBeforeAcct = useRef<AgentSize | null>(null);
  useEffect(() => {
    if (acct) return undefined;
    const onAcct = (e: Event) => {
      const isOpen = !!(e as CustomEvent<{ open: boolean }>).detail?.open;
      if (isOpen) setSize((cur) => { if (cur !== 'compact') sizeBeforeAcct.current = cur; return 'compact'; });
      else if (sizeBeforeAcct.current) { const back = sizeBeforeAcct.current; sizeBeforeAcct.current = null; setSize(back); }
    };
    window.addEventListener('bublex:account-bubbler', onAcct);
    return () => window.removeEventListener('bublex:account-bubbler', onAcct);
  }, [acct]);
  useEffect(() => { if (!acct) appStorage.setItem(OPEN_KEY, open ? '1' : '0'); }, [open, acct]);
  // The Account Bubbler moves left of My AI Bubbler while that one is open (styles/bubble/account-bubbler.css)
  useEffect(() => {
    if (acct) return undefined;
    const root = document.documentElement;
    if (open) root.dataset.bubblerOpen = size; else delete root.dataset.bubblerOpen;
    return () => { delete root.dataset.bubblerOpen; };
  }, [open, size, acct]);
  useEffect(() => { appStorage.setItem(sizeKey, size); }, [size, sizeKey]);
  useEffect(() => { appStorage.setItem(SELECTION_KEY, selection); }, [selection]);
  useEffect(() => { setString('bublex.agent.voiceLang', voiceLanguage); }, [voiceLanguage]);
  useEffect(() => { endRef.current?.scrollIntoView({ behavior: 'smooth' }); }, [entries, busy, pending, liveSteps, open, view]);
  useEffect(() => () => activeRun.current?.controller.abort(), []);
  useEffect(() => {
    const el = inputRef.current;
    if (el) { el.style.height = 'auto'; el.style.height = `${Math.min(el.scrollHeight, 160)}px`; }
  }, [input, open, view]);
  useEffect(() => { if (open && view === 'chat') inputRef.current?.focus(); }, [open, view, pending]);

  // Keep this conversation in the browser's localStorage (history list), updated whenever it changes.
  useEffect(() => {
    if (entries.length === 0) return;
    setHistory((prev) => {
      const next = upsert(prev, { id: conversationId, title: '', createdAt: createdRef.current, updatedAt: 0, entries, transcript, pending, candidates });
      saveHistory(next, appStorage, historyKey);
      return next;
    });
  }, [entries, transcript, pending, candidates, conversationId, historyKey]);

  // "provider-id|model" so one provider can offer several models (local Ollama: every installed model)
  const options = status
    ? [
        ...(status.local.models.length ? status.local.models : [status.local.model]).map((m) => ({
          value: `${status.local.id}|${m}`, label: `Local · ${m}`, external: false, hint: modelHint(m),
        })),
        ...status.providers.map((p) => ({ value: `${p.id}|${p.model}`, label: p.kind === 'bob' ? `${p.name} (Bob Shell)` : `${p.name} · ${p.model}`, external: true, hint: null as string | null })),
      ]
    : [];
  const current = options.find((o) => o.value === selection) ?? options.find((o) => o.value.endsWith(`|${status?.local.model}`)) ?? options[0];
  const [providerId, model] = (current?.value ?? '|').split('|');

  const apply = (result: Awaited<ReturnType<typeof agentChat>>) => {
    setTranscript(result.transcript);
    const next: Entry[] = [];
    if (result.steps.length) next.push({ kind: 'steps', steps: result.steps });
    if (result.error) next.push({ kind: 'error', text: result.error });
    if (result.answer) next.push(result.status === 'stopped' ? { kind: 'notice', text: result.answer }
      : { kind: 'assistant', text: result.answer, model: result.provider.model, external: result.provider.external });
    setEntries((prev) => [...prev, ...next]);
    setPending(result.status === 'needs_confirmation' ? result.pending ?? [] : null);
    const found = result.status === 'needs_confirmation' ? result.customer_candidates ?? [] : [];
    setCandidates(found);
    setTicked(Object.fromEntries(found.map((c) => [c.email, true])));
  };

  const stop = async (run: NonNullable<typeof activeRun.current>) => {
    if (!run.id) return;
    try {
      await stopAgentChat(run.id);
    } catch (e) {
      if (activeRun.current !== run) return;
      run.stopping = false;
      setStopping(false);
      setEntries((prev) => [...prev, { kind: 'error', text: e instanceof Error ? e.message : 'Could not stop the chat.' }]);
    }
  };

  const send = async (base: AgentTranscriptItem[], approved?: boolean, customers?: CustomerCandidate[]) => {
    const run = { controller: new AbortController(), id: undefined as string | undefined, stopping: false };
    activeRun.current = run;
    setBusy(true);
    setLiveSteps([]);
    setTranscript(base);
    const observed: AgentStep[] = [];
    try {
      apply(await agentChat({ provider_id: providerId, model, transcript: base, approved, customers, include_private: acct ? false : includePrivate, account_id: accountId },
        run.controller.signal, (event) => {
          if (event.type === 'ready') {
            run.id = event.run_id;
            if (run.stopping) void stop(run);
          }
          if (event.type !== 'step') return;
          observed[event.index] = event.step;
          setLiveSteps([...observed]);
          const change = dataChangeFromSteps([event.step]);
          if (change) window.dispatchEvent(new CustomEvent(DATA_CHANGED_EVENT, { detail: change }));
        }));
    } catch (e: unknown) {
      if (run.controller.signal.aborted) return;
      const completed = observed.map((step) => step.running ? { ...step, running: false, result: 'No result was received.' } : step);
      setEntries((prev) => [...prev, ...(completed.length ? [{ kind: 'steps' as const, steps: completed }] : []),
        { kind: 'error', text: e instanceof Error ? e.message : 'The request failed' }]);
      // The server may have committed some of the approved calls before the connection was lost.
      if (approved !== undefined) setTranscript((items) => {
        const lastUser = items.map((item) => item.role).lastIndexOf('user');
        return [...items.slice(0, lastUser + 1), { role: 'assistant', content: 'The connection ended while processing the change. Verify the current Bublex data before trying it again.' }];
      });
    } finally {
      activeRun.current = null;
      setLiveSteps([]);
      setStopping(false);
      setBusy(false);
    }
  };

  const submit = async (text: string) => {
    const message = text.trim();
    if (!message || activeRun.current || pending) return;
    setInput('');
    setEntries((prev) => [...prev, { kind: 'user', text: message }]);
    // The attached note goes in front of the first question only; the model keeps it from the transcript.
    const base = noteCtx && !ctxSentRef.current ? withNoteContext(message, noteCtx) : message;
    const bounds = acct ? resolveChatRange(dateRange) : null;
    const content = bounds
      ? `[Period: ${bounds.from.toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric' })} to ${bounds.to.toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric' })}. Only use notes, meetings and activities dated in this period, and say so when nothing falls in it.]\n\n${base}`
      : base;
    if (noteCtx) ctxSentRef.current = true;
    await send([...transcript, { role: 'user', content }]);
  };

  const decide = async (approved: boolean) => {
    if (activeRun.current) return;
    const chosen = approved ? candidates.filter((c) => ticked[c.email]) : [];
    setPending(null);
    setCandidates([]);
    await send(transcript, approved, chosen);
  };

  // `bublex:ask` (Home board, Ask card): open the panel with a text, and send it when `send` is true.
  const submitRef = useRef(submit);
  submitRef.current = submit;
  useEffect(() => {
    const onAsk = (e: Event) => {
      if (acct) return;
      const { text, send: autoSend } = (e as CustomEvent<{ text?: string; send?: boolean }>).detail ?? {};
      if (!text) return;
      setOpen(true); setView('chat');
      if (autoSend) void submitRef.current(text); else setInput(text);
    };
    window.addEventListener('bublex:ask', onAsk);
    return () => window.removeEventListener('bublex:ask', onAsk);
  }, []);

  const clearContext = () => {
    setNoteCtx(null); setDeclinedNote(null); ctxSentRef.current = false;
    setTranscript([]); setPending(null); setCandidates([]); setTicked({}); setInput('');
  };

  const reset = () => {
    clearContext();
    setEntries([]);
    const fresh = newConversation();
    setConversationId(fresh.id);
    createdRef.current = fresh.createdAt ?? Date.now();
    setView('chat');
  };

  // Clear: the model forgets the chat and the window is emptied. The conversation stays in the history list.
  const clearCurrentContext = () => { reset(); };

  const openConversation = (c: Conversation) => {
    setNoteCtx(null); ctxSentRef.current = true;
    setConversationId(c.id); createdRef.current = c.createdAt ?? c.updatedAt; setEntries(c.entries); setTranscript(c.transcript); setPending(c.pending);
    setCandidates(c.candidates ?? []); setTicked(Object.fromEntries((c.candidates ?? []).map((x) => [x.email, true]))); setInput(''); setView('chat');
  };

  if (!status?.enabled) return null;
  const connected = !unreachable && status.mcp_connected && (current?.external || status.local.connected);
  const toolsInUse = current?.external ? status.tool_counts.external : status.tool_counts.local;
  const names = buildNameIndex(entries.flatMap((e) => (e.kind === 'steps' ? e.steps.map((st) => parseResult(st.result)) : [])).filter((v) => v !== null));
  const visibleHistory = filterText.trim()
    ? history.filter((c) => c.title.toLowerCase().includes(filterText.trim().toLowerCase()))
    : history;
  const iconBtn = 'rounded-lg p-2 text-white/90 transition-colors hover:bg-white/20 hover:text-white';

  return (
    <>
      {!open && !acct && (
        <button
          {...fab.props}
          onClick={(e) => { if (fab.shouldClick(e)) setOpen(true); }}
          aria-label="Open My AI Bubbler"
          title={bx ? 'My AI Bubbler · drag up or down to move it (Alt+↑/↓), double-click to put it back' : 'My AI Bubbler'}
          className="bx-fab group fixed right-0 top-1/2 z-40 flex -translate-y-1/2 flex-col items-center gap-2.5 rounded-l-2xl border border-r-0 border-orange-500 bg-gradient-to-b from-[#FF8A3D] to-[#FF5A4F] px-2 py-4 text-white shadow-lg transition-all hover:brightness-110 hover:px-3"
        >
          <span className="text-[11px] font-semibold tracking-[0.12em] [writing-mode:vertical-rl]">MY AI BUBBLER</span>
          <span className="relative flex h-2.5 w-2.5">
            {connected && <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-60" />}
            <span className={`relative inline-flex h-2.5 w-2.5 rounded-full ${connected ? 'bg-emerald-500' : 'bg-apple-gray-300'}`} />
          </span>
        </button>
      )}

      {bx && open && !acct && (
        <button {...fab.props} onClick={(e) => { if (fab.shouldClick(e)) setOpen(false); }} aria-label="Close My AI Bubbler" title="Close My AI Bubbler · drag to move it" className="bx-fab is-open">
          <span className="relative flex h-2.5 w-2.5"><span className={`relative inline-flex h-2.5 w-2.5 rounded-full ${connected ? 'bg-emerald-500' : 'bg-apple-gray-300'}`} /></span>
        </button>
      )}

      {open && (
        <aside data-size={size} className={bx ? `bx-bubbler${acct ? ' bx-acct' : ''}${collapsed && bothOpen ? ' is-min' : ''}` : `fixed bottom-3 right-3 top-3 z-50 flex max-w-full flex-col overflow-hidden rounded-2xl border border-apple-gray-200 bg-surface shadow-2xl ring-1 ring-black/5 transition-[width] duration-200 ${SIZE_WIDTH[size]}`}>
          {bx ? (
            <header className="bx-bh">
              <svg width="26" height="26" viewBox="0 0 40 40" aria-hidden="true" className="bx-mark"><circle cx="17" cy="21" r="14" className="bx-mark-a" /><circle cx="29.5" cy="9.5" r="6.5" className="bx-mark-b" /><circle cx="12" cy="17" r="3.2" fill="#fff" /></svg>
              <h3 className="bx-title" title={acct ? `Every question in this chat is about ${accountName || 'this account'} only` : undefined}>
                {acct ? <><span className={`bx-acct-name ${ACCOUNT_NAME_CLASS}`}>{accountName || 'Account'}</span> Bubbler</> : 'My AI Bubbler'}
              </h3>
              <span
                className={`bx-pill ${connected ? 'is-on' : ''}`}
                title={connected ? (current?.external ? `The Bublex MCP server has ${status.mcp_tool_total} tools. ${current.label.split(' (')[0].split(' · ')[0]} uses ${toolsInUse} of them, with no limit; change the selection in the settings. Anything that changes data asks first.` : `The Bublex MCP server has ${status.mcp_tool_total} tools. The local model uses the ${toolsInUse} you selected (at most ${status.max_tools}); change them in the settings. Anything that changes data asks first.`) : 'Not connected: check Ollama or the provider'}
              >
                {connected ? (bothOpen ? `${toolsInUse}` : `${status.mcp_tool_total} tools`) : (bothOpen ? '!' : 'Not connected')}
              </span>
              <span className="bx-spacer" />
              <button onClick={() => setView(view === 'history' ? 'chat' : 'history')} className={`bx-ic ${view === 'history' ? 'is-on' : ''}`} title="Chat history" aria-label="History"><History className="h-4 w-4" /></button>
              <button onClick={reset} disabled={busy} className="bx-ic disabled:opacity-40" title="New chat" aria-label="New chat"><SquarePen className="h-4 w-4" /></button>
              <button onClick={() => setView(view === 'settings' ? 'chat' : 'settings')} className={`bx-ic ${view === 'settings' ? 'is-on' : ''}`} title="Models, tools and system prompt" aria-label="Settings"><Settings className="h-4 w-4" /></button>
              <button onClick={() => setSize(nextSize(size))} className="bx-ic" title={`Size: ${size} (click to change)`} aria-label="Change size">
                {size === 'full' ? <Minimize2 className="h-4 w-4" /> : <Maximize2 className="h-4 w-4" />}
              </button>
              {bothOpen && (
                <button onClick={() => setCollapsed(!collapsed)} className="bx-ic" title={collapsed ? 'Expand' : 'Reduce to the top bar'} aria-label={collapsed ? 'Expand' : 'Reduce to the top bar'}>
                  {collapsed ? <ChevronDown className="h-4 w-4" /> : <ChevronUp className="h-4 w-4" />}
                </button>
              )}
              <button onClick={() => (acct ? onClose?.() : setOpen(false))} className="bx-ic" title="Close" aria-label="Close"><X className="h-4 w-4" /></button>
            </header>
          ) : (
          <header className="flex items-center gap-1 bg-gradient-to-r from-[#FF8A3D] to-[#FF5A4F] px-4 py-3 text-white">
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2.5">
                <img src="/favicon.png" alt="" className="h-5 w-5 rounded-md" />
                <h3 className="text-[15px] font-semibold tracking-tight text-white">AI Bubbler</h3>
                <span
                  className={`inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-medium ${connected ? 'bg-white/90 text-emerald-700' : 'bg-white/80 text-apple-gray-600'}`}
                  title={connected ? (current?.external ? `The Bublex MCP server has ${status.mcp_tool_total} tools. ${current.label.split(' (')[0].split(' · ')[0]} uses ${toolsInUse} of them, with no limit; change the selection in the settings. Anything that changes data asks first.` : `The Bublex MCP server has ${status.mcp_tool_total} tools. The local model uses the ${toolsInUse} you selected (at most ${status.max_tools}); change them in the settings. Anything that changes data asks first.`) : 'Not connected: check Ollama or the provider'}
                >
                  <span className={`h-1.5 w-1.5 rounded-full ${connected ? 'bg-emerald-500' : 'bg-apple-gray-400'}`} />
                  {connected ? (size === 'compact' ? 'MCP connected' : `MCP connected · ${toolCountLabel(toolsInUse, status.mcp_tool_total)}`) : 'Not connected'}
                </span>
              </div>
            </div>
            <button onClick={reset} disabled={busy} className={`${iconBtn} disabled:opacity-40`} title="New chat" aria-label="New chat"><SquarePen className="h-4 w-4" /></button>
            <button onClick={clearCurrentContext} disabled={busy || (transcript.length === 0 && entries.length === 0)} className={`${iconBtn} disabled:opacity-40`} title="Clear the chat (it stays in the history)" aria-label="Clear chat context"><Eraser className="h-4 w-4" /></button>
            <button onClick={() => setView(view === 'history' ? 'chat' : 'history')} className={`${iconBtn} ${view === 'history' ? 'bg-white/25 !text-white' : ''}`} title="Chat history" aria-label="History"><History className="h-4 w-4" /></button>
            <button onClick={() => setView(view === 'settings' ? 'chat' : 'settings')} className={`${iconBtn} ${view === 'settings' ? 'bg-white/25 !text-white' : ''}`} title="Models, tools and system prompt" aria-label="Settings"><Settings className="h-4 w-4" /></button>
            <button onClick={() => setSize(nextSize(size))} className={iconBtn} title={`Size: ${size} (click to change)`} aria-label="Change size">
              {size === 'full' ? <Minimize2 className="h-4 w-4" /> : <Maximize2 className="h-4 w-4" />}
            </button>
            <button onClick={() => setOpen(false)} className={iconBtn} title="Collapse to the edge" aria-label="Close"><ChevronsRight className="h-4 w-4" /></button>
          </header>
          )}

          {view === 'settings' ? (
            <SettingsView status={status} onChanged={refresh} onBack={() => setView('chat')} />
          ) : view === 'history' ? (
            <div className="bx-history flex min-h-0 flex-1 flex-col">
              <div className="space-y-2 px-4 pb-2 pt-4">
                <div className="flex items-baseline justify-between">
                  <h4 className="text-sm font-semibold text-apple-gray-900">Chat history</h4>
                  <span className="text-[11px] text-apple-gray-400">Stored in this browser only</span>
                </div>
                {history.length > 3 && (
                  <input value={filterText} onChange={(e) => setFilterText(e.target.value)} placeholder="Search chats…" className="w-full rounded-lg border border-apple-gray-200 bg-apple-gray-50 px-3 py-1.5 text-xs focus:border-orange-400 focus:bg-surface focus:outline-none" />
                )}
              </div>
              <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-4">
                {history.length === 0 && (
                  <div className="mt-10 text-center">
                    <p className="text-sm font-medium text-apple-gray-800">No earlier chats yet</p>
                    <p className="mt-1 text-xs text-apple-gray-500">Your conversations are kept here, in this browser.</p>
                  </div>
                )}
                {groupByDay(visibleHistory).map((group) => (
                  <div key={group.label} className="mb-3">
                    <div className="sticky top-0 z-10 bg-surface/95 py-1 text-[10px] font-semibold uppercase tracking-wider text-apple-gray-400 backdrop-blur">{group.label}</div>
                    <ul className="space-y-1.5">
                      {group.items.map((c) => (
                        <li key={c.id} className={`bx-hist-item rounded-xl border px-3 py-2.5 transition-colors ${c.id === conversationId ? 'border-orange-300 bg-orange-50' : 'border-apple-gray-200 hover:border-apple-gray-300 hover:bg-apple-gray-50'}`}>
                          <div className="flex items-start gap-2">
                            <button className="min-w-0 flex-1 text-left disabled:opacity-40" disabled={busy} onClick={() => openConversation(c)}>
                              <div className="truncate text-[13px] font-medium text-apple-gray-900">{c.title}</div>
                              <div className="mt-0.5 text-[11px] text-apple-gray-500">{whenLabel(c.updatedAt)} · {c.entries.filter((e) => e.kind === 'user').length} {c.entries.filter((e) => e.kind === 'user').length === 1 ? 'message' : 'messages'}</div>
                              <div className="text-[10px] text-apple-gray-400">Created {dateTimeLabel(c.createdAt ?? c.updatedAt)} · Updated {dateTimeLabel(c.updatedAt)}</div>
                            </button>
                            {confirmDelete === c.id ? (
                              <span className="flex shrink-0 items-center gap-1 text-[11px]">
                                <button disabled={busy && c.id === conversationId} className="rounded-md bg-red-600 px-2 py-1 font-medium text-white hover:bg-red-700 disabled:opacity-40" onClick={() => { const next = remove(history, c.id); setHistory(next); saveHistory(next); setConfirmDelete(null); if (c.id === conversationId) reset(); }}>Delete</button>
                                <button className="rounded-md border border-apple-gray-200 px-2 py-1 text-apple-gray-700 hover:bg-apple-gray-50" onClick={() => setConfirmDelete(null)}>Keep</button>
                              </span>
                            ) : (
                              <button aria-label={`Delete chat ${c.title}`} title="Delete this chat" className="shrink-0 rounded-lg p-1.5 text-apple-gray-400 hover:bg-red-50 hover:text-red-600" onClick={() => setConfirmDelete(c.id)}><Trash2 className="h-4 w-4" /></button>
                            )}
                          </div>
                        </li>
                      ))}
                    </ul>
                  </div>
                ))}
                {history.length > 0 && (
                  <button disabled={busy} className="text-xs text-apple-gray-500 hover:text-red-600 disabled:opacity-40" onClick={() => { setHistory([]); saveHistory([], appStorage, historyKey); reset(); }}>Clear all history</button>
                )}
              </div>
            </div>
          ) : (
            <>
              {current?.external && (
                <div className="bx-external flex items-start gap-2 border-b border-amber-200 bg-amber-50 px-4 py-2 text-[11px] leading-snug text-amber-800">
                  <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  <span>External model: your question and the notes the assistant reads are sent to {current.label.split(' · ')[0].replace(' (Bob Shell)', '')}. Sensitive notes never expose their content.</span>
                </div>
              )}

              <div className="bx-body min-h-0 flex-1 space-y-4 overflow-y-auto px-4 py-4">
                {entries.length === 0 && activeNote && !noteCtx && declinedNote !== activeNote.id && (
                  <div className="bx-noteask" role="group" aria-label="Talk about the open note">
                    <span className="bx-noteask-ic"><FileText className="h-4 w-4" aria-hidden="true" /></span>
                    <div className="min-w-0 flex-1">
                      <div className="bx-noteask-q">Bubble with this note?</div>
                      <div className="bx-noteask-t" title={activeNote.title}>#{activeNote.id} · {activeNote.title || 'Untitled'}</div>
                    </div>
                    <button type="button" className="bx-btn soft" onClick={() => setDeclinedNote(activeNote.id)}>No</button>
                    <button type="button" className="bx-btn pri" onClick={() => { setNoteCtx(activeNote); ctxSentRef.current = false; window.setTimeout(() => inputRef.current?.focus(), 0); }}>Yes</button>
                  </div>
                )}
                {entries.length === 0 && (
                  <div className={`flex h-full flex-col pb-6 ${acct ? 'justify-start pt-2' : 'justify-center'}`}>
                    <div className="mb-5">
                      <p className="text-xl font-semibold tracking-tight text-apple-gray-900">How can I help?</p>
                      <p className="mt-1 text-[13px] leading-relaxed text-apple-gray-500">{acct ? 'I only look at this account: its notes, activities, people and opportunities. Changes are made after you confirm.' : 'I look things up in your accounts, notes and activities, and write new ones after you confirm.'}</p>
                    </div>
                    <div className="bx-sugs grid gap-2 sm:grid-cols-2">
                      {(acct ? accountSuggestions().slice(0, size === 'compact' ? 4 : 6) : SUGGESTIONS).map((sg) => (
                        <button key={sg.title} onClick={() => { setInput(sg.prompt); inputRef.current?.focus(); }} className="rounded-xl border border-apple-gray-200 bg-surface p-3 text-left transition-all hover:-translate-y-px hover:border-orange-300 hover:shadow-md">
                          <div className="text-[13px] font-medium text-apple-gray-900">{sg.title}</div>
                          <div className="mt-0.5 text-[11px] text-apple-gray-500">{sg.hint}</div>
                        </button>
                      ))}
                    </div>
                    <details className="mt-5 text-[11px] text-apple-gray-400">
                      <summary className="cursor-pointer select-none hover:text-apple-gray-600">Which model should I use?</summary>
                      <p className="mt-1 leading-relaxed">{status.model_advice}</p>
                    </details>
                  </div>
                )}

                {entries.map((entry, i) => {
                  if (entry.kind === 'user') {
                    return (
                      <div key={i} className="group relative flex justify-end bx-row-me">
                        <CopyButton text={entry.text} label="Copy question" className="!right-auto !top-0 left-0" />
                        <div className="bx-me max-w-[85%] whitespace-pre-wrap break-words rounded-2xl rounded-br-md bg-orange-600 px-3.5 py-2 text-[13px] leading-relaxed text-white shadow-sm">{entry.text}</div>
                      </div>
                    );
                  }
                  if (entry.kind === 'steps') return <StepGroup key={i} steps={entry.steps} />;
                  if (entry.kind === 'notice') return <p key={i} className="text-xs text-apple-gray-500" role="status">{entry.text}</p>;
                  if (entry.kind === 'error') {
                    return (
                      <div key={i} className="bx-error flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-[12px] text-red-700">
                        <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" /><span className="min-w-0 break-words">{entry.text}</span>
                      </div>
                    );
                  }
                  return (
                    <div key={i} className="group relative min-w-0 bx-row-ai">
                      <CopyButton text={entry.text} label="Copy answer" className="!top-0" />
                      <div className="bx-ai text-[13px] leading-relaxed text-apple-gray-800"><Markdown text={entry.text} /><Sources steps={stepsFor(entries, i)} /></div>
                      {entry.model && <div className="bx-model mt-1.5 text-[10px] text-apple-gray-400">{entry.model}</div>}
                    </div>
                  );
                })}

                {pending && (
                  <AgentConfirm pending={pending} names={names} candidates={candidates} ticked={ticked} onTick={(email, v) => setTicked({ ...ticked, [email]: v })} onDecide={(ok) => void decide(ok)} />
                )}

                {liveSteps.length > 0 && <StepGroup steps={liveSteps} live />}
                {busy && bx && (
                  <div className="bx-busy" role="status">
                    <AiBubbles variant="field" label={`Working with ${current?.label.replace('Local · ', '') ?? 'the model'}…`} />
                  </div>
                )}
                {busy && !bx && (
                  <div className="flex items-center gap-2.5 text-[12px] text-apple-gray-500" role="status">
                    <AiBubbles label="Working" />
                    Working with {current?.label.replace('Local · ', '') ?? 'the model'}…
                  </div>
                )}
                <div ref={endRef} />
              </div>

              <div className="bx-foot px-3 pb-3 pt-1">
                {acct && (
                  <div className="bx-ac-chips bx-ac-period" role="group" aria-label="Time period">
                    <Calendar className="bx-ac-cal h-3.5 w-3.5" aria-hidden="true" />
                    {CHAT_RANGE_CHIPS.map((chip) => (
                      <button key={chip.preset} type="button" title={chip.hint}
                        onClick={() => setDateRange({ preset: chip.preset, start: null, end: null })}
                        className={`bx-ac-chip ${dateRange.preset === chip.preset ? 'is-on' : ''}`}>{chip.label}</button>
                    ))}
                    <button type="button" onClick={() => setShowPicker(true)} className={`bx-ac-chip ${dateRange.preset === 'custom' ? 'is-on' : ''}`}>
                      {dateRange.preset === 'custom' ? formatDateRangeDisplay('custom', { start: dateRange.start, end: dateRange.end }) : 'Custom…'}
                    </button>
                    {acctNotes && (
                      <span className="bx-ac-count" title="Notes of this account dated in the chosen period (the model reads them with its tools)">
                        {filterNotesByRange(acctNotes as { created_at: string; due_date?: string | null }[], dateRange).length} of {acctNotes.length} notes
                      </span>
                    )}
                  </div>
                )}
                {noteCtx && (
                  <div className="bx-notechip" title={`Questions in this chat are about note #${noteCtx.id}`}>
                    <FileText className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>With note #{noteCtx.id} · {noteCtx.title || 'Untitled'}</span>
                    {!ctxSentRef.current && (
                      <button type="button" onClick={() => setNoteCtx(null)} aria-label="Do not use this note"><X className="h-3 w-3" /></button>
                    )}
                  </div>
                )}
                {!acct && <div className="mb-1.5 flex"><IncludePrivateChip value={includePrivate} onChange={setIncludePrivate} title="Cross-account questions may use personal accounts while this is on" /></div>}
                <form
                  onSubmit={(e) => { e.preventDefault(); void submit(input); }}
                  className="bx-composer rounded-2xl border border-apple-gray-200 bg-surface shadow-sm transition-shadow focus-within:border-orange-400 focus-within:shadow-md"
                >
                  <textarea
                    ref={inputRef}
                    value={input}
                    onChange={(e) => setInput(e.target.value)}
                    onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); void submit(input); } }}
                    rows={1}
                    placeholder={pending ? 'Confirm or cancel the change above first' : noteCtx ? `Ask or tell me what to change in note #${noteCtx.id}…` : acct ? 'Ask about this account…' : bx ? 'Ask about your accounts…' : 'Ask, or tell me what to create…'}
                    disabled={busy || !!pending}
                    className="block max-h-40 w-full resize-none bg-transparent px-3.5 pb-1 pt-3 text-[13px] leading-relaxed text-apple-gray-900 placeholder:text-apple-gray-400 focus:outline-none disabled:opacity-60"
                  />
                  <div className="flex items-center gap-2 px-2.5 pb-2">
                    <ModelMenu options={options} value={current?.value ?? ''} onChange={setSelection} />
                    <span className="bx-hint flex-1 truncate text-right text-[10px] text-apple-gray-400">
                      {stopping ? 'Stopping…' : voice.phase === 'recording' ? 'Recording… click the square to transcribe' : voice.phase === 'transcribing' ? 'Transcribing on this computer…' : ''}
                    </span>
                    {voice.availability !== 'off' && (
                      <>
                        {voice.phase === 'idle' && voice.availability === 'idle' && (
                          <VoiceLanguageMenu value={voiceLanguage} onChange={setVoiceLanguage} />
                        )}
                        {voice.phase === 'recording' ? (
                          <>
                            <span className="text-[11px] tabular-nums text-red-600">{formatDuration(voice.seconds)}</span>
                            <button type="button" onClick={voice.cancel} className="rounded-full px-2 py-1 text-[11px] text-apple-gray-500 hover:bg-apple-gray-100" aria-label="Discard recording">Discard</button>
                            <button type="button" onClick={voice.stop} className="flex h-7 w-7 animate-pulse items-center justify-center rounded-full bg-red-600 text-white hover:bg-red-700" aria-label="Stop and transcribe" title="Stop and transcribe"><Square className="h-3 w-3 fill-current" /></button>
                          </>
                        ) : (
                          <button
                            type="button"
                            onClick={() => void voice.start()}
                            disabled={busy || !!pending || voice.phase !== 'idle' || voice.availability !== 'idle'}
                            aria-label="Dictate"
                            title={voice.availability === 'idle' ? 'Dictate: speak, and the text is added here (transcribed locally with Whisper)' : voice.availability === 'unavailable' ? 'This browser cannot record audio.' : `Voice is switched on but not ready: ${voice.status?.message ?? ''} (Settings, Voice notes)`}
                            className="flex h-7 w-7 items-center justify-center rounded-full text-apple-gray-500 transition-colors hover:bg-apple-gray-100 hover:text-apple-gray-800 disabled:opacity-40"
                          >
                            {voice.phase === 'transcribing' ? <Loader2 className="h-4 w-4 animate-spin" /> : <Mic className="h-4 w-4" />}
                          </button>
                        )}
                      </>
                    )}
                    {bx && (
                      <button type="button" onClick={clearCurrentContext} disabled={busy || (transcript.length === 0 && entries.length === 0)} className="bx-ic bx-clear disabled:opacity-40" title="Clear the chat (it stays in the history)" aria-label="Clear chat context"><Eraser className="h-4 w-4" /></button>
                    )}
                    {busy ? (
                      <button type="button" disabled={stopping} onClick={() => {
                        const run = activeRun.current;
                        if (!run || run.stopping) return;
                        run.stopping = true;
                        setStopping(true);
                        void stop(run);
                      }} className="flex h-7 w-7 items-center justify-center rounded-full bg-orange-600 text-white hover:bg-orange-700 disabled:opacity-40" aria-label="Stop response" title="Stop response"><Square className="h-3 w-3 fill-current" /></button>
                    ) : (
                    <button type="submit" disabled={!!pending || !input.trim() || voice.phase !== 'idle'} className="flex h-7 w-7 items-center justify-center rounded-full bg-orange-600 text-white transition-opacity hover:bg-orange-700 disabled:opacity-30" aria-label="Send"><ArrowUp className="h-4 w-4" /></button>
                    )}
                  </div>
                </form>
                {voice.error && (
                  <div className="mt-1.5 flex items-start justify-between gap-2 px-1 text-[11px] text-red-600" role="alert">
                    <span className="min-w-0 break-words">{voice.error}</span>
                    <button type="button" onClick={voice.clearError} className="shrink-0 text-apple-gray-400 hover:text-apple-gray-700" aria-label="Dismiss">x</button>
                  </div>
                )}
                {voice.availability === 'off' && voice.status && (
                  <p className="mt-1.5 px-1 text-[10px] text-apple-gray-400">Voice input is off. Switch on Voice notes in Settings, Admin, Features.</p>
                )}
              </div>
            </>
          )}
        </aside>
      )}
      {showPicker && (
        <DateRangePicker
          selectedPreset={dateRange.preset === 'custom' ? 'custom' : 'all'}
          customRange={{ start: dateRange.start, end: dateRange.end }}
          onApply={(preset, custom) => setDateRange(rangeFromPickerPreset(preset, custom))}
          onClose={() => setShowPicker(false)}
        />
      )}
    </>
  );
}

/** The tool steps shown directly before answer `index` (same turn). */
function stepsFor(entries: Entry[], index: number): AgentStep[] {
  const out: AgentStep[] = [];
  for (let i = index - 1; i >= 0 && entries[i].kind !== 'user'; i--) {
    const e = entries[i];
    if (e.kind === 'steps') out.unshift(...e.steps);
  }
  return out;
}

function SettingsView({ status, onChanged, onBack }: { status: AgentStatus; onChanged: () => void; onBack: () => void }) {
  const [prompt, setPrompt] = useState(status.system_prompt);

  return (
    <div className="bx-settings min-h-0 flex-1 space-y-7 overflow-y-auto px-4 py-4 text-sm">
      <button onClick={onBack} className="text-xs font-medium text-orange-600 hover:underline">← Back to the chat</button>

      <AgentProvidersPanel status={status} onChanged={onChanged} />

      <section>
        <h4 className="mb-1 text-[11px] font-semibold uppercase tracking-wider text-apple-gray-500">System prompt</h4>
        <p className="mb-2 text-xs text-apple-gray-500">Tells the model what Bublex is and how to work with it. {'{today}'} is replaced by the date.</p>
        <textarea value={prompt} onChange={(e) => setPrompt(e.target.value)} rows={12} className="w-full rounded-xl border border-apple-gray-200 bg-surface px-3 py-2 font-mono text-[11px] leading-relaxed focus:border-orange-400 focus:outline-none" />
        <div className="mt-2 flex gap-2">
          <button onClick={async () => { await setAgentSystemPrompt(prompt); onChanged(); }} className="rounded-lg bg-orange-600 px-3 py-1.5 text-xs text-white hover:bg-orange-700">Save prompt</button>
          <button onClick={async () => { await setAgentSystemPrompt(null); onChanged(); }} className="rounded-lg border border-apple-gray-200 px-3 py-1.5 text-xs">Restore default</button>
        </div>
      </section>

      <section>
        <h4 className="mb-1 text-[11px] font-semibold uppercase tracking-wider text-apple-gray-500">Which model?</h4>
        <p className="text-xs text-apple-gray-600">{status.model_advice}</p>
        </section>
      <AgentTools onChanged={onChanged} />
      
    </div>
  );
}
