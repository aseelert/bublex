/**
 * ManagerReportChat Component
 * AI chat interface for manager report conversations
 */
import { useState, useRef, useEffect } from 'react';
import {
  Send, Bot, User, Copy, Check, Sparkles, Flag, AlertTriangle, Users, FileText,
  Building2, CalendarRange, CheckCircle2, ChevronRight, ListChecks, Trophy,
} from 'lucide-react';
import ReactMarkdown from 'react-markdown';
import type { ManagerReportChatMessage, ManagerReportData, ManagerReportFilters } from '../../types';
import PromptSelector from '../common/PromptSelector';
import AiBubbles from '../common/AiBubbles';
import AiStopButton from '../common/AiStopButton';
import AiModelPill from '../common/AiModelPill';
import { getAISettings } from '../../services/api';

// Fallback if settings can't be loaded (mirrors the seeded defaults).
const DEFAULT_QUICK_PROMPTS = [
  'What are the key highlights and achievements across {accounts}?',
  'What are the main challenges and risks I should be aware of across {accounts}?',
  'Which of {accounts} need immediate attention or follow-up?',
  'Create a concise executive summary for my manager meeting',
];

const PROMPT_ICONS = [Flag, AlertTriangle, Users, FileText];

interface Suggestion {
  prompt: string;
  icon: typeof Flag;
}

const formatDay = (iso: string) =>
  new Date(iso + 'T00:00:00').toLocaleDateString(undefined, { day: 'numeric', month: 'short' });

/** What the current filter selects, phrased for a question: "all accounts" or "the selected accounts". */
function scopeLabel(filters?: ManagerReportFilters): string {
  const n = filters?.accountIds.length ?? 0;
  if (n === 0) return 'all accounts';
  return n === 1 ? 'the selected account' : 'the selected accounts';
}

/**
 * Fill the variables in a configured question. {accounts} becomes the filter scope
 * ("all accounts" / "the selected accounts") and {period} the report date range, so
 * stored questions never need account or person names.
 */
function fillPrompt(template: string, filters?: ManagerReportFilters): string {
  const period = filters ? `${formatDay(filters.dateRange.start)} – ${formatDay(filters.dateRange.end)}` : 'the selected period';
  const text = template.replace(/\{accounts\}/gi, scopeLabel(filters)).replace(/\{period\}/gi, period);
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** Questions that reference the user's actual report data (open and completed counts, scope, period). */
function buildDataSuggestions(data: ManagerReportData, filters?: ManagerReportFilters): Suggestion[] {
  const { summary, accounts } = data;
  const scope = scopeLabel(filters);
  const out: Suggestion[] = [];
  if (summary.total_action_items_open > 0) {
    out.push({
      prompt: `Which of the ${summary.total_action_items_open} open action items across ${scope} need attention first, and why?`,
      icon: AlertTriangle,
    });
  }
  if (accounts.length > 1) {
    out.push({ prompt: `Compare progress and momentum across ${scope}`, icon: Users });
  }
  if (summary.total_action_items_completed > 0) {
    out.push({
      prompt: `Turn the ${summary.total_action_items_completed} completed action items into key wins for my manager`,
      icon: Trophy,
    });
  }
  out.push({
    prompt: `Write a 2-minute executive summary for ${scope}, ${formatDay(data.period.start)} – ${formatDay(data.period.end)}`,
    icon: FileText,
  });
  return out;
}

interface ManagerReportChatProps {
  messages: ManagerReportChatMessage[];
  loading: boolean;
  filters?: ManagerReportFilters;
  reportData?: ManagerReportData | null;
  onSendMessage: (message: string) => void;
  /** Set while a chat answer is written: stops it. */
  onStop?: () => void;
  /** A stopped question, handed back to the input field. */
  restoreInput?: { text: string; at: number } | null;
  onExport?: () => void;
  /** Index of the assistant message that is shown as the report document (kept short in the chat). */
  docIndex?: number;
}

/** The latest long assistant answer is the report document. */
export function findReportDocIndex(messages: ManagerReportChatMessage[]): number {
  for (let i = messages.length - 1; i >= 0; i--) {
    if (messages[i].role === 'assistant' && messages[i].content.length > 500) return i;
  }
  return -1;
}

export default function ManagerReportChat({
  messages,
  loading,
  filters,
  reportData,
  onSendMessage,
  onStop,
  restoreInput,
  docIndex = -1,
}: ManagerReportChatProps) {
  const [input, setInput] = useState('');
  const [copiedIndex, setCopiedIndex] = useState<number | null>(null);
  const messagesEndRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    scrollToBottom();
  }, [messages]);

  const scrollToBottom = () => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  };

  useEffect(() => {
    if (restoreInput) setInput((current) => current || restoreInput.text);
  }, [restoreInput]);

  const handleSend = () => {
    if (!input.trim() || loading) return;
    onSendMessage(input.trim());
    setInput('');
  };

  const handleKeyPress = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSend();
    }
  };

  const handleCopy = async (content: string, index: number) => {
    try {
      await navigator.clipboard.writeText(content);
      setCopiedIndex(index);
      setTimeout(() => setCopiedIndex(null), 2000);
    } catch (err) {
      console.error('Failed to copy:', err);
    }
  };

  // Quick prompts are editable in AI settings (one per line); fall back to the
  // built-in defaults if settings can't be loaded or are empty.
  const [quickPrompts, setQuickPrompts] = useState<string[]>(DEFAULT_QUICK_PROMPTS);
  useEffect(() => {
    let cancelled = false;
    getAISettings()
      .then((s) => {
        if (cancelled) return;
        const list = (s.manager_report_quick_prompts || '')
          .split('\n')
          .map((p) => p.trim())
          .filter(Boolean);
        if (list.length) setQuickPrompts(list);
      })
      .catch(() => { /* keep defaults */ });
    return () => { cancelled = true; };
  }, []);

  const handleQuickPrompt = (prompt: string) => {
    if (loading) return;
    onSendMessage(prompt);
  };

  // Data-driven questions first, then the configured quick prompts (deduped).
  const suggestions: Suggestion[] = (() => {
    const fromData = reportData ? buildDataSuggestions(reportData, filters) : [];
    const configured = quickPrompts.map((template, i) => ({ prompt: fillPrompt(template, filters), icon: PROMPT_ICONS[i % PROMPT_ICONS.length] }));
    return [...fromData, ...configured.filter((c) => !fromData.some((d) => d.prompt === c.prompt))];
  })();

  // Accounts with the most open action items — shown as "needs attention" in the report-ready card.
  const attentionAccounts = reportData
    ? [...reportData.accounts]
        .filter((a) => a.metrics.action_items_open > 0)
        .sort((a, b) => b.metrics.action_items_open - a.metrics.action_items_open)
        .slice(0, 4)
    : [];

  const scopeChips = filters
    ? [
        { icon: CalendarRange, label: `${formatDay(filters.dateRange.start)} – ${formatDay(filters.dateRange.end)}` },
        {
          icon: Building2,
          label: filters.accountIds.length
            ? `${filters.accountIds.length} account${filters.accountIds.length === 1 ? '' : 's'}`
            : 'All accounts',
        },
        ...(filters.includeActionItems ? [{ icon: ListChecks, label: 'Action items' }] : []),
      ]
    : [];

  const renderReportReady = (data: ManagerReportData) => (
    <div className="w-full max-w-2xl mx-auto rounded-2xl border border-apple-gray-200 bg-surface shadow-sm overflow-hidden">
      <div className="px-5 py-4 bg-primary-light/50 border-b border-apple-gray-200 flex items-start gap-3">
        <div className="w-9 h-9 rounded-xl bg-primary text-white flex items-center justify-center flex-shrink-0">
          <CheckCircle2 className="w-5 h-5" />
        </div>
        <div>
          <h4 className="text-sm font-semibold text-apple-gray-900">Your report is ready</h4>
          <p className="text-xs text-apple-gray-600 mt-0.5">
            {data.summary.total_notes} note{data.summary.total_notes === 1 ? '' : 's'} across{' '}
            {data.summary.accounts_count} account{data.summary.accounts_count === 1 ? '' : 's'},{' '}
            {formatDay(data.period.start)} – {formatDay(data.period.end)}. Ask anything about it below.
          </p>
        </div>
      </div>

      {attentionAccounts.length > 0 && (
        <div className="px-5 pt-4">
          <div className="text-[11px] font-semibold tracking-wide text-apple-gray-500 uppercase mb-2">
            Needs attention
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {attentionAccounts.map((a) => (
              <button
                key={a.account_id}
                onClick={() =>
                  handleQuickPrompt(`What is the status of ${a.account_name} and what should I do next? Focus on its ${a.metrics.action_items_open} open action items.`)
                }
                disabled={loading}
                className="group flex items-center gap-2.5 px-3 py-2 rounded-xl border border-apple-gray-200 hover:border-primary hover:shadow-sm text-left transition-all disabled:opacity-50"
              >
                <Building2 className="w-4 h-4 flex-shrink-0 text-apple-gray-400 group-hover:text-primary transition-colors" />
                <span className="flex-1 min-w-0">
                  <span className="block text-sm font-medium text-apple-gray-900 truncate">{a.account_name}</span>
                  <span className="block text-xs text-apple-gray-500">
                    {a.metrics.action_items_open} open · {a.metrics.notes_count} note{a.metrics.notes_count === 1 ? '' : 's'}
                  </span>
                </span>
                <ChevronRight className="w-4 h-4 text-apple-gray-300 group-hover:text-primary transition-colors" />
              </button>
            ))}
          </div>
        </div>
      )}

      <div className="px-5 py-4">
        <div className="text-[11px] font-semibold tracking-wide text-apple-gray-500 uppercase mb-2">
          Start with
        </div>
        <div className="space-y-1.5">
          {suggestions.slice(0, 5).map(({ prompt, icon: Icon }) => (
            <button
              key={prompt}
              onClick={() => handleQuickPrompt(prompt)}
              disabled={loading}
              className="group w-full flex items-start gap-3 px-3 py-2 text-sm text-left text-apple-gray-700 rounded-lg hover:bg-apple-gray-50 transition-colors disabled:opacity-50"
            >
              <Icon className="w-4 h-4 mt-0.5 flex-shrink-0 text-apple-gray-400 group-hover:text-primary transition-colors" />
              <span>{prompt}</span>
            </button>
          ))}
        </div>
      </div>
    </div>
  );

  return (
    <div className="mr-chat flex-1 flex flex-col bg-surface h-full">
      {/* Header */}
      <div className="px-6 py-3.5 border-b border-apple-gray-200 flex items-center justify-between">
        <div className="flex items-center gap-3">
          <div className="w-9 h-9 rounded-xl bg-primary-light flex items-center justify-center">
            <Sparkles className="w-5 h-5 text-primary" />
          </div>
          <div>
            <h3 className="text-sm font-semibold text-apple-gray-900">AI Assistant</h3>
            <p className="text-xs text-apple-gray-500">
              {reportData
                ? `${reportData.summary.accounts_count} account${reportData.summary.accounts_count === 1 ? '' : 's'} · ${formatDay(reportData.period.start)} – ${formatDay(reportData.period.end)}`
                : 'Ask about your activities and get manager-ready summaries'}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
        <AiModelPill feature="manager_report" />
        <PromptSelector application="manager_report" variant="label" />
        </div>
      </div>

      {/* Messages */}
      <div className="mr-msgs flex-1 overflow-y-auto p-6 space-y-4">
        {messages.length === 0 ? (
          loading ? (
            <div className="flex flex-col items-center justify-center h-full text-center">
              <AiBubbles variant="field" className="mb-4" />
              <h4 className="text-base font-semibold text-apple-gray-900 mb-1">Building your report…</h4>
              <p className="text-sm text-apple-gray-500 max-w-md">
                Collecting notes, action items and opportunities for your selected scope.
              </p>
            </div>
          ) : (
            <div className="flex flex-col items-center justify-center h-full text-center">
              <div className="w-14 h-14 rounded-2xl bg-primary-light flex items-center justify-center mb-4">
                <Bot className="w-7 h-7 text-primary" />
              </div>
              <h4 className="text-base font-semibold text-apple-gray-900 mb-1">
                Ready to build your manager report
              </h4>
              <p className="text-sm text-apple-gray-500 mb-4 max-w-md">
                Set the scope on the left and generate a report, then pick a starting point or ask your own question.
              </p>
              {scopeChips.length > 0 && (
                <div className="flex flex-wrap justify-center gap-2 mb-6">
                  {scopeChips.map(({ icon: Icon, label }) => (
                    <span
                      key={label}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium bg-apple-gray-100 text-apple-gray-700"
                    >
                      <Icon className="w-3 h-3" />
                      {label}
                    </span>
                  ))}
                </div>
              )}

              <div className="text-[11px] font-semibold tracking-wide text-apple-gray-400 uppercase mb-2">
                Pick a starting point
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 max-w-2xl w-full">
                {suggestions.map(({ prompt, icon: Icon }) => (
                  <button
                    key={prompt}
                    onClick={() => handleQuickPrompt(prompt)}
                    className="group flex items-start gap-3 px-4 py-3 text-sm text-left text-apple-gray-700 bg-surface hover:border-primary hover:shadow-sm border border-apple-gray-200 rounded-xl transition-all"
                  >
                    <Icon className="w-4 h-4 mt-0.5 flex-shrink-0 text-apple-gray-400 group-hover:text-primary transition-colors" />
                    <span>{prompt}</span>
                  </button>
                ))}
              </div>
            </div>
          )
        ) : (
          <>
            {messages.map((message, index) => {
              if (message.role === 'system' && message.report_data) {
                return <div key={index}>{renderReportReady(message.report_data)}</div>;
              }
              return (
              <div
                key={index}
                className={`flex gap-3 ${
                  message.role === 'user' ? 'justify-end' : 'justify-start'
                }`}
              >
                {message.role !== 'user' && (
                  <div className="flex-shrink-0 w-8 h-8 rounded-full bg-primary-light flex items-center justify-center">
                    <Bot className="w-4 h-4 text-primary" />
                  </div>
                )}
                
                <div className="max-w-[80%] flex flex-col gap-2">
                  <div
                    className={`mr-bubble rounded-2xl px-4 py-3 ${
                      message.role === 'user'
                        ? 'bg-primary text-white rounded-br-md'
                        : message.role === 'system'
                        ? 'bg-apple-gray-100 text-apple-gray-700 text-sm'
                        : 'bg-apple-gray-100 text-apple-gray-900 rounded-tl-md'
                    }`}
                  >
                    {message.role === 'assistant' && index === docIndex ? (
                      <p className="text-sm">The report is updated in the middle panel.</p>
                    ) : message.role === 'assistant' ? (
                      <div className="text-sm prose prose-sm max-w-none">
                        <ReactMarkdown
                          components={{
                            h1: ({node, ...props}) => (
                              <h1 className="text-base font-bold mb-2 mt-3 text-apple-gray-900 border-b border-primary pb-1.5" {...props} />
                            ),
                            h2: ({node, ...props}) => (
                              <h2 className="text-sm font-semibold mb-1.5 mt-2.5 text-apple-gray-900 bg-apple-gray-50 px-2.5 py-1.5 rounded" {...props} />
                            ),
                            h3: ({node, ...props}) => (
                              <h3 className="text-sm font-semibold mb-1 mt-2 text-apple-gray-800" {...props} />
                            ),
                            p: ({node, ...props}) => (
                              <p className="text-sm mb-1.5 leading-relaxed text-apple-gray-700" {...props} />
                            ),
                            ul: ({node, ...props}) => (
                              <ul className="list-none pl-0 mb-2 space-y-1 text-sm" {...props} />
                            ),
                            ol: ({node, ...props}) => (
                              <ol className="list-decimal pl-4 mb-2 space-y-1 text-sm" {...props} />
                            ),
                            li: ({node, ...props}) => (
                              <li className="text-sm text-apple-gray-700 pl-2 relative before:content-['•'] before:absolute before:left-[-11px] before:text-primary before:text-sm" {...props} />
                            ),
                            strong: ({node, ...props}) => (
                              <strong className="font-semibold text-apple-gray-900" {...props} />
                            ),
                            em: ({node, ...props}) => (
                              <em className="italic text-apple-gray-600" {...props} />
                            ),
                            code: ({node, ...props}) => (
                              <code className="bg-apple-gray-100 text-apple-gray-800 px-1.5 py-0.5 rounded text-xs font-mono border border-apple-gray-200" {...props} />
                            ),
                            pre: ({node, ...props}) => (
                              <pre className="bg-apple-gray-100 text-apple-gray-800 p-2.5 rounded text-xs font-mono overflow-x-auto mb-2 border border-apple-gray-200" {...props} />
                            ),
                            blockquote: ({node, ...props}) => (
                              <blockquote className="border-l-4 border-apple-gray-300 pl-3 py-1 my-2 text-apple-gray-600 text-sm italic" {...props} />
                            ),
                            hr: ({node, ...props}) => (
                              <hr className="my-3 border-apple-gray-300" {...props} />
                            ),
                          }}
                        >
                          {message.content}
                        </ReactMarkdown>
                      </div>
                    ) : (
                      <p className="whitespace-pre-wrap text-sm">{message.content}</p>
                    )}
                  </div>
                  
                  {/* Copy button for assistant messages */}
                  {message.role === 'assistant' && index !== docIndex && (
                    <button
                      onClick={() => handleCopy(message.content, index)}
                      className="self-start flex items-center gap-1 px-2 py-1 text-xs text-apple-gray-600 hover:text-apple-gray-900 transition-colors"
                    >
                      {copiedIndex === index ? (
                        <>
                          <Check className="w-3 h-3" />
                          Copied
                        </>
                      ) : (
                        <>
                          <Copy className="w-3 h-3" />
                          Copy
                        </>
                      )}
                    </button>
                  )}
                </div>
                
                {message.role === 'user' && (
                  <div className="flex-shrink-0 w-8 h-8 rounded-full bg-apple-gray-200 flex items-center justify-center">
                    <User className="w-5 h-5 text-apple-gray-700" />
                  </div>
                )}
              </div>
              );
            })}
            
            {loading && (
              <div className="mr-typing flex gap-3 justify-start">
                <div className="flex-shrink-0 w-8 h-8 rounded-full bg-primary-light flex items-center justify-center">
                  <Bot className="w-4 h-4 text-primary" />
                </div>
                <div className="mr-bubble bg-apple-gray-100 rounded-2xl px-4 py-3">
                  <AiBubbles variant="field" label="Thinking…" />
                </div>
                {onStop && <AiStopButton onStop={onStop} className="self-center" title="Stop the answer. The question goes back into the field." />}
              </div>
            )}
          </>
        )}
        <div ref={messagesEndRef} />
      </div>

      {/* Input */}
      <div className="mr-composer border-t border-apple-gray-200 p-4 bg-surface">
        {messages.length > 1 && (
          <div className="mb-3 flex gap-2 overflow-x-auto pb-1">
            {suggestions.slice(0, 4).map(({ prompt }) => (
              <button
                key={prompt}
                onClick={() => handleQuickPrompt(prompt)}
                disabled={loading}
                title={prompt}
                className="flex-shrink-0 max-w-[16rem] truncate px-3 py-1.5 text-xs bg-surface border border-apple-gray-300 hover:border-primary hover:bg-info-light text-apple-gray-700 rounded-full transition-colors disabled:opacity-50 font-medium"
              >
                {prompt}
              </button>
            ))}
          </div>
        )}

        <div className="mr-composer-row flex gap-2">
          <textarea
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyPress={handleKeyPress}
            placeholder={reportData ? 'Ask about this report…' : 'Ask me anything about your activities...'}
            rows={2}
            disabled={loading}
            className="flex-1 px-4 py-3 text-sm bg-surface border border-apple-gray-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-primary focus:border-transparent resize-none disabled:opacity-50 disabled:cursor-not-allowed"
          />
          <button
            onClick={handleSend}
            disabled={loading || !input.trim()}
            className="px-5 bg-primary hover:bg-primary-hover text-white rounded-xl transition-colors disabled:opacity-40 disabled:cursor-not-allowed flex items-center justify-center shadow-sm"
          >
            <Send className="w-4 h-4" aria-label="Send" />
          </button>
        </div>
        
        <p className="mt-2 text-xs text-apple-gray-500">
          Press Enter to send, Shift+Enter for new line
        </p>
      </div>
    </div>
  );
}