import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Check, Sparkles, Trophy, X } from 'lucide-react';
import { useFeatureFlags } from '../../hooks/useFeatureFlags';
import AiBubbles from '../common/AiBubbles';
import { showUndoToast } from '../common/UndoToast';
import { acceptAchievement, dismissAchievement, getNoteGoals, updateAchievement, type GoalAchievement } from '../../services/api/goals.api';
import { freshAutoMatches } from '../../utils/goals/goals';

/** Achievements already announced with an Undo message in this session (so a reload does not repeat it). */
const announced = new Set<number>();
const POLL_MS = 2500;
const MAX_POLLS = 24; // about a minute: the check waits for autosave to be quiet, then asks the local AI

/**
 * Under the note title: "Counts for <goal>" for every goal the note counts for, and "Might count for <goal>"
 * (add or dismiss) for unclear matches. While the background check runs after a save, the bubbles show it.
 * A match that was added automatically while the note is open is announced once with Undo.
 */
export default function NoteGoalChips({ noteId, version }: { noteId: number; version?: string | null }) {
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
        const res = await getNoteGoals(noteId);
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
  }, [noteId, version, on]);

  if (!on || (rows.length === 0 && !checking)) return null;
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
          <Sparkles aria-hidden="true" /><span>Might count for <b>{a.goal_title}</b></span>
          <button type="button" onClick={() => void add(a)} aria-label={`Add to the goal ${a.goal_title}`} title="Add it as an achievement"><Check /></button>
          <button type="button" onClick={() => void drop(a)} aria-label={`Dismiss for the goal ${a.goal_title}`} title="Not for this goal"><X /></button>
        </span>
      ))}
      {checking && <span className="ng-checking"><AiBubbles variant="dots" label="Checking your goals" /> Checking your goals…</span>}
    </div>
  );
}
