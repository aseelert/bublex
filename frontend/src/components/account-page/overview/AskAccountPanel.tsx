import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import AiBubbles from '../../common/AiBubbles';
import AiSendButton from '../../common/AiSendButton';
import AiModelPill from '../../common/AiModelPill';
import { BookMarked, Check, Copy, CornerDownRight, Loader2, MessageCircleQuestion, RotateCcw, Save, SquarePen, TriangleAlert } from 'lucide-react';
import type { AccountAnswer } from '../../../services/api';
import EnhancedMarkdown from '../../common/EnhancedMarkdown';
import { WikiUsed } from './Block';
import { exampleQuestions, FOLLOW_UPS } from './playbookUtils';
import type { Turn } from './askConversation';
import type { AccountQuestion } from './useAccountQuestion';
import { plural } from '../../personal-sources/shared';

/** The wiki links and the "Based on…" line of one answer. */
function AnswerSources({ answer }: { answer: AccountAnswer }) {
  const s = answer.sources;
  const documents = s.documents ?? [];
  const passages = s.wiki_passages ?? [];
  return (
    <div className="space-y-1">
      <WikiUsed pages={s.wiki_pages} chips />
      <div className="bx-ans-basis text-xs text-apple-gray-500">
        Based on: {plural(s.people.length, 'person', 'people')} from the org chart, {plural(s.play_groups.length, 'play group')},{' '}
        {plural(s.contacts.length, 'contact')}, {plural(s.notes.length, 'note')} and {plural(documents.length, 'document')}
        {s.play_groups.length > 0 && <> ({s.play_groups.map((g) => `${g.play} / ${g.label}`).join('; ')})</>}.
        {documents.length > 0 && <> Documents: {documents.map((d) => (d.modified ? `${d.title} (${d.modified.slice(0, 10)})` : d.title)).join('; ')}.</>}
        {passages.length > 0 && <> More wiki pages found by meaning: {passages.map((p) => p.title).join('; ')}.</>}
        {' '}Check names before you act.
      </div>
    </div>
  );
}

function CopyButton({ text }: { text: string }) {
  const [done, setDone] = useState(false);
  const copy = () => {
    void navigator.clipboard?.writeText(text).then(() => { setDone(true); window.setTimeout(() => setDone(false), 1500); }).catch(() => undefined);
  };
  return (
    <button type="button" onClick={copy} className="bx-ans-act" aria-label="Copy answer">
      {done ? <Check className="w-3 h-3" aria-hidden="true" /> : <Copy className="w-3 h-3" aria-hidden="true" />} {done ? 'Copied' : 'Copy'}
    </button>
  );
}

function TurnView({ turn, latest, busy, onRetry, onFollowUp }: { turn: Turn; latest: boolean; busy: boolean; onRetry: () => void; onFollowUp: () => void }) {
  if (turn.playbook && turn.answer) return <PlaybookTurnView playbook={turn.playbook} answer={turn.answer} />;
  return (
    <li className="bx-turn">
      <div className="bx-msg-me">
        <p><span className="sr-only">You asked: </span>{turn.question}</p>
      </div>
      {turn.pending && (
        <div className="bx-msg-ai bx-msg-wait">
          <AiBubbles variant="field" />
          <p className="bx-ans-note">Answering “{turn.question}” with the local model… usually under a minute.</p>
        </div>
      )}
      {turn.error && !turn.pending && (
        <div className="bx-msg-ai bx-msg-err" role="alert">
          <TriangleAlert className="w-4 h-4 shrink-0" aria-hidden="true" />
          <p className="flex-1">{turn.error}</p>
          <button type="button" onClick={onRetry} disabled={busy} aria-label={`Retry: ${turn.question}`} className="bx-ans-act">
            <RotateCcw className="w-3 h-3" aria-hidden="true" /> Retry
          </button>
        </div>
      )}
      {turn.answer && !turn.pending && !turn.error && (
        <div className="bx-msg-ai">
          <div className="bx-ans"><EnhancedMarkdown content={turn.answer.answer} /></div>
          {latest ? <AnswerSources answer={turn.answer} /> : (
            <details className="bx-ans-more text-xs text-apple-gray-500">
              <summary className="cursor-pointer select-none hover:text-apple-gray-700">Sources</summary>
              <div className="mt-1"><AnswerSources answer={turn.answer} /></div>
            </details>
          )}
          <div className="bx-ans-actions">
            <CopyButton text={turn.answer.answer} />
            {latest && (
              <button type="button" onClick={onFollowUp} className="bx-ans-act" aria-label="Ask a follow-up">
                <CornerDownRight className="w-3 h-3" aria-hidden="true" /> Ask a follow-up
              </button>
            )}
          </div>
        </div>
      )}
    </li>
  );
}

/** A playbook result seeded into the conversation: its own label, its wiki links, no "Based on" line. */
function PlaybookTurnView({ playbook, answer }: { playbook: NonNullable<Turn['playbook']>; answer: AccountAnswer }) {
  return (
    <li className="bx-turn">
      <div className="bx-msg-me">
        <div className="bx-msg-tag"><BookMarked className="w-3.5 h-3.5" aria-hidden="true" /> Playbook · {playbook.title}</div>
        <p><span className="sr-only">Playbook request: </span>{playbook.request}</p>
      </div>
      <div className="bx-msg-ai">
        <div className="bx-ans"><EnhancedMarkdown content={answer.answer} /></div>
        <WikiUsed pages={answer.sources.wiki_pages} chips />
        <div className="bx-ans-actions"><CopyButton text={answer.answer} /></div>
      </div>
    </li>
  );
}

/** A conversation about the account, answered by the local model; example questions as one-click chips while it is empty. */
export default function AskAccountPanel({ accountName, topic, q }: { accountName: string; topic?: string; q: AccountQuestion }) {
  const { turns, busy } = q;
  const canSend = !busy && q.question.trim().length >= 3;
  const send = () => { if (canSend) void q.submit(q.question); };
  const onSubmit = (e: FormEvent) => { e.preventDefault(); send(); };
  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); send(); }
  };
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const wasBusy = useRef(false);
  useEffect(() => {
    if (wasBusy.current && !busy) inputRef.current?.focus();
    wasBusy.current = busy;
  }, [busy]);
  const suggestion = turns.length ? FOLLOW_UPS[(turns.length - 1) % FOLLOW_UPS.length] : exampleQuestions(topic)[topic ? 0 : 3]; // without a topic the first one asks about "this product"
  const answered = turns.some((t) => t.answer && !t.pending);

  return (
    <div data-ai-control className="bx-ask-panel rounded-xl border border-apple-gray-200 bg-apple-gray-50 p-4">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="text-xs uppercase tracking-wide text-apple-gray-500 flex items-center gap-1.5 mr-auto">
          <MessageCircleQuestion className="w-4 h-4 text-primary" aria-hidden="true" /> Ask about {accountName}
        </h3>
        {turns.length > 0 && (
          <>
            {answered && (
              <button type="button" onClick={() => void q.saveNote()} disabled={q.saving || q.saved || busy}
                aria-label={q.saved ? 'Conversation saved as note' : 'Save conversation as note'}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs text-apple-gray-700 bg-surface border border-apple-gray-200 hover:border-primary hover:text-primary disabled:opacity-60">
                {q.saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" /> : q.saved ? <Check className="w-3.5 h-3.5" aria-hidden="true" /> : <Save className="w-3.5 h-3.5" aria-hidden="true" />}
                {q.saved ? 'Saved as note' : q.saving ? 'Saving…' : 'Save as note'}
              </button>
            )}
            <button type="button" onClick={q.reset} aria-label="Start a new conversation"
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs text-apple-gray-700 bg-surface border border-apple-gray-200 hover:border-primary hover:text-primary">
              <SquarePen className="w-3.5 h-3.5" aria-hidden="true" /> New conversation
            </button>
          </>
        )}
      </div>
      {q.saveError && <p className="mt-2 text-sm text-error" role="alert">{q.saveError}</p>}

      <ol role="log" aria-live="polite" aria-label={`Conversation about ${accountName}`} className={turns.length ? 'mt-3 space-y-5' : ''}>
        {turns.map((t, i) => (
          <TurnView key={t.id} turn={t} latest={i === turns.length - 1} busy={busy} onRetry={() => void q.retry(t.id)} onFollowUp={() => inputRef.current?.focus()} />
        ))}
      </ol>

      <form onSubmit={onSubmit} className="bx-askbar">
        <textarea ref={inputRef} value={q.question} onChange={(e) => q.setQuestion(e.target.value)} onKeyDown={onKeyDown} rows={1} maxLength={500} disabled={busy}
          placeholder={`${turns.length ? 'Follow up' : 'Ask about the account'}, e.g. ${suggestion}`} data-suggest={suggestion}
          aria-label={turns.length ? 'Follow-up question' : 'Ask about this account'} aria-describedby="ask-account-hint" />
        <AiModelPill feature="account_ask" />
        <AiSendButton large busy={busy} onStop={q.stop} disabled={!canSend} label="Send question" stopTitle="Stop the answer. The question goes back into the field." />
      </form>
      <p id="ask-account-hint" className="mt-1 text-[11px] text-apple-gray-400">Tab takes the suggested text, Enter sends, Shift+Enter adds a line. Follow-ups build on the answers above.</p>
      {turns.length === 0 && (
        <div className="mt-2 flex flex-wrap gap-1.5">
          {exampleQuestions(topic).map((text) => (
            <button key={text} type="button" onClick={() => void q.submit(text)} disabled={busy}
              className="px-2.5 py-1 rounded-full bg-surface border border-apple-gray-200 text-xs text-apple-gray-700 hover:border-primary hover:text-primary disabled:opacity-50">{text}</button>
          ))}
        </div>
      )}
    </div>
  );
}
