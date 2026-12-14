import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Check, Plus, Sparkles, Trophy, X } from 'lucide-react';
import { useFeatureFlags } from '../../hooks/useFeatureFlags';
import AiBubbles from '../common/AiBubbles';
import { showUndoToast } from '../common/UndoToast';
import { acceptAchievement, createAchievement, deleteAchievement, dismissAchievement, getActivityGoals, getGoals, getNoteGoals, updateAchievement, type Goal, type GoalAchievement } from '../../services/api/goals.api';
import { AchievementReviewDialog, sourceOf, type ReviewSave } from './GoalDialogs';
import { useEscapeClose } from '../../hooks/useDialogClose';
import { freshAutoMatches } from '../../utils/goals/goals';

/** Achievements already announced with an Undo message in this session (so a reload does not repeat it). */
const announced = new Set<number>();
const POLL_MS = 2500;
const MAX_POLLS = 24; // about a minute: the check waits for autosave to be quiet, then asks the local AI

/**
 * Under the note title (and in the activity window): "Counts for <goal>" for every goal the note or activity counts
 * for, and "Might count for <goal>" (add or dismiss) for unclear matches. While the background check runs after a
 * save, the bubbles show it. A match that was added automatically while it is open is announced once with Undo.
 * "Goal" adds it to a goal of its year by hand; the achievement keeps the link back to the note or activity.
 */
export default function NoteGoalChips({ noteId, version, kind = 'note', year, sourceTitle, sourceAccount }: {
  noteId: number; version?: string | null; kind?: 'note' | 'activity'; year?: number;
  /** Shown in the review as where the achievement comes from. */
  sourceTitle?: string | null; sourceAccount?: string | null;
}) {
  const on = useFeatureFlags()('goals');
  const [rows, setRows] = useState<GoalAchievement[]>([]);
  const [checking, setChecking] = useState(false);
  const first = useRef(true);

  useEffect(() => {
    if (!on) return;
    let alive = true;
    let polls = 0;
    let timer: number | undefined;
    const initial = first.current;
    first.current = false;
    const tick = async () => {
      try {
        const res = kind === 'note' ? await getNoteGoals(noteId) : await getActivityGoals(noteId);
        if (!alive) return;
        setRows(res.achievements);
        setChecking(res.checking);
        const fresh = freshAutoMatches(res.achievements, announced);
        fresh.forEach((a) => announced.add(a.id));
        // only announce what appeared while the note was open (not old matches on first open)
        if (!initial || polls > 0) {
          fresh.forEach((a) => showUndoToast({
            message: `Counts for your goal "${a.goal_title}" now.`,
            onUndo: async () => { await dismissAchievement(a.id); setRows((r) => r.filter((x) => x.id !== a.id)); },
          }));
        }
        if (res.checking && polls < MAX_POLLS) {
          polls += 1;
          timer = window.setTimeout(() => void tick(), POLL_MS);
        }
      } catch {
        if (alive) setChecking(false);
      }
    };
    void tick();
    return () => { alive = false; if (timer) window.clearTimeout(timer); };
  }, [noteId, version, on, kind]);

  // "Goal": pick a goal of the year by hand
  const pickRef = useRef<HTMLSpanElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const [picking, setPicking] = useState(false);
  const [goals, setGoals] = useState<Goal[] | null>(null);
  const pickYear = year ?? new Date().getFullYear();
  useEscapeClose(() => setPicking(false), picking);
  // keyboard: the first goal gets the focus when the menu opens
  useEffect(() => {
    if (!picking || goals === null) return;
    const t = window.setTimeout(() => menuRef.current?.querySelector<HTMLButtonElement>('button[role="menuitem"]:not([disabled])')?.focus(), 0);
    return () => window.clearTimeout(t);
  }, [picking, goals]);
  useEffect(() => {
    if (!picking) return undefined;
    const close = (e: MouseEvent) => { if (pickRef.current && !pickRef.current.contains(e.target as Node)) setPicking(false); };
    const onScroll = (e: Event) => { if (!(e.target instanceof Node && pickRef.current?.contains(e.target))) setPicking(false); };
    document.addEventListener('mousedown', close);
    window.addEventListener('scroll', onScroll, true);
    return () => { document.removeEventListener('mousedown', close); window.removeEventListener('scroll', onScroll, true); };
  }, [picking]);
  // fixed position: the menu must not be cut off by the note column or the activity window
  const [menuPos, setMenuPos] = useState<{ top: number; left: number; width: number } | null>(null);
  const openPicker = async () => {
    const rect = pickRef.current?.getBoundingClientRect();
    if (rect) {
      const width = Math.min(420, window.innerWidth - 24);
      setMenuPos({ top: rect.bottom + 6, left: Math.max(12, Math.min(rect.left, window.innerWidth - width - 12)), width });
    }
    setPicking((p) => !p);
    if (goals === null) {
      try {
        const res = await getGoals({ year: pickYear });
        setGoals(res.goals.filter((g) => !g.is_archived && g.status !== 'dropped'));
      } catch {
        setGoals([]);
      }
    }
  };
  // "+ Goal" and "Might count for" open the review: the AI writes title and summary for the goal, editable
  const [review, setReview] = useState<{ goal: Goal; suggestion?: GoalAchievement } | null>(null);
  const ensureGoals = async (): Promise<Goal[]> => {
    if (goals) return goals;
    try {
      const res = await getGoals({ year: pickYear });
      const list = res.goals.filter((g) => !g.is_archived && g.status !== 'dropped');
      setGoals(list);
      return list;
    } catch {
      setGoals([]);
      return [];
    }
  };
  const assign = (goal: Goal) => {
    setPicking(false);
    setReview({ goal });
  };
  const openSuggestion = async (a: GoalAchievement) => {
    const list = await ensureGoals();
    const goal = list.find((g) => g.id === a.goal_id);
    if (goal) setReview({ goal, suggestion: a });
  };
  const saveReview = async (body: ReviewSave) => {
    const target = (goals ?? []).find((g) => g.id === body.goal_id);
    if (review?.suggestion) {
      const a = review.suggestion;
      await updateAchievement(a.id, { ...body, state: 'confirmed' });
      setRows((r) => r.map((x) => (x.id === a.id ? { ...x, ...body, state: 'confirmed', goal_title: target?.title ?? x.goal_title } : x)));
      setReview(null);
      showUndoToast({ message: `Counts for "${target?.title ?? a.goal_title}" now.`, onUndo: async () => {
        await updateAchievement(a.id, { state: 'suggested', goal_id: a.goal_id });
        setRows((r) => r.map((x) => (x.id === a.id ? a : x)));
      } });
      return;
    }
    const row = await createAchievement(body.goal_id, { ...(kind === 'note' ? { note_id: noteId } : { action_item_id: noteId }), title: body.title, description: body.description, achieved_on: body.achieved_on });
    setRows((r) => [...r.filter((x) => x.id !== row.id), { ...row, goal_title: target?.title ?? row.goal_title }]);
    setReview(null);
    showUndoToast({ message: `Counts for "${target?.title ?? ''}" now.`, onUndo: async () => {
      await deleteAchievement(row.id);
      setRows((r) => r.filter((x) => x.id !== row.id));
    } });
  };

  if (!on) return null;
  const confirmed = rows.filter((r) => r.state === 'confirmed');
  const suggested = rows.filter((r) => r.state === 'suggested');

  const add = async (a: GoalAchievement) => {
    setRows((r) => r.map((x) => (x.id === a.id ? { ...x, state: 'confirmed' } : x)));
    await acceptAchievement(a.id);
    showUndoToast({ message: `Counts for "${a.goal_title}" now.`, onUndo: async () => {
      await updateAchievement(a.id, { state: 'suggested' });
      setRows((r) => r.map((x) => (x.id === a.id ? { ...x, state: 'suggested' } : x)));
    } });
  };
  const drop = async (a: GoalAchievement) => {
    setRows((r) => r.filter((x) => x.id !== a.id));
    await dismissAchievement(a.id);
  };

  return (
    <div className="ng-chips" data-testid="note-goals" aria-live="polite">
      {confirmed.map((a) => (
        <Link key={a.id} to={`/goals?year=${a.goal_year ?? ''}`} className="ng-chip is-on" title={`Counts for your goal "${a.goal_title}": ${a.title}`}>
          <Trophy aria-hidden="true" /><span>Counts for <b>{a.goal_title}</b></span>
        </Link>
      ))}
      {suggested.map((a) => (
        <span key={a.id} className="ng-chip is-maybe" title={a.title}>
          <Sparkles aria-hidden="true" />
          <button type="button" className="ng-open" onClick={() => void openSuggestion(a)} title="Review the text before it counts" data-testid="goal-suggestion-open">
            <span>Might count for <b>{a.goal_title}</b></span>
          </button>
          <button type="button" onClick={() => void add(a)} aria-label={`Add to the goal ${a.goal_title}`} title="Add it as written"><Check /></button>
          <button type="button" onClick={() => void drop(a)} aria-label={`Dismiss for the goal ${a.goal_title}`} title="Not for this goal"><X /></button>
        </span>
      ))}
      {checking && <span className="ng-checking"><AiBubbles variant="dots" label="Checking your goals" /> Checking your goals…</span>}
      <span className="ng-pick" ref={pickRef}>
        <button type="button" className="ng-add" onClick={() => void openPicker()} aria-expanded={picking} aria-haspopup="menu"
          title={`Count this ${kind} for one of your goals of ${pickYear}`} data-testid="goal-assign">
          <Plus aria-hidden="true" /> Goal
        </button>
        {picking && (
          <div className="ng-menu" role="menu" aria-label={`Goals of ${pickYear}`} ref={menuRef}
            style={menuPos ? { position: 'fixed', top: menuPos.top, left: menuPos.left, width: menuPos.width } : undefined}
            onKeyDown={(e) => {
              // arrow keys move between the goals (and must not scroll the page, which would close the menu)
              if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp' && e.key !== 'Home' && e.key !== 'End') return;
              e.preventDefault();
              const items = Array.from(menuRef.current?.querySelectorAll<HTMLButtonElement>('button[role="menuitem"]:not([disabled])') ?? []);
              if (!items.length) return;
              const at = items.indexOf(document.activeElement as HTMLButtonElement);
              const next = e.key === 'Home' ? 0 : e.key === 'End' ? items.length - 1
                : e.key === 'ArrowDown' ? (at + 1) % items.length : (at - 1 + items.length) % items.length;
              items[next].focus();
            }}>
            {goals === null && <span className="ng-menu-wait"><AiBubbles variant="dots" label="Loading goals" /></span>}
            {goals?.length === 0 && <span className="ng-menu-empty">No goals for {pickYear}.</span>}
            {goals?.map((g) => {
              const has = confirmed.some((a) => a.goal_id === g.id);
              return (
                <button key={g.id} type="button" role="menuitem" disabled={has} onClick={() => void assign(g)} title={g.goal_text || g.title}>
                  {has ? <Check aria-hidden="true" /> : <Trophy aria-hidden="true" />}
                  <span className="ng-menu-tx">
                    <b>{g.title}</b>
                    <small>{[g.group, (g.goal_text || '').replace(/\s+/g, ' ').slice(0, 90)].filter(Boolean).join(' · ')}</small>
                  </span>
                </button>
              );
            })}
          </div>
        )}
      </span>
      {review && (
        <AchievementReviewDialog
          heading={review.suggestion ? 'Review: does it count for this goal?' : `Count this ${kind} for a goal`}
          source={review.suggestion ? sourceOf(review.suggestion) : { kind, id: noteId, title: sourceTitle ?? (kind === 'note' ? 'This note' : 'This activity'), account_name: sourceAccount ?? null }}
          goals={goals ?? [review.goal]}
          initial={review.suggestion
            ? { goal_id: review.suggestion.goal_id, title: review.suggestion.title, description: review.suggestion.description ?? null, achieved_on: review.suggestion.achieved_on }
            : { goal_id: review.goal.id, title: '', description: null, achieved_on: null }}
          achievementId={review.suggestion?.id}
          autoDraft={!review.suggestion}
          saveLabel="Add to goal"
          onSave={saveReview}
          onDismiss={review.suggestion ? async () => { const a = review.suggestion!; setReview(null); await drop(a); } : undefined}
          onClose={() => setReview(null)} />
      )}
    </div>
  );
}
