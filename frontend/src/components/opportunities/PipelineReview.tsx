/**
 * Weekly pipeline review (opened from the "Review" button on /opportunities)
 * ===========================================================================
 *
 * A focused sheet that walks card by card through the opportunities that need a look: open ones not
 * checked recently (oldest first), then open ones without an open activity. Every action uses the
 * existing endpoints (checked, update stage/outcome, create activity). The queue logic and the
 * summary text live in utils/opportunity/pipelineReview.ts. Progress is kept in sessionStorage so
 * leaving and coming back resumes; the finished summary can be stored for the manager report.
 */
import { showUndoToast } from '../common/UndoToast';
import AiBubbles from '../common/AiBubbles';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Check, ChevronLeft, ChevronRight, Copy, ExternalLink, FileText, Plus, SkipForward, X } from 'lucide-react';
import { showToast } from '../common/Toast';
import {
  getOpportunities, markOpportunityChecked, updateOpportunity, type Opportunity,
} from '../../services/api/opportunities.api';
import { createActionItem, getActionItems } from '../../services/api/action-items.api';
import { getNote } from '../../services/api/notes.api';
import type { ActionItem, Note, OpportunityOutcome, OpportunityStage } from '../../types';
import { ACCOUNT_NAME_CLASS } from '../../utils/account/accountMask';
import { STAGES, daysSince, formatMoney, statusLabel, todayIso } from '../../utils/opportunity/pipeline';
import {
  REVIEW_SUMMARY_KEY, buildReviewQueue, decodeProgress, emptyReviewLog, encodeStoredSummary,
  germanDate, reviewSummaryLines, reviewSummaryText, stageText, type ReviewLog, type ReviewReason,
} from '../../utils/opportunity/pipelineReview';
import { appStorage } from '../../utils/storage';

const PROGRESS_KEY = 'bxPipelineReviewProgress';

interface Props {
  staleDays: number;
  includePrivate?: boolean;
  onClose: () => void;
  /** Called after anything changed so the page reloads its totals. */
  onChanged: () => void;
}

const REASON_TEXT: Record<ReviewReason, string> = { stale: 'Not checked for a while', no_next_step: 'No open next step' };

export default function PipelineReview({ staleDays, includePrivate = false, onClose, onChanged }: Props) {
  const [opps, setOpps] = useState<Record<number, Opportunity>>({});
  const [activities, setActivities] = useState<Record<number, ActionItem>>({});
  const [reasons, setReasons] = useState<Record<number, ReviewReason>>({});
  const [ids, setIds] = useState<number[]>([]);
  const [index, setIndex] = useState(0);
  const [log, setLog] = useState<ReviewLog>(emptyReviewLog());
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<Note | null>(null);
  const [stepOpen, setStepOpen] = useState(false);
  const [stepTitle, setStepTitle] = useState('');
  const [stepDue, setStepDue] = useState('');
  const [pendingClosed, setPendingClosed] = useState(false);
  const [saved, setSaved] = useState(false);
  const sheetRef = useRef<HTMLDivElement>(null);

  // Load everything once and build (or resume) the queue.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const [list, acts] = await Promise.all([getOpportunities({ archived: false, include_private: includePrivate || undefined }), getActionItems({ include_private: includePrivate || undefined })]);
        if (cancelled) return;
        const byId = Object.fromEntries(list.map((o) => [o.id, o]));
        const actById = Object.fromEntries(acts.map((a) => [a.id, a]));
        const openActs = new Set(acts.filter((a) => (a.status === 'open' || a.status === 'in_progress') && !a.is_archived).map((a) => a.id));
        const queue = buildReviewQueue(list, openActs, staleDays);
        setOpps(byId); setActivities(actById);
        setReasons(Object.fromEntries(queue.map((e) => [e.opp.id, e.reason])));
        const resumed = decodeProgress(sessionStorage.getItem(PROGRESS_KEY), todayIso());
        if (resumed) {
          const keep = resumed.ids.filter((id) => byId[id]);
          setIds(keep); setIndex(Math.min(resumed.index, keep.length)); setLog(resumed.log);
          setReasons((r) => ({ ...Object.fromEntries(keep.map((id) => [id, 'stale' as ReviewReason])), ...r }));
        } else {
          setIds(queue.map((e) => e.opp.id));
        }
      } catch {
        showToast('Could not load the opportunities', 'error');
        onClose();
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [staleDays, includePrivate, onClose]);

  const total = ids.length;
  const done = index >= total;
  const opp = !done ? opps[ids[index]] : undefined;

  // Keep resume state while the review is under way, drop it at the end.
  useEffect(() => {
    if (loading) return;
    if (done) sessionStorage.removeItem(PROGRESS_KEY);
    else sessionStorage.setItem(PROGRESS_KEY, JSON.stringify({ ids, index, log, day: todayIso() }));
  }, [loading, done, ids, index, log]);

  // Last linked note: the newest of the three highest ids. Title and date only, never the content.
  useEffect(() => {
    setNote(null); setStepOpen(false); setStepTitle(''); setStepDue(''); setPendingClosed(false);
    if (!opp?.note_ids?.length) return;
    let cancelled = false;
    const last = [...opp.note_ids].sort((a, b) => b - a).slice(0, 3);
    Promise.all(last.map((id) => getNote(id).catch(() => null))).then((notes) => {
      if (cancelled) return;
      const valid = notes.filter((n): n is Note => !!n);
      valid.sort((a, b) => (b.created_at || '').localeCompare(a.created_at || ''));
      setNote(valid[0] ?? null);
    });
    return () => { cancelled = true; };
  }, [opp?.id]);

  const openActs = useMemo(
    () => (opp?.action_item_ids ?? []).map((id) => activities[id]).filter((a): a is ActionItem => !!a && (a.status === 'open' || a.status === 'in_progress') && !a.is_archived),
    [opp, activities],
  );

  const next = useCallback(() => setIndex((i) => Math.min(i + 1, total)), [total]);
  const prev = useCallback(() => setIndex((i) => Math.max(i - 1, 0)), []);

  const patchOpp = (updated: Opportunity) => setOpps((m) => ({ ...m, [updated.id]: updated }));

  const markChecked = useCallback(async () => {
    if (!opp || busy) return;
    setBusy(true);
    const before = opp.last_checked ?? null;
    try {
      patchOpp(await markOpportunityChecked(opp.id));
      setLog((l) => ({ ...l, checked: l.checked + 1 }));
      onChanged(); next();
      // One check = one opportunity; offer Undo so a click too many is easy to take back
      showUndoToast({
        message: `“${opp.title}” marked as checked today.`,
        onUndo: async () => {
          patchOpp(await updateOpportunity(opp.id, { last_checked: before }));
          setLog((l) => ({ ...l, checked: Math.max(0, l.checked - 1) }));
          onChanged();
        },
      });
    } catch { showToast('Could not mark it as checked', 'error'); } finally { setBusy(false); }
  }, [opp, busy, next, onChanged]);

  const skip = useCallback(() => {
    if (!opp) return;
    setLog((l) => ({ ...l, skipped: l.skipped + 1 }));
    next();
  }, [opp, next]);

  const changeStage = async (stage: OpportunityStage, outcome?: OpportunityOutcome) => {
    if (!opp || busy) return;
    if (stage === 'closed' && !outcome) { setPendingClosed(true); return; }
    setBusy(true);
    const from = stageText(opp.stage, opp.outcome);
    try {
      const updated = await updateOpportunity(opp.id, { stage, outcome: stage === 'closed' ? outcome : null, last_checked: todayIso() });
      patchOpp(updated);
      setPendingClosed(false);
      setLog((l) => ({ ...l, stageChanges: [...l.stageChanges, { title: opp.title, from, to: stageText(updated.stage, updated.outcome) }] }));
      onChanged();
      if (stage === 'closed') next();
    } catch { showToast('Could not change the stage', 'error'); } finally { setBusy(false); }
  };

  const addStep = async () => {
    if (!opp || busy || !stepTitle.trim()) return;
    setBusy(true);
    try {
      // Activities have no link to an opportunity in the API: tie it to the account and the last linked note.
      const created = await createActionItem({
        account_id: opp.account_id,
        title: stepTitle.trim(),
        note_ids: note ? [note.id] : undefined,
        due_date: stepDue || null,
      });
      setActivities((m) => ({ ...m, [created.id]: created }));
      // Link the step to the opportunity, so it counts as its next step from now on
      const linked = await updateOpportunity(opp.id, { action_item_ids: [...(opp.action_item_ids ?? []), created.id] });
      setOpps((m) => ({ ...m, [opp.id]: { ...m[opp.id], action_item_ids: linked.action_item_ids } }));
      setLog((l) => ({ ...l, nextSteps: [...l.nextSteps, { title: opp.title, step: created.title }] }));
      setStepTitle(''); setStepDue(''); setStepOpen(false);
      showToast('Next step added', 'success');
    } catch { showToast('Could not add the next step', 'error'); } finally { setBusy(false); }
  };

  // Keyboard: C checked, S skip, arrows, Esc closes (not while typing).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.preventDefault(); onClose(); return; }
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT')) return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      // a held key repeats: never let one long press check a whole row of opportunities
      if (e.repeat) return;
      const k = e.key.toLowerCase();
      if (k === 'c' && !done) { e.preventDefault(); markChecked(); }
      else if (k === 's' && !done) { e.preventDefault(); skip(); }
      else if (e.key === 'ArrowRight') { e.preventDefault(); next(); }
      else if (e.key === 'ArrowLeft') { e.preventDefault(); prev(); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [done, markChecked, skip, next, prev, onClose]);

  useEffect(() => { sheetRef.current?.focus(); }, [loading]);

  const summaryText = reviewSummaryText(log, total);
  const copySummary = async () => {
    try { await navigator.clipboard.writeText(summaryText); showToast('Summary copied', 'success'); }
    catch { showToast('Could not copy', 'error'); }
  };
  const addToReport = () => {
    appStorage.setItem(REVIEW_SUMMARY_KEY, encodeStoredSummary(summaryText));
    setSaved(true);
    showToast('Saved for the manager report', 'success');
  };

  const age = opp ? daysSince(opp.last_checked) : null;
  const stageIdx = opp?.stage ? STAGES.findIndex((s) => s.value === opp.stage) : -1;

  return (
    <div className="pr-overlay" role="dialog" aria-modal="true" aria-label="Pipeline review">
      <div className="pr-sheet" ref={sheetRef} tabIndex={-1}>
        <div className="pr-top">
          <b>Pipeline review</b>
          {!loading && total > 0 && !done && <span className="pr-prog">{index + 1} of {total}</span>}
          <div className="pr-bar" aria-hidden="true"><i style={{ width: `${total ? Math.min(100, (index / total) * 100) : 0}%` }} /></div>
          <span className="pr-keys">C checked · S skip · ← → · Esc</span>
          <button type="button" className="pr-x" onClick={onClose} aria-label="Close review"><X className="w-4 h-4" /></button>
        </div>

        {loading && <div className="pr-empty"><AiBubbles variant="field" label="Loading the pipeline…" /></div>}

        {!loading && total === 0 && (
          <div className="pr-empty"><b>Nothing to review</b><span>Every open opportunity was checked recently and has a next step.</span>
            <button type="button" className="pr-btn" onClick={onClose}>Close</button></div>
        )}

        {!loading && opp && (
          <div className="pr-card">
            <div className="pr-why">{REASON_TEXT[reasons[opp.id] ?? 'stale']}</div>
            <h2 className="pr-title">{opp.title}</h2>
            <div className="pr-sub">
              <span className={ACCOUNT_NAME_CLASS}>{opp.account_name}</span>
              <span className="pr-pill">{statusLabel(opp) || 'No stage'}</span>
            </div>

            <div className="pr-stepper" role="group" aria-label="Stage">
              {STAGES.map((s, i) => (
                <button key={s.value} type="button" disabled={busy}
                  className={`pr-st${i < stageIdx ? ' past' : ''}${i === stageIdx ? ' on' : ''}`}
                  onClick={() => changeStage(s.value)} title={`Move to ${s.label}`}>{s.label}</button>
              ))}
            </div>
            {pendingClosed && (
              <div className="pr-outcome">Closed as
                <button type="button" className="pr-btn won" onClick={() => changeStage('closed', 'won')}>Won</button>
                <button type="button" className="pr-btn lost" onClick={() => changeStage('closed', 'lost')}>Lost</button>
                <button type="button" className="pr-link" onClick={() => setPendingClosed(false)}>Cancel</button>
              </div>
            )}

            <div className="pr-facts">
              <div><small>Amount</small><b>{typeof opp.amount === 'number' ? formatMoney(opp.amount, opp.currency) : '–'}</b></div>
              <div><small>Last check</small><b>{age === null ? 'never' : age === 0 ? 'today' : `${age} days ago`}</b></div>
              <div><small>Last note</small>
                <b>{note ? (note.is_sensitive ? 'Sensitive note' : note.title) : (opp.note_ids?.length ? '…' : 'no note linked')}</b>
                {note && <em>{germanDate(new Date(note.created_at))}</em>}
              </div>
            </div>

            <div className="pr-acts">
              <small>Open activities</small>
              {openActs.length === 0 && <span className="pr-none">None. Add a next step below.</span>}
              {openActs.map((a) => (
                <div key={a.id} className="pr-act"><FileText className="w-3.5 h-3.5" />{a.title}{a.due_date && <em>{germanDate(new Date(`${a.due_date.slice(0, 10)}T00:00:00`))}</em>}</div>
              ))}
              {stepOpen && (
                <div className="pr-add">
                  <input autoFocus value={stepTitle} onChange={(e) => setStepTitle(e.target.value)} placeholder="Next step, e.g. call the sponsor" data-suggest
                    onKeyDown={(e) => { if (e.key === 'Enter') addStep(); }} />
                  <input type="date" value={stepDue} onChange={(e) => setStepDue(e.target.value)} aria-label="Due date" />
                  <button type="button" className="pr-btn" disabled={busy || !stepTitle.trim()} onClick={addStep}>Add</button>
                </div>
              )}
            </div>

            <div className="pr-foot">
              <button type="button" className="pr-btn pri" disabled={busy} onClick={markChecked}><Check className="w-4 h-4" /> Checked, nothing new</button>
              <button type="button" className="pr-btn" onClick={() => setStepOpen((v) => !v)}><Plus className="w-4 h-4" /> Add next step</button>
              {opp.link && <a className="pr-btn" href={opp.link} target="_blank" rel="noopener noreferrer"><ExternalLink className="w-4 h-4" /> {opp.is_salesforce ? 'Open in Salesforce' : 'Open link'}</a>}
              <button type="button" className="pr-btn" onClick={skip}><SkipForward className="w-4 h-4" /> Skip</button>
              <span className="pr-nav">
                <button type="button" className="pr-icon" onClick={prev} disabled={index === 0} aria-label="Previous"><ChevronLeft className="w-4 h-4" /></button>
                <button type="button" className="pr-icon" onClick={next} aria-label="Next"><ChevronRight className="w-4 h-4" /></button>
              </span>
            </div>
          </div>
        )}

        {!loading && total > 0 && done && (
          <div className="pr-card pr-end">
            <h2 className="pr-title">Review done</h2>
            <ol className="pr-lines">{reviewSummaryLines(log, total).map((l) => <li key={l}>{l}</li>)}</ol>
            <div className="pr-foot">
              <button type="button" className="pr-btn" onClick={copySummary}><Copy className="w-4 h-4" /> Copy</button>
              <button type="button" className="pr-btn pri" onClick={addToReport} disabled={saved}>{saved ? 'Saved for the report' : 'Add to manager report'}</button>
              <button type="button" className="pr-btn" onClick={prev}><ChevronLeft className="w-4 h-4" /> Back</button>
              <button type="button" className="pr-btn" onClick={onClose}>Close</button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
