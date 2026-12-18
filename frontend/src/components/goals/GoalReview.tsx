import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft, ArrowRight, Building2, Check, ChevronDown, ChevronLeft, ChevronRight, ClipboardCheck, Download, Eraser, GitMerge, Plus, RefreshCw, Scissors, Send, Sparkles, Undo2, UserRound, X,
} from 'lucide-react';
import AiBubbles from '../common/AiBubbles';
import AiStopButton from '../common/AiStopButton';
import { useCancelableRequest } from '../../hooks/useCancelableRequest';
import { isAiStopped } from '../../utils/ai/aiStop';
import AiModelPill from '../common/AiModelPill';
import MarkdownView from '../common/MarkdownView';
import { showToast } from '../common/Toast';
import { showUndoToast } from '../common/UndoToast';
import { ACCOUNT_NAME_CLASS } from '../../utils/account/accountMask';
import { getJSON, setJSON } from '../../utils/storage';
import AccountPickerModal from '../common/AccountPickerModal';
import { PersonalLock } from '../common/IncludePrivateChip';
import { getAccounts, getClusters } from '../../services/api/accounts.api';
import type { Account, Cluster } from '../../types';
import {
  answerReviewQuestion, applyReviewProposal, dismissReviewProposal, getGoalReview, getGoalReviews, rejudgeReview, revertReviewProposal,
  revertReviewQuestion, revertReviewStatus, setReviewStatus, skipReviewQuestion, startGoalReview, stopGoalReview,
  type GoalReview as Review, type GoalStatus, type ReviewMode, type ReviewProposal, type ReviewQuestion, type ReviewStatus, type ReviewStrictness,
} from '../../services/api/goals.api';
import { ACHIEVEMENT_LIMIT, achievementLength, lengthTone, STATUS_LABEL } from '../../utils/goals/goals';
import {
  allDecided, answerKey, answerText, apiDetail, applyLabel, firstQuestion, firstStep, groupProposals, nextOpenQuestion, progressText,
  proposalDoneLabel, proposalKindLabel, REVIEW_STEPS, stageLabel, STEP_LABEL, stepAfterAnalysis, stepCounts, STRICTNESS_LEVELS, type ReviewStep,
} from '../../utils/goals/review';

interface Props {
  year: number;
  years: number[];
  onYear: (year: number) => void;
  /** Close the review and show the goals again (they are reloaded). */
  onBack: () => void;
  onExport: () => void;
  exporting: boolean;
}

/**
 * The year review: one analysis run in the background, then three things to work through. Proposals that merge
 * entries, the critical questions (one at a time, three answers, the first is the recommendation) and a status per
 * goal. Everything it changes can be taken back.
 */
export default function GoalReview({ year, years, onYear, onBack, onExport, exporting }: Props) {
  const [run, setRun] = useState<Review | null>(null);
  // the newest run when it was stopped or failed while an older finished one is shown
  const [notice, setNotice] = useState<Review | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [step, setStep] = useState<ReviewStep>('analyse');
  const [scan, setScan] = useState(false);
  // what the scan looks through: some accounts (empty = all) and whether personal (private) accounts count
  const [accountIds, setAccountIds] = useState<number[]>([]);
  const [includePrivate, setIncludePrivate] = useState(true);
  // how hard the reviewer reads the goals (remembered per window)
  const [strictness, setStrictness] = useState<ReviewStrictness>(() => getJSON<ReviewStrictness>('goalReviewStrictness', 'medium'));
  const [starting, setStarting] = useState(false);

  useEffect(() => {
    let alive = true;
    setLoaded(false);
    setRun(null);
    setError(null);
    getGoalReviews(year)
      .then((out) => {
        if (!alive) return;
        // a stopped or failed run does not hide the last finished one: its proposals and answers stay usable
        const shown = out.ready ?? out.latest;
        setRun(shown);
        setNotice(out.ready ? out.latest : null);
        setStep(firstStep(shown));
      })
      .catch((err) => { if (alive) setError(apiDetail(err, 'The year review could not be loaded.')); })
      .finally(() => { if (alive) setLoaded(true); });
    return () => { alive = false; };
  }, [year]);

  // while the analysis runs: ask every 2 s until it is ready or failed
  const runId = run?.id ?? null;
  const running = run?.status === 'running';
  useEffect(() => {
    if (!running || runId == null) return undefined;
    const timer = window.setInterval(async () => {
      const next = await getGoalReview(runId).catch(() => null);
      if (!next) return;
      setRun(next);
      if (next.status === 'failed') showToast('The analysis stopped with an error.', 'error');
      if (next.status === 'stopped') showToast('The analysis was stopped. Nothing was changed.', 'info');
      if (next.status === 'failed' || next.status === 'stopped') { // back to the last finished review, if there is one
        const out = await getGoalReviews(year).catch(() => null);
        if (out?.ready) { setRun(out.ready); setNotice(out.latest); }
      }
    }, 2000);
    return () => window.clearInterval(timer);
  }, [running, runId, year]);

  const start = async (mode: ReviewMode = 'full') => {
    setStarting(true);
    try {
      const looks = scan && mode === 'full';
      setNotice(null);
      setRun(await startGoalReview(year, looks, { mode, strictness, ...(looks ? { account_ids: accountIds, include_private: includePrivate } : {}) }));
      setStep('analyse');
    } catch (err) {
      showToast(apiDetail(err, 'The analysis could not start.'), 'error');
    } finally {
      setStarting(false);
    }
  };

  const counts = useMemo(() => stepCounts(run), [run]);
  const ready = run?.status === 'ready';

  return (
    <div className="gl-yr" data-testid="goal-review">
      <header className="gl-head">
        <div className="gl-head-tx">
          <p className="gl-kicker">Your year</p>
          <h1><ClipboardCheck aria-hidden="true" /> Year review</h1>
          <p className="gl-sub">From a year of notes to a self-assessment your manager can read.</p>
        </div>
        <div className="gl-head-act">
          <div className="gl-years" role="tablist" aria-label="Year">
            {years.map((y) => (
              <button key={y} type="button" role="tab" aria-selected={y === year} className={y === year ? 'is-on' : ''} onClick={() => onYear(y)}>{y}</button>
            ))}
          </div>
          <button type="button" className="gl-tool" onClick={onBack} data-testid="goal-review-back"><ArrowLeft /> Back to goals</button>
        </div>
      </header>

      <nav className="gl-yr-steps" aria-label="Steps of the year review">
        {REVIEW_STEPS.map((s, i) => {
          const disabled = s !== 'analyse' && !ready;
          return (
            <button key={s} type="button" className={`gl-yr-step${step === s ? ' is-on' : ''}`} aria-current={step === s ? 'step' : undefined}
              disabled={disabled} onClick={() => setStep(s)} data-testid={`goal-review-step-${s}`}
              title={disabled ? 'Run the analysis first' : undefined}>
              <i aria-hidden="true">{ready && s !== 'analyse' && counts[s] === 0 ? <Check /> : i + 1}</i>
              <span>{STEP_LABEL[s]}</span>
              {counts[s] > 0 && <b className="gl-count" title={`${counts[s]} open`}>{counts[s]}</b>}
            </button>
          );
        })}
      </nav>

      {error && <div className="gl-card gl-error" role="alert">{error}</div>}
      {notice && step === 'analyse' && (
        <div className={`gl-yr-failed${notice.status === 'stopped' ? ' is-stopped' : ''}`} role="status" data-testid="goal-review-notice">
          <b>{notice.status === 'stopped' ? 'The last analysis was stopped.' : 'The last analysis did not finish.'}</b>
          <span>{notice.error} Below is the review before it.</span>
        </div>
      )}
      {!loaded && <div className="gl-card"><AiBubbles variant="field" label="Gathering the year review…" /></div>}

      {loaded && !error && step === 'analyse' && (
        <AnalyseStep run={run} year={year} scan={scan} onScan={setScan} starting={starting} onStart={() => void start()}
          accountIds={accountIds} onAccountIds={setAccountIds} includePrivate={includePrivate} onIncludePrivate={setIncludePrivate}
          strictness={strictness} onStrictness={(v) => { setStrictness(v); setJSON('goalReviewStrictness', v); }} onReviewOnly={() => void start('review')}
          onStop={() => { if (run) void stopGoalReview(run.id).then(setRun).catch((err) => showToast(apiDetail(err, 'It could not be stopped.'), 'error')); }}
          onNext={() => run && setStep(stepAfterAnalysis(run))} />
      )}
      {loaded && ready && run && step === 'merge' && <MergeStep run={run} onRun={setRun} onNext={() => setStep('questions')} />}
      {loaded && ready && run && step === 'questions' && <QuestionStep run={run} onRun={setRun} onNext={() => setStep('status')} />}
      {loaded && ready && run && step === 'status' && <StatusStep run={run} onRun={setRun} onBack={onBack} onExport={onExport} exporting={exporting} year={year} />}
    </div>
  );
}

/** One sentence on which accounts the analysis looks through. */
function scopeText(ids: number[], offered: Account[], clusters: Cluster[]): string {
  if (ids.length === 0) return 'All accounts.';
  const cluster = clusters.find((c) => {
    const own = (c.accounts ?? []).map((a) => a.id).filter((id) => offered.some((o) => o.id === id));
    return own.length === ids.length && own.every((id) => ids.includes(id));
  });
  if (cluster) return `${cluster.name}: ${ids.length} accounts.`;
  const names = offered.filter((a) => ids.includes(a.id)).map((a) => a.name);
  return `${ids.length} account${ids.length === 1 ? '' : 's'}: ${names.slice(0, 3).join(', ')}${names.length > 3 ? ` and ${names.length - 3} more` : ''}.`;
}

// ---------------------------------------------------------------- step 1: analyse

function AnalyseStep({ run, year, scan, onScan, starting, onStart, onNext, accountIds, onAccountIds, includePrivate, onIncludePrivate, strictness, onStrictness, onReviewOnly, onStop }: {
  strictness: ReviewStrictness; onStrictness: (v: ReviewStrictness) => void; onReviewOnly: () => void; onStop: () => void;
  run: Review | null; year: number; scan: boolean; onScan: (v: boolean) => void; starting: boolean; onStart: () => void; onNext: () => void;
  accountIds: number[]; onAccountIds: (ids: number[]) => void; includePrivate: boolean; onIncludePrivate: (v: boolean) => void;
}) {
  const running = run?.status === 'running';
  const [accounts, setAccounts] = useState<Account[] | null>(null);
  const [clusters, setClusters] = useState<Cluster[]>([]);
  const [picker, setPicker] = useState(false);
  // the accounts and clusters are only needed once "look through my notes" is ticked
  useEffect(() => {
    if (!scan || accounts) return;
    let alive = true;
    Promise.all([getAccounts({ exclude_personal: false }), getClusters().catch(() => [] as Cluster[])])
      .then(([list, groups]) => { if (alive) { setAccounts(list); setClusters(groups.filter((c) => !c.archived_at && (c.accounts?.length ?? 0) > 0)); } })
      .catch(() => { if (alive) setAccounts([]); });
    return () => { alive = false; };
  }, [scan, accounts]);
  const offered = useMemo(() => (accounts ?? []).filter((a) => includePrivate || !a.is_personal), [accounts, includePrivate]);
  // personal accounts drop out of the choice when they are switched off
  useEffect(() => {
    if (includePrivate || !accounts) return;
    const allowed = new Set(accounts.filter((a) => !a.is_personal).map((a) => a.id));
    if (accountIds.some((id) => !allowed.has(id))) onAccountIds(accountIds.filter((id) => allowed.has(id)));
  }, [includePrivate, accounts, accountIds, onAccountIds]);
  const scopeLabel = scopeText(accountIds, offered, clusters);
  return (
    <section className="gl-card gl-yr-panel" aria-labelledby="gl-yr-analyse-h">
      <h2 id="gl-yr-analyse-h">Analyse {year}</h2>
      <p className="gl-yr-lead">
        The AI reads what counts for each goal, puts entries that tell the same story into one and asks the questions a manager would ask.
        Nothing is changed yet: you decide on every proposal afterwards, and each change can be taken back.
      </p>

      {running && run && (
        <div className="gl-yr-wait" data-testid="goal-review-running">
          <AiBubbles variant="field" label={run.stopping ? 'Stopping after the current step…' : `${stageLabel(run.stage)}${progressText(run) ? ` · ${progressText(run)}` : ''}`} />
          <p className="gl-hint">
            It runs in the background: you can leave this page or work on, and come back any time{run.model ? ` (${run.model})` : ''}.
          </p>
          <button type="button" className="gl-tool gl-sm" onClick={onStop} disabled={!!run.stopping} data-testid="goal-review-stop"
            title="Stop the analysis. Nothing has been changed yet; the AI call that is on its way still finishes.">
            <X /> {run.stopping ? 'Stopping…' : 'Stop the analysis'}
          </button>
        </div>
      )}

      {!running && (
        <div className="gl-yr-start">
          <label className="gl-yr-check">
            <input type="checkbox" checked={scan} onChange={(e) => onScan(e.target.checked)} data-testid="goal-review-scan" />
            <span>Look through my notes and activities of {year} first (takes longer, for example over lunch)</span>
          </label>
          {scan && (
            <div className="gl-yr-scope" data-testid="goal-review-scope">
              <div className="gl-yr-scope-row">
                <span className="gl-yr-scope-h">Accounts</span>
                <button type="button" className={`gl-yr-pick${accountIds.length === 0 ? ' is-on' : ''}`} onClick={() => onAccountIds([])} data-testid="goal-review-all-accounts">All accounts</button>
                {clusters.map((c) => {
                  const ids = (c.accounts ?? []).map((a) => a.id).filter((id) => offered.some((o) => o.id === id));
                  const on = ids.length > 0 && ids.length === accountIds.length && ids.every((id) => accountIds.includes(id));
                  return ids.length > 0 && (
                    <button key={c.id} type="button" className={`gl-yr-pick${on ? ' is-on' : ''}`} onClick={() => onAccountIds(on ? [] : ids)}
                      title={`Only the ${ids.length} accounts of ${c.name}`}>{c.name}</button>
                  );
                })}
                <button type="button" className="gl-tool gl-sm" onClick={() => setPicker(true)} disabled={!accounts} data-testid="goal-review-pick-accounts">
                  <Building2 /> {accounts ? 'Choose accounts…' : 'Gathering accounts…'}
                </button>
              </div>
              <label className="gl-yr-check">
                <input type="checkbox" checked={includePrivate} onChange={(e) => onIncludePrivate(e.target.checked)} data-testid="goal-review-private" />
                <span><PersonalLock className="!ml-0" /> Also my private accounts (for example learning in my own time)</span>
              </label>
              <p className="gl-hint" data-testid="goal-review-scope-text">
                {scopeLabel} Only notes and completed activities of {year}. Sensitive notes are never read: add what counts from them by hand.
                The name of a private account is never sent to the AI or written into a text.
              </p>
            </div>
          )}
          <div className="gl-yr-level" role="radiogroup" aria-label="How strict the reviewer is">
            <span className="gl-yr-scope-h">Reviewer</span>
            {STRICTNESS_LEVELS.map((l) => (
              <button key={l.value} type="button" role="radio" aria-checked={strictness === l.value} className={`gl-yr-pick${strictness === l.value ? ' is-on' : ''}`}
                onClick={() => onStrictness(l.value)} title={l.hint} data-testid={`goal-review-level-${l.value}`}>{l.label}</button>
            ))}
            <span className="gl-hint">{STRICTNESS_LEVELS.find((l) => l.value === strictness)?.hint}</span>
          </div>
          <div className="gl-yr-start-row">
            <button data-ai-control type="button" className="gl-pri" onClick={onStart} disabled={starting} data-testid="goal-review-start">
              {starting ? <AiBubbles variant="dots" label="Starting" /> : run ? <RefreshCw /> : <Sparkles />}
              {run ? 'Analyse again' : 'Start analysis'}
            </button>
            <button type="button" className="gl-tool" onClick={onReviewOnly} disabled={starting} data-testid="goal-review-only"
              title="The reviewer alone: asks the critical questions and judges each goal again. Your entries stay as they are, and what you answered before is not asked again.">
              <ClipboardCheck /> Reviewer only
            </button>
            <AiModelPill feature="goal_review" className="gl-model" />
          </div>
          <p className="gl-hint">
            <b>Reviewer only</b> skips the merging: use it as often as you like once your entries are in place. It compares its verdict with the last review.
          </p>
        </div>
      )}

      {picker && accounts && (
        <AccountPickerModal accounts={offered} selectedIds={accountIds} title={`Accounts to look through (${year})`}
          onToggle={(id) => onAccountIds(accountIds.includes(id) ? accountIds.filter((x) => x !== id) : [...accountIds, id])}
          onClear={() => onAccountIds([])} onClose={() => setPicker(false)} />
      )}

      {run?.status === 'stopped' && (
        <div className="gl-yr-failed is-stopped" role="status" data-testid="goal-review-stopped">
          <b>The analysis was stopped.</b>
          <span>{run.error || 'No entry was changed.'}</span>
        </div>
      )}

      {run?.status === 'failed' && (
        <div className="gl-yr-failed" role="alert" data-testid="goal-review-failed">
          <b>The last analysis did not finish.</b>
          <span>{run.error || 'No reason was given.'}</span>
          <button type="button" className="gl-tool gl-sm" onClick={onStart} disabled={starting}><RefreshCw /> Try again</button>
        </div>
      )}

      {run?.status === 'ready' && (
        <>
          {run.summary_md
            ? <div className="gl-yr-md" data-testid="goal-review-summary"><MarkdownView>{run.summary_md}</MarkdownView></div>
            : <p className="gl-none">The analysis is done.</p>}
          {(run.errors ?? []).length > 0 && (
            <div className="gl-yr-failed" role="status" data-testid="goal-review-errors">
              <b>The AI did not answer for every goal.</b>
              <span>{(run.errors ?? []).join(' · ')}</span>
            </div>
          )}
          <div className="gl-yr-foot">
            <button type="button" className="gl-pri" onClick={onNext} data-testid="goal-review-continue">
              {(run.proposals ?? []).length > 0 ? 'Start with the proposals' : (run.questions ?? []).length > 0 ? 'Go to the questions' : 'Go to the status'} <ArrowRight />
            </button>
          </div>
        </>
      )}
    </section>
  );
}

// ---------------------------------------------------------------- step 2: merge

function MergeStep({ run, onRun, onNext }: { run: Review; onRun: (r: Review) => void; onNext: () => void }) {
  const proposals = run.proposals ?? [];
  const groups = useMemo(() => groupProposals(proposals), [proposals]);
  const open = proposals.filter((p) => p.state === 'open').length;
  if (proposals.length === 0) {
    return (
      <section className="gl-card gl-yr-panel">
        <h2>Nothing to merge</h2>
        <p className="gl-yr-lead">Every entry stands on its own, and no text points at a note.</p>
        <div className="gl-yr-foot"><button type="button" className="gl-pri" onClick={onNext}>Go to the questions <ArrowRight /></button></div>
      </section>
    );
  }
  return (
    <div className="gl-yr-merge">
      <p className="gl-yr-intro">
        A few dense entries read better than many small ones. Change the text where you like, then merge, or leave the entries as they are.
      </p>
      {groups.map((group) => (
        <section key={group.key} className="gl-yr-group" aria-label={group.title}>
          <h2 className="gl-yr-group-h">{group.title}<span className="gl-group-n">{group.proposals.length}</span></h2>
          {group.proposals.map((p) => <ProposalCard key={p.id} runId={run.id} proposal={p} onRun={onRun} />)}
        </section>
      ))}
      <div className="gl-yr-foot">
        <span className="gl-hint">{open > 0 ? `${open} still open` : 'All proposals are decided.'}</span>
        <button type="button" className={open > 0 ? 'gl-tool' : 'gl-pri'} onClick={onNext} data-testid="goal-review-to-questions">Go to the questions <ArrowRight /></button>
      </div>
    </div>
  );
}

function KindIcon({ kind }: { kind: ReviewProposal['kind'] }) {
  if (kind === 'merge') return <GitMerge aria-hidden="true" />;
  if (kind === 'clean') return <Eraser aria-hidden="true" />;
  if (kind === 'split') return <Scissors aria-hidden="true" />;
  return <Plus aria-hidden="true" />;
}

function ProposalCard({ runId, proposal: p, onRun }: { runId: number; proposal: ReviewProposal; onRun: (r: Review) => void }) {
  const [title, setTitle] = useState(p.title);
  const [text, setText] = useState(p.description ?? '');
  const [busy, setBusy] = useState<'apply' | 'dismiss' | 'revert' | null>(null);
  const [showMembers, setShowMembers] = useState(false);
  // an answer to a question can rewrite an open proposal: take the new text over
  useEffect(() => { setTitle(p.title); setText(p.description ?? ''); }, [p.title, p.description]);

  const act = async (what: 'apply' | 'dismiss' | 'revert') => {
    setBusy(what);
    try {
      if (what === 'apply') onRun(await applyReviewProposal(runId, p.id, p.kind === 'clean' ? {} : { title: title.trim(), description: text.trim() || null }));
      else if (what === 'dismiss') onRun(await dismissReviewProposal(runId, p.id));
      else onRun(await revertReviewProposal(runId, p.id));
    } catch (err) {
      showToast(apiDetail(err, what === 'revert' ? 'It could not be taken back.' : 'The proposal could not be saved.'), 'error');
    } finally {
      setBusy(null);
    }
  };

  if (p.state !== 'open') {
    return (
      <div className={`gl-card gl-yr-done is-${p.state}`} data-testid="review-proposal" data-state={p.state}>
        <span className="gl-yr-done-ic">{p.state === 'applied' ? <Check aria-hidden="true" /> : <KindIcon kind={p.kind} />}</span>
        <span className="gl-yr-done-tx"><b>{proposalDoneLabel(p)}</b><span>{p.title}</span></span>
        <button type="button" className="gl-tool gl-sm" onClick={() => void act('revert')} disabled={busy !== null} title="Take it back: the entries are as before">
          {busy === 'revert' ? <AiBubbles variant="dots" label="Taking it back" /> : <Undo2 />} Undo
        </button>
      </div>
    );
  }

  const length = achievementLength({ title, description: text || null });
  const tone = lengthTone(length);
  const editable = p.kind === 'merge' || p.kind === 'add';
  return (
    <article className={`gl-card gl-yr-prop is-${p.kind}`} data-testid="review-proposal" data-state="open">
      <header className="gl-yr-prop-h">
        <span className={`gl-yr-kind is-${p.kind}`}><KindIcon kind={p.kind} />{proposalKindLabel(p)}</span>
        {p.private && <span className="gl-yr-private" title="Rests on a note of a private account; its name is not part of the text"><PersonalLock className="!ml-0 !mr-0.5" /> Private</span>}
        {p.accounts.length > 0 && (
          <span className="gl-yr-accounts">{p.accounts.slice(0, 3).map((a) => <span key={a} className={ACCOUNT_NAME_CLASS}>{a}</span>)}{p.accounts.length > 3 && <span>+{p.accounts.length - 3}</span>}</span>
        )}
      </header>

      {editable ? (
        <>
          <label className="gl-field">
            <span>Title</span>
            <input value={title} maxLength={200} onChange={(e) => setTitle(e.target.value)} aria-label="Title of the entry" />
          </label>
          <label className="gl-field">
            <span>Text</span>
            <textarea value={text} rows={Math.min(12, Math.max(4, Math.ceil(text.length / 110)))} onChange={(e) => setText(e.target.value)} aria-label="Text of the entry" />
          </label>
          <p className={`gl-count-chars is-${tone}`} title="Title and text together, as they are copied into your goal tool">{length} / {ACHIEVEMENT_LIMIT}</p>
        </>
      ) : (
        <>
          <b className="gl-yr-prop-title">{p.title}</b>
          {p.description && <p className="gl-yr-prop-text">{p.description}</p>}
          {p.kind === 'split' && (p.parts ?? []).map((part, i) => (
            <div key={i} className="gl-yr-part" data-testid="review-split-part">
              <b>{i + 1}. {part.title}</b>
              {part.description && <p>{part.description}</p>}
              <span className="gl-count-chars is-ok">{achievementLength({ title: part.title, description: part.description })} / {ACHIEVEMENT_LIMIT}</span>
            </div>
          ))}
        </>
      )}

      {(p.people.length > 0 || p.customers.length > 0) && (
        <div className="gl-yr-chips" aria-label="People named in the text">
          {p.people.map((name) => <span key={`p-${name}`} className="gl-yr-chip is-person" title="Colleague"><UserRound aria-hidden="true" />{name}</span>)}
          {p.customers.map((name) => <span key={`c-${name}`} className="gl-yr-chip is-customer" title="Customer contact"><Building2 aria-hidden="true" />{name}</span>)}
        </div>
      )}

      {p.members.length > 0 && (
        <div className="gl-yr-members">
          <button type="button" className="gl-ghost" onClick={() => setShowMembers((v) => !v)} aria-expanded={showMembers}>
            {showMembers ? <ChevronDown /> : <ChevronRight />}
            {p.kind === 'merge' ? `Replaces ${p.members.length} entries` : p.kind === 'clean' ? `${p.members.length} ${p.members.length === 1 ? 'entry' : 'entries'}` : 'From this suggestion'}
          </button>
          {showMembers && (
            <ul>
              {p.members.map((m) => <li key={m.id}>{m.title}{m.state === 'suggested' && <em> · suggestion</em>}</li>)}
            </ul>
          )}
        </div>
      )}

      <footer className="gl-yr-prop-foot">
        <button type="button" className="gl-pri gl-sm" onClick={() => void act('apply')} disabled={busy !== null || (editable && (!title.trim() || tone === 'over'))}
          title={editable && tone === 'over' ? `Shorten it to ${ACHIEVEMENT_LIMIT} characters first` : undefined} data-testid="review-proposal-apply">
          {busy === 'apply' ? <AiBubbles variant="dots" label="Saving" /> : <KindIcon kind={p.kind} />} {applyLabel(p)}
        </button>
        <button type="button" className="gl-tool gl-sm" onClick={() => void act('dismiss')} disabled={busy !== null} data-testid="review-proposal-dismiss">Keep as it is</button>
      </footer>
    </article>
  );
}

// ---------------------------------------------------------------- step 3: questions, one at a time

function QuestionStep({ run, onRun, onNext }: { run: Review; onRun: (r: Review) => void; onNext: () => void }) {
  const questions = run.questions ?? [];
  const [index, setIndex] = useState(() => firstQuestion(questions));
  const [busy, setBusy] = useState<number | 'own' | 'skip' | 'revert' | null>(null);
  const request = useCancelableRequest(); // the Stop button while an answer is saved and the AI rewrites the entry
  const [own, setOwn] = useState('');
  const at = Math.min(index, Math.max(0, questions.length - 1));
  const q: ReviewQuestion | undefined = questions[at];
  const open = questions.filter((x) => x.state === 'open').length;

  const moveOn = (next: Review, from: number) => {
    const list = next.questions ?? [];
    const target = nextOpenQuestion(list, from);
    if (target >= 0 && target !== from) setIndex(target);
  };

  const answer = async (option: number | null) => {
    if (!q || busy !== null) return;
    const text = own.trim() || null;
    if (option === null && !text) return;
    setBusy(option === null ? 'own' : option);
    const signal = request.start();
    try {
      const next = await answerReviewQuestion(run.id, q.id, { option, text }, signal);
      onRun(next);
      setOwn('');
      const saved = (next.questions ?? []).find((x) => x.id === q.id);
      showToast(saved?.result || 'Answer saved.', 'success');
      moveOn(next, at);
    } catch (err) {
      // stopped: the question is still open, the entry is unchanged and your own text stays in the field
      if (!isAiStopped(err)) showToast(apiDetail(err, 'The answer could not be saved.'), 'error');
    } finally {
      if (!signal.aborted) setBusy(null);
    }
  };
  const stopAnswer = () => { request.stop(); setBusy(null); };
  const skip = async () => {
    if (!q || busy !== null) return;
    setBusy('skip');
    try {
      const next = await skipReviewQuestion(run.id, q.id);
      onRun(next);
      moveOn(next, at);
    } catch (err) {
      showToast(apiDetail(err, 'The question could not be skipped.'), 'error');
    } finally {
      setBusy(null);
    }
  };
  const takeBack = async () => {
    if (!q || busy !== null) return;
    setBusy('revert');
    try {
      onRun(await revertReviewQuestion(run.id, q.id));
    } catch (err) {
      showToast(apiDetail(err, 'The answer could not be taken back.'), 'error');
    } finally {
      setBusy(null);
    }
  };

  // keys 1, 2, 3 pick an answer, unless the user is typing
  const answerRef = useRef(answer);
  answerRef.current = answer;
  const canKey = Boolean(q && q.state === 'open' && busy === null);
  const optionCount = q?.options.length ?? 0;
  useEffect(() => {
    if (!canKey) return undefined;
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName))) return;
      const picked = answerKey(e, optionCount);
      if (picked === null) return;
      e.preventDefault();
      void answerRef.current(picked);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [canKey, optionCount]);

  if (!q) {
    return (
      <section className="gl-card gl-yr-panel">
        <h2>No questions</h2>
        <p className="gl-yr-lead">The reviewer found nothing a manager would question.</p>
        <div className="gl-yr-foot"><button type="button" className="gl-pri" onClick={onNext}>Go to the status <ArrowRight /></button></div>
      </section>
    );
  }

  return (
    <div className="gl-yr-q-wrap">
      <div className="gl-yr-q-nav">
        <button type="button" className="gl-icon" onClick={() => setIndex(Math.max(0, at - 1))} disabled={at === 0 || busy !== null} aria-label="Previous question" title="Previous question"><ChevronLeft /></button>
        <span className="gl-yr-q-count" data-testid="review-question-progress">{at + 1} of {questions.length}</span>
        <button type="button" className="gl-icon" onClick={() => setIndex(Math.min(questions.length - 1, at + 1))} disabled={at >= questions.length - 1 || busy !== null} aria-label="Next question" title="Next question"><ChevronRight /></button>
        <span className="gl-hint">{open > 0 ? `${open} still open` : 'All questions are answered or skipped.'}</span>
        {open === 0 && <button type="button" className="gl-pri gl-sm gl-yr-q-go" onClick={onNext} data-testid="goal-review-to-status">Go to the status <ArrowRight /></button>}
      </div>

      <section className="gl-card gl-yr-q" data-testid="review-question" data-state={q.state} aria-live="polite">
        <p className="gl-kicker">{q.goal_title || 'Goal'}</p>
        {q.entry_title && <p className="gl-yr-q-entry">About: <em>{q.entry_title}</em></p>}
        <h2 className="gl-yr-q-text">{q.question}</h2>
        {q.why && <p className="gl-yr-q-why">{q.why}</p>}

        {q.state === 'open' && (
          <>
            <div className="gl-yr-opts" role="group" aria-label="Answers">
              {q.options.map((o, i) => (
                <button key={i} type="button" className={`gl-yr-opt${o.recommended ? ' is-rec' : ''}${busy === i ? ' is-busy' : ''}`} disabled={busy !== null}
                  onClick={() => void answer(i)} data-testid={`review-answer-${i}`}>
                  <span className="gl-yr-opt-top">
                    <kbd aria-hidden="true">{i + 1}</kbd>
                    <b>{o.label}</b>
                    {o.recommended && <span className="gl-yr-rec">Recommended</span>}
                    {busy === i && <AiBubbles variant="dots" label="Saving the answer" />}
                  </span>
                  {o.description && <span className="gl-yr-opt-desc">{o.description}</span>}
                  {o.preview && <span className="gl-yr-opt-prev" title="How the entry would read with this answer">“{o.preview}”</span>}
                  {o.change && <span className="gl-yr-opt-change" title="The entry's text is rewritten with this answer"><Sparkles aria-hidden="true" />Rewrites the entry</span>}
                </button>
              ))}
            </div>
            <form className="gl-yr-own" onSubmit={(e) => { e.preventDefault(); void answer(null); }}>
              <label className="gl-field">
                <span>Or in your own words</span>
                <textarea value={own} rows={own.length > 90 ? 3 : 1} onChange={(e) => setOwn(e.target.value)} maxLength={1000} disabled={busy !== null}
                  placeholder="What really happened, in a sentence" data-testid="review-answer-own"
                  onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); void answer(null); } }} />
                {q.options.some((o) => o.preview || o.change) && (
                  <span className="gl-yr-drafts">
                    Start from an answer and adjust it:
                    {q.options.map((o, i) => (o.preview || o.change) && (
                      <button key={i} type="button" className="gl-yr-pick" disabled={busy !== null} onClick={() => setOwn(o.preview || o.change || '')}
                        title="Puts this wording into the field so you can change it before sending" data-testid={`review-draft-${i}`}>{i + 1} · {o.label}</button>
                    ))}
                  </span>
                )}
              </label>
              <button type="submit" className="gl-tool" disabled={busy !== null || !own.trim()}>
                {busy === 'own' ? <AiBubbles variant="dots" label="Saving the answer" /> : <Send />} Send
              </button>
              <button type="button" className="gl-ghost" onClick={() => void skip()} disabled={busy !== null} data-testid="review-question-skip">
                {busy === 'skip' ? <AiBubbles variant="dots" label="Skipping" /> : null} Skip
              </button>
            </form>
            {busy !== null && busy !== 'skip' && busy !== 'revert' && (
              <p className="gl-hint" role="status">Saving your answer. When it changes the text, the AI rewrites the entry; that can take a moment.{' '}
                <AiStopButton onStop={stopAnswer} title="Stop. The answer is not saved and the entry stays as it is." />
              </p>
            )}
          </>
        )}

        {q.state === 'answered' && (
          <div className="gl-yr-answered">
            <p><Check aria-hidden="true" /> <b>{answerText(q) || 'Answered'}</b></p>
            {q.result && <p className="gl-yr-result">{q.result}</p>}
            <button type="button" className="gl-tool gl-sm" onClick={() => void takeBack()} disabled={busy !== null} title="The text is as before; the question is open again">
              {busy === 'revert' ? <AiBubbles variant="dots" label="Taking it back" /> : <Undo2 />} Take back
            </button>
          </div>
        )}
        {q.state === 'skipped' && (
          <div className="gl-yr-answered is-skipped">
            <p>Skipped.</p>
            <button type="button" className="gl-tool gl-sm" onClick={() => void takeBack()} disabled={busy !== null}>
              {busy === 'revert' ? <AiBubbles variant="dots" label="Opening it again" /> : <Undo2 />} Answer it after all
            </button>
          </div>
        )}
      </section>
    </div>
  );
}

// ---------------------------------------------------------------- step 4: status per goal

function StatusStep({ run, onRun, onBack, onExport, exporting, year }: {
  run: Review; onRun: (r: Review) => void; onBack: () => void; onExport: () => void; exporting: boolean; year: number;
}) {
  const statuses = run.statuses ?? [];
  const [busy, setBusy] = useState<number | 'all' | null>(null);
  const request = useCancelableRequest(); // the Stop button while the AI judges again
  const [saving, setSaving] = useState<string | null>(null);
  const undecided = statuses.filter((s) => !s.chosen).length;

  const judge = async (goalId?: number) => {
    setBusy(goalId ?? 'all');
    const signal = request.start();
    try {
      onRun(await rejudgeReview(run.id, goalId, signal));
    } catch (err) {
      if (!isAiStopped(err)) showToast(apiDetail(err, 'The AI could not judge it again.'), 'error'); // stopped: the statuses stay as they were
    } finally {
      if (!signal.aborted) setBusy(null);
    }
  };
  const stopJudge = () => { request.stop(); setBusy(null); };
  const pick = async (s: ReviewStatus, status: GoalStatus) => {
    const before = (s.current ?? s.previous) as GoalStatus;
    setSaving(`${s.goal_id}:${status}`);
    try {
      onRun(await setReviewStatus(run.id, s.goal_id, status));
      if (before !== status) {
        showUndoToast({
          message: `"${s.goal_title ?? 'Goal'}": ${STATUS_LABEL[status]}.`,
          onUndo: async () => { try { onRun(await revertReviewStatus(run.id, s.goal_id)); } catch (err) { showToast(apiDetail(err, 'It could not be taken back.'), 'error'); } },
        });
      }
    } catch (err) {
      showToast(apiDetail(err, 'The status could not be set.'), 'error');
    } finally {
      setSaving(null);
    }
  };

  if (statuses.length === 0) {
    return <section className="gl-card gl-yr-panel"><h2>No goals to judge</h2><p className="gl-yr-lead">This review has no goals.</p></section>;
  }
  return (
    <div className="gl-yr-status">
      <div className="gl-yr-status-top">
        <p className="gl-yr-intro">Judged as a strict manager would, by the text of each goal. The first choice is the recommendation; you decide.</p>
        {undecided > 0 && (
          <button type="button" className="gl-tool gl-sm" onClick={() => void judge()} disabled={busy !== null}
            title="Judge every goal without a status again, now with the merged entries and your answers" data-testid="review-rejudge-all">
            {busy === 'all' ? <AiBubbles variant="dots" label="Judging again" /> : <RefreshCw />} Judge the open ones again
          </button>
        )}
      </div>
      <div className="gl-yr-status-grid">
        {statuses.map((s) => {
          const judging = busy === s.goal_id || (busy === 'all' && !s.chosen);
          const current = s.current ?? null;
          return (
            <article key={s.goal_id} className={`gl-card gl-yr-st${s.chosen ? ' is-set' : ''}`} data-testid="review-status" data-goal={s.goal_id}>
              <header>
                <b className="gl-yr-st-title">{s.goal_title || `Goal ${s.goal_id}`}</b>
                {s.recommended
                  ? <span className={`gl-status st-${s.recommended}`} title="The reviewer's recommendation">{STATUS_LABEL[s.recommended]}</span>
                  : <span className="gl-status" title="The AI could not judge this goal">No recommendation</span>}
              </header>
              {judging ? <div className="ai-wait-stack"><AiBubbles variant="field" label="Judging the goal again…" /><AiStopButton onStop={stopJudge} title="Stop. The statuses stay as they are." /></div> : (
                <>
                  {s.reason && <p className="gl-yr-st-reason">{s.reason}</p>}
                  {s.missing && <p className="gl-yr-st-missing"><b>What would still turn it:</b> {s.missing}</p>}
                </>
              )}
              <div className="gl-yr-st-opts" role="group" aria-label={`Status of ${s.goal_title ?? 'the goal'}`}>
                {s.options.map((o, i) => {
                  const on = s.chosen === o;
                  return (
                    <button key={o} type="button" className={`gl-yr-st-opt st-${o}${on ? ' is-on' : ''}${i === 0 && s.recommended ? ' is-rec' : ''}`} aria-pressed={on}
                      disabled={saving !== null || busy !== null} onClick={() => void pick(s, o)} data-testid={`review-status-${o}`}>
                      {saving === `${s.goal_id}:${o}` ? <AiBubbles variant="dots" label="Saving" /> : on ? <Check aria-hidden="true" /> : null}
                      {STATUS_LABEL[o]}
                      {i === 0 && s.recommended && <span className="gl-yr-rec">Recommended</span>}
                    </button>
                  );
                })}
              </div>
              <footer>
                <span className="gl-hint">{s.chosen ? `Set to ${STATUS_LABEL[s.chosen].toLowerCase()}.` : current ? `Now: ${STATUS_LABEL[current].toLowerCase()}.` : ''}</span>
                <button type="button" className="gl-ghost" onClick={() => void judge(s.goal_id)} disabled={busy !== null || saving !== null}
                  title="Judge this goal again, with the merged entries and your answers">
                  <RefreshCw /> Judge again
                </button>
              </footer>
            </article>
          );
        })}
      </div>
      {allDecided(statuses) && (
        <div className="gl-card gl-yr-closing" data-testid="goal-review-done">
          <span className="gl-yr-done-ic"><Check aria-hidden="true" /></span>
          <p><b>Every goal has its status.</b> The review of {year} is ready to hand over.</p>
          <button type="button" className="gl-tool" onClick={onExport} disabled={exporting}>
            {exporting ? <AiBubbles variant="dots" label="Exporting" /> : <Download />} Export {year}
          </button>
          <button type="button" className="gl-pri" onClick={onBack}><ArrowLeft /> Back to goals</button>
        </div>
      )}
    </div>
  );
}
