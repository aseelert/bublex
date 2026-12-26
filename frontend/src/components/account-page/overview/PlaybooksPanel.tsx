import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import AiBubbles from '../../common/AiBubbles';
import AiStopButton from '../../common/AiStopButton';
import AiModelPill from '../../common/AiModelPill';
import { BookMarked, Loader2, MessageCircle, Save, Send } from 'lucide-react';
import type { Account } from '../../../types';
import type { PlaybookResult } from '../../../services/api';
import EnhancedMarkdown from '../../common/EnhancedMarkdown';
import { WikiUsed } from './Block';
import { PLAYBOOK_RESULT, playbookLabel } from './playbookUtils';
import { usePlaybooks } from './usePlaybooks';

const FORM_ID = 'playbook-form';

/** "Continue in chat" under a result: hands the result and a follow-up to the Ask conversation. */
function ContinueInChat({ result, busy, onContinue }: { result: PlaybookResult; busy: boolean; onContinue: (r: PlaybookResult, followUp: string) => void }) {
  const [text, setText] = useState('');
  const canSend = !busy && text.trim().length >= 3;
  const send = () => {
    if (!canSend) return;
    onContinue(result, text.trim());
    setText('');
  };
  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); send(); }
  };
  return (
    <div className="flex flex-wrap items-center gap-2">
      <input value={text} onChange={(e) => setText(e.target.value)} onKeyDown={onKeyDown} maxLength={500}
        placeholder="Refine in chat, e.g. Draft the follow-up email" data-suggest
        className="flex-1 min-w-[16rem] px-3 py-1.5 text-sm border border-apple-gray-300 rounded-lg bg-surface focus:outline-none focus:ring-2 focus:ring-apple-blue-500"
        aria-label="Continue in chat" aria-describedby="playbook-continue-hint" />
      <button type="button" onClick={send} disabled={!canSend}
        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-apple-gray-300 bg-surface text-sm text-apple-gray-800 hover:border-primary hover:text-primary disabled:opacity-50">
        <MessageCircle className="w-4 h-4" aria-hidden="true" /> Continue in chat
      </button>
      <span id="playbook-continue-hint" className="basis-full text-[11px] text-apple-gray-400">
        {busy ? 'Wait for the answer in Ask below, then continue.' : 'Enter sends. The result goes into the Ask conversation below, so you can keep refining it there.'}
      </span>
    </div>
  );
}

/** Playbook buttons (skills) that draft a demo storyline, questions, a meeting plan … for the account. */
/** A playbook opened from outside (a play's "Prepare" button): the skill, the topic and the goal to fill in. */
export interface PlaybookRequest { skill: string; topic: string; goal: string; nonce: number }

export default function PlaybooksPanel({ account, topics, onContinue, continueBusy = false, request, onPlaybooks }: {
  account: Account;
  /** Opens this playbook with the topic and goal filled in (a new nonce opens it again). */
  request?: PlaybookRequest | null;
  /** Reports the names of the playbooks offered, so plays can show a Prepare button only for those. */
  onPlaybooks?: (names: string[]) => void;
  topics: { topic: string }[];
  /** Puts the result into the Ask conversation and sends the follow-up there. */
  onContinue?: (result: PlaybookResult, followUp: string) => void;
  /** The Ask conversation is waiting for an answer. */
  continueBusy?: boolean;
}) {
  const pb = usePlaybooks(account);
  const ref = useRef<HTMLDivElement>(null);
  const resultRef = useRef<HTMLDivElement>(null);
  const names = pb.playbooks.map((p) => p.name).join('\n');
  useEffect(() => { onPlaybooks?.(names ? names.split('\n') : []); }, [names, onPlaybooks]);
  const { setOpen, setTopic, setGoal } = pb;
  useEffect(() => {
    if (!request) return;
    setOpen(request.skill);
    setTopic(request.topic);
    setGoal(request.goal);
    ref.current?.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
  }, [request, setOpen, setTopic, setGoal]);
  // The answer lands below the form, out of sight on a long page: bring it into view when it arrives.
  useEffect(() => {
    if (pb.result) resultRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
  }, [pb.result]);
  if (pb.playbooks.length === 0) return null;
  const openName = pb.open;
  const offering = pb.playbooks.find((p) => p.name === openName)?.form === 'offering';
  const contacts = (account.assigned_customers ?? []).filter((c) => `${c.name} ${c.title ?? ''}`.toLowerCase().includes(pb.filter.toLowerCase()));

  return (
    <div data-ai-control ref={ref} className="bx-pb rounded-xl border border-apple-gray-200 p-4 scroll-mt-4">
      <h3 className="text-xs uppercase tracking-wide text-apple-gray-500 mb-2 flex items-center gap-1.5"><BookMarked className="w-3.5 h-3.5" /> Playbooks <AiModelPill feature="playbooks" className="normal-case tracking-normal" /></h3>
      <div className="flex flex-wrap gap-1.5">
        {pb.playbooks.map((p) => (
          <button key={p.name} type="button" disabled={!!pb.busy} title={p.description}
            aria-expanded={openName === p.name} aria-controls={FORM_ID}
            onClick={() => pb.toggle(p.name, topics[0]?.topic)}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-sm disabled:opacity-50 ${openName === p.name ? 'bg-primary text-white' : 'bg-apple-gray-100 text-apple-gray-800 hover:bg-apple-gray-200'}`}>
            {pb.busy === p.name && <AiBubbles variant="dots" />} {playbookLabel(p.name)}
            {PLAYBOOK_RESULT[p.name] && <span className={openName === p.name ? 'text-white/80' : 'text-apple-gray-500'}>→ {PLAYBOOK_RESULT[p.name]}</span>}
          </button>
        ))}
      </div>
      {openName && (
        <form id={FORM_ID} className="mt-3 space-y-3 rounded-lg border border-apple-gray-200 bg-apple-gray-50 p-3" onSubmit={(e) => { e.preventDefault(); void pb.play(openName); }}>
          <div className="text-sm font-medium text-apple-gray-900">{playbookLabel(openName)}{PLAYBOOK_RESULT[openName] ? ` → ${PLAYBOOK_RESULT[openName]}` : ''} for {account.name}</div>
          {offering ? (
            <>
            <textarea value={pb.notes} onChange={(e) => pb.setNotes(e.target.value)} rows={10} maxLength={11000}
              placeholder="Paste the offering: a demo page, a one-pager, a webinar abstract… Bublex finds who at this account to propose it to."
              className="w-full px-3 py-2 text-sm border border-apple-gray-300 rounded-lg bg-surface focus:outline-none focus:ring-2 focus:ring-apple-blue-500" aria-label="Offering" />
            <p className="text-xs text-apple-gray-500 -mt-2">{pb.notes.length.toLocaleString()} / 11,000 characters</p>
            </>
          ) : (<>
          <input value={pb.goal} onChange={(e) => pb.setGoal(e.target.value)} placeholder="What is it for? e.g. first Sentinel meeting with the SOC team, 30 min, Tuesday" data-suggest
            className="w-full px-3 py-2 text-sm border border-apple-gray-300 rounded-lg bg-surface focus:outline-none focus:ring-2 focus:ring-apple-blue-500" aria-label="Meeting or goal" />
          <div>
            <div className="flex items-center gap-2 mb-1">
              <span className="text-xs text-apple-gray-500">Who will be there? {pb.people.length > 0 && `(${pb.people.length} ticked)`}</span>
              <input value={pb.filter} onChange={(e) => pb.setFilter(e.target.value)} placeholder="Filter contacts…" className="ml-auto w-48 px-2 py-1 text-xs border border-apple-gray-300 rounded bg-surface" aria-label="Filter contacts" />
            </div>
            <div className="max-h-36 overflow-y-auto grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-0.5 bg-surface border border-apple-gray-200 rounded-lg p-2">
              {contacts.map((c) => (
                <label key={c.id} className="flex items-start gap-2 text-sm">
                  <input type="checkbox" className="mt-1" checked={pb.people.includes(c.id)} onChange={(e) => pb.setPeople(e.target.checked ? [...pb.people, c.id] : pb.people.filter((x) => x !== c.id))} />
                  <span className="min-w-0"><span className="text-apple-gray-900">{c.name}</span>{c.title && <span className="block text-xs text-apple-gray-500 truncate">{c.title}</span>}</span>
                </label>
              ))}
            </div>
          </div>
          </>)}
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-xs text-apple-gray-500">Topic or product:</span>
            {topics.slice(0, 6).map((t) => (
              <button key={t.topic} type="button" onClick={() => pb.setTopic(t.topic)} aria-pressed={pb.topic === t.topic}
                className={`px-2 py-0.5 rounded-full text-xs border ${pb.topic === t.topic ? 'border-primary text-primary bg-surface' : 'border-apple-gray-200 text-apple-gray-700 bg-surface'}`}>{t.topic}</button>
            ))}
            <input value={pb.topic} onChange={(e) => pb.setTopic(e.target.value)} className="w-44 px-2 py-0.5 text-xs border border-apple-gray-300 rounded bg-surface" aria-label="Topic or product" />
          </div>
          {!offering && <textarea value={pb.notes} onChange={(e) => pb.setNotes(e.target.value)} rows={3} placeholder="What I know: e.g. they already run Sentinel on z, budget decision in Q1, the CISO is sceptical about agents" data-suggest
            className="w-full px-3 py-2 text-sm border border-apple-gray-300 rounded-lg bg-surface focus:outline-none focus:ring-2 focus:ring-apple-blue-500" aria-label="What I know" />}
          <div className="flex items-center gap-2">
            <button type="submit" disabled={!!pb.busy} className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-primary text-white text-sm font-medium hover:bg-primary-hover disabled:opacity-50">
              {pb.busy ? <AiBubbles variant="dots" /> : <Send className="w-4 h-4" />} Run
            </button>
            <button type="button" onClick={() => pb.setOpen(null)} className="px-3 py-1.5 rounded-lg text-sm text-apple-gray-600 hover:bg-apple-gray-100">Cancel</button>
            <span className="text-xs text-apple-gray-500">Your input comes first; Bublex adds what it knows about {account.name}.</span>
          </div>
        </form>
      )}
      <div role="status" aria-live="polite">
        {pb.busy && (
          <p className="mt-3 text-sm text-apple-gray-500">
            {playbookLabel(pb.busy)} for {account.name}… {pb.elapsed}s (a local model can take 1-2 minutes, the answer appears here){' '}
            <AiStopButton onStop={pb.stop} />
          </p>
        )}
        {pb.result && (
          <div ref={resultRef} className="bx-pbresult mt-4 space-y-3 scroll-mt-20">
            <div className="text-sm"><EnhancedMarkdown content={pb.result.output} /></div>
            <WikiUsed pages={pb.result.wiki_pages} />
            <div className="flex items-center gap-3">
              <button type="button" onClick={() => void pb.save()} disabled={pb.saved || pb.saving}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-primary text-white text-sm font-medium hover:bg-primary-hover disabled:opacity-50">
                {pb.saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />} {pb.saved ? 'Saved as note' : pb.saving ? 'Saving…' : 'Save as note'}
              </button>
              <span className="text-xs text-apple-gray-500">Draft from the local model, based on what Bublex knows about {account.name}. Check before you use it.</span>
            </div>
            {onContinue && <ContinueInChat result={pb.result} busy={continueBusy} onContinue={onContinue} />}
          </div>
        )}
      </div>
      {pb.error && <p className="mt-3 text-sm text-error" role="alert">{pb.error}</p>}
    </div>
  );
}
