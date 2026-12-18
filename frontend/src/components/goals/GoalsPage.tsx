import { useCallback, useEffect, useMemo, useState } from 'react';
import { featuresLink } from '../../utils/settings/featuresLink';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  Archive, ArchiveRestore, ArrowDown, ArrowUp, Building2, Check, ChevronDown, ChevronRight, ClipboardCheck, Copy, Download, ExternalLink, FileText, ListChecks, RefreshCw, FolderPlus, Link2, Pencil, Plus, Sparkles, Trash2, Trophy, X,
} from 'lucide-react';
import TopNav from '../common/TopNav';
import AiBubbles from '../common/AiBubbles';
import AiModelPill from '../common/AiModelPill';
import ModalDialog from '../common/ModalDialog';
import { showToast } from '../common/Toast';
import { showUndoToast } from '../common/UndoToast';
import { PersonalLock } from '../common/IncludePrivateChip';
import { ACCOUNT_NAME_CLASS } from '../../utils/account/accountMask';
import { getJSON, setJSON } from '../../utils/storage';
import {
  acceptAchievement, archiveAchievement, archiveGoal, copyGoals, createAchievement, createGoal, deleteAchievement, deleteGoal, dismissAchievement,
  exportGoalsMarkdown, getGoal, getGoals, getGoalScan, getGoalSuggestions, startGoalScan, stopGoalScan, restoreAchievement, restoreGoal, updateAchievement, updateGoal, updateGoalSettings,
  addDefaultGoalGroups, createGoalGroup, deleteGoalGroup, updateGoalGroup,
  type Goal, type GoalAchievement, type GoalGroup, type GoalInput, type GoalScan, type GoalSource,
} from '../../services/api/goals.api';
import { ACHIEVEMENT_LIMIT, achievementCopyText, copilotPrompt, achievementCount, achievementLength, exportFileName, lengthTone, germanDay, GOAL_STATUSES, goalCopyText, groupGoals, linkParts, sortGoals, STATUS_LABEL, statusCounts, yearOptions } from '../../utils/goals/goals';
import { useEscapeClose } from '../../hooks/useDialogClose';
import { useFocusTrap } from '../../hooks/useFocusTrap';
import { useFeatureFlags } from '../../hooks/useFeatureFlags';
import { useRef } from 'react';
import { copyText } from '../../utils/clipboard';
import { AchievementDialog, AchievementReviewDialog, CopyGoalsDialog, GoalDialog, GoalToolDialog, sourceOf, type AchievementSource } from './GoalDialogs';
import GoalReview from './GoalReview';

type Dlg =
  | { t: 'goal'; goal: Goal | null; groupId?: number | null }
  | { t: 'delete-group'; group: GoalGroup }
  | { t: 'achievement'; goal: Goal; achievement: GoalAchievement | null }
  | { t: 'delete-goal'; goal: Goal }
  | { t: 'delete-achievement'; achievement: GoalAchievement }
  | { t: 'tool' }
  | { t: 'copy' }
  | { t: 'review'; achievement: GoalAchievement };

/**
 * Goals: this year's goals and what counts for them. Achievements come from notes (found when a note is saved,
 * see the "Goals from notes" flag) or are added by hand. Possible matches wait in "To review".
 */
/** To review shows this many first; the rest behind "Show all". */
const REVIEW_FIRST = 3;

export default function GoalsPage() {
  const flag = useFeatureFlags();
  const goalsOn = flag('goals');
  // the guided year review replaces the goal list while the address has ?review=1 (flag goal_review)
  const reviewOn = flag('goal_review');
  // "Goals from notes": off means the check and the matching do not run (the server answers 403)
  const matchingOn = flag('goal_matching');
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const year = Number(params.get('year')) || new Date().getFullYear();
  const [goals, setGoals] = useState<Goal[] | null>(null);
  const [years, setYears] = useState<number[]>([]);
  const [suggestions, setSuggestions] = useState<GoalAchievement[]>([]);
  const [details, setDetails] = useState<Record<number, Goal>>({});
  const [includeArchived, setIncludeArchived] = useState(false);
  const [reviewAll, setReviewAll] = useState(false);
  const viewId = Number(params.get('goal')) || null;
  const reviewOpen = reviewOn && params.get('review') === '1';
  const [folded, setFolded] = useState<Set<string>>(() => new Set(getJSON<string[]>('goalsOpen', [])));
  const [statusFilter, setStatusFilter] = useState<string | null>(null);
  const [groupList, setGroupList] = useState<GoalGroup[]>([]);
  const [renaming, setRenaming] = useState<{ id: number | 'new'; name: string } | null>(null);
  const [dlg, setDlg] = useState<Dlg | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);
  const [tool, setTool] = useState<{ url: string | null; label: string | null }>({ url: null, label: null });

  const load = useCallback(async () => {
    try {
      const [list, sugg] = await Promise.all([getGoals({ year, include_archived: includeArchived || undefined }), getGoalSuggestions(year)]);
      setGoals(sortGoals(list.goals));
      setTool({ url: list.tool_url ?? null, label: list.tool_label ?? null });
      setYears(list.years);
      setGroupList(list.groups ?? []);
      setSuggestions(sugg);
      setError(null);
    } catch {
      setError('The goals could not be loaded.');
      setGoals([]);
    }
  }, [year, includeArchived]);
  useEffect(() => { setGoals(null); void load(); }, [load]);

  const loadLastYear = useCallback(async () => sortGoals((await getGoals({ year: year - 1 })).goals), [year]);

  const loadDetail = useCallback(async (id: number) => {
    try {
      const goal = await getGoal(id, includeArchived);
      setDetails((d) => ({ ...d, [id]: goal }));
    } catch { /* the row stays as it is */ }
  }, [includeArchived]);
  useEffect(() => { if (viewId) void loadDetail(viewId); }, [viewId, loadDetail]);

  const openGoal = (id: number | null) => {
    const next = new URLSearchParams(params);
    if (id) next.set('goal', String(id)); else next.delete('goal');
    setParams(next);
  };
  const toggleGroup = (name: string) => setFolded((prev) => {
    const next = new Set(prev);
    if (next.has(name)) next.delete(name); else next.add(name);
    setJSON('goalsOpen', [...next]);
    return next;
  });
  const refresh = async (goalId?: number) => {
    await load();
    if (goalId && goalId === viewId) await loadDetail(goalId);
  };
  // ---- groups of this year: add, rename, move, delete
  const saveGroupName = async () => {
    if (!renaming) return;
    const name = renaming.name.trim();
    try {
      if (!name) { setRenaming(null); return; }
      if (renaming.id === 'new') await createGoalGroup(year, name);
      else await updateGoalGroup(renaming.id, { name });
      setRenaming(null);
      await load();
    } catch (e) {
      const detail = (e as { response?: { data?: { detail?: string } } })?.response?.data?.detail;
      showToast(detail || 'The group could not be saved.', 'error');
    }
  };
  const moveGroup = async (group: GoalGroup, by: number) => {
    await updateGoalGroup(group.id, { position: group.position + by });
    await load();
  };
  const removeGroup = async (group: GoalGroup) => {
    setDlg(null);
    const out = await deleteGoalGroup(group.id);
    showToast(`Group "${group.name}" deleted${out.goals_without_group ? `; its ${out.goals_without_group} ${out.goals_without_group === 1 ? 'goal is' : 'goals are'} now under Other goals` : ''}.`, 'success');
    await load();
  };
  const addDefaults = async () => { await addDefaultGoalGroups(year); await load(); };

  const setStatus = async (goal: Goal, status: Goal['status']) => {
    if (status === goal.status) return;
    const before = goal.status;
    setGoals((list) => (list ?? []).map((g) => (g.id === goal.id ? { ...g, status } : g)));
    try {
      await updateGoal(goal.id, { status });
      showUndoToast({ message: `"${goal.title}": ${STATUS_LABEL[status]}.`, onUndo: async () => { await updateGoal(goal.id, { status: before }); await refresh(goal.id); } });
    } catch {
      showToast('The status could not be changed.', 'error');
    }
    await refresh(goal.id);
  };

  const options = useMemo(() => yearOptions(years), [years]);
  const totals = useMemo(() => (goals ?? []).filter((g) => !g.is_archived).reduce((n, g) => n + g.achievement_count, 0), [goals]);
  const counts = useMemo(() => statusCounts(goals ?? []), [goals]);
  const groups = useMemo(() => groupGoals((goals ?? []).filter((g) => !statusFilter || g.status === statusFilter), groupList)
    .filter((g) => !statusFilter || g.goals.length > 0), [goals, statusFilter, groupList]);
  const viewGoal = viewId ? (goals ?? []).find((g) => g.id === viewId) ?? null : null;

  const saveGoal = async (goal: Goal | null, body: GoalInput) => {
    const saved = goal ? await updateGoal(goal.id, body) : await createGoal(body);
    setDlg(null);
    if (saved.year !== year) setParams({ year: String(saved.year) });
    else if (!goal) openGoal(saved.id);
    await refresh(saved.id);
  };
  const archive = async (goal: Goal) => {
    await archiveGoal(goal.id);
    await refresh();
    showUndoToast({ message: `"${goal.title}" archived.`, onUndo: async () => { await restoreGoal(goal.id); await refresh(goal.id); } });
  };
  const restore = async (goal: Goal) => { await restoreGoal(goal.id); await refresh(goal.id); showToast(`"${goal.title}" restored.`, 'success'); };
  const removeGoal = async (goal: Goal) => {
    setDlg(null);
    await deleteGoal(goal.id);
    if (viewId === goal.id) openGoal(null);
    showToast(`"${goal.title}" deleted with its achievements.`, 'success');
    await refresh();
  };

  const saveAchievement = async (goal: Goal, achievement: GoalAchievement | null, body: { title: string; description: string | null; achieved_on: string | null; goal_id: number }) => {
    if (achievement) await updateAchievement(achievement.id, body);
    else await createAchievement(body.goal_id, body);
    setDlg(null);
    await refresh(goal.id);
  };
  const archiveAch = async (a: GoalAchievement) => {
    await archiveAchievement(a.id);
    await refresh(a.goal_id);
    showUndoToast({ message: `"${a.title}" archived.`, onUndo: async () => { await restoreAchievement(a.id); await refresh(a.goal_id); } });
  };
  const restoreAch = async (a: GoalAchievement) => { await restoreAchievement(a.id); await refresh(a.goal_id); };
  const removeAch = async (a: GoalAchievement) => {
    setDlg(null);
    await deleteAchievement(a.id);
    showToast(`"${a.title}" deleted.`, 'success');
    await refresh(a.goal_id);
  };

  const accept = async (s: GoalAchievement) => {
    setSuggestions((list) => list.filter((x) => x.id !== s.id));
    try {
      await acceptAchievement(s.id);
      showUndoToast({ message: `Counts for "${s.goal_title}" now.`, onUndo: async () => { await updateAchievement(s.id, { state: 'suggested' }); await refresh(s.goal_id); } });
    } catch {
      showToast('It could not be added.', 'error');
    }
    await refresh(s.goal_id);
  };
  const dismiss = async (s: GoalAchievement) => {
    setSuggestions((list) => list.filter((x) => x.id !== s.id));
    try {
      await dismissAchievement(s.id);
      showUndoToast({ message: `Dismissed for "${s.goal_title}".`, onUndo: async () => { await updateAchievement(s.id, { state: 'suggested' }); await refresh(s.goal_id); } });
    } catch {
      showToast('It could not be dismissed.', 'error');
    }
    await refresh(s.goal_id);
  };

  // Review a suggestion (or edit an achievement from a note or activity): source, goal, AI-written text
  const saveReview = async (a: GoalAchievement, body: { goal_id: number; title: string; description: string | null; achieved_on: string | null }) => {
    const wasSuggestion = a.state === 'suggested';
    await updateAchievement(a.id, { ...body, state: 'confirmed' });
    setDlg(null);
    setSuggestions((list) => list.filter((x) => x.id !== a.id));
    if (wasSuggestion) {
      const target = goals?.find((g) => g.id === body.goal_id)?.title ?? a.goal_title;
      showUndoToast({ message: `Counts for "${target}" now.`, onUndo: async () => { await updateAchievement(a.id, { state: 'suggested', goal_id: a.goal_id }); await refresh(a.goal_id); } });
    }
    await refresh(body.goal_id);
  };
  const openSourceOf = (src: AchievementSource) => {
    if (src.kind === 'note' && src.account_id) navigate(`/?account=${src.account_id}&note=${src.id}`);
    else if (src.kind === 'activity') navigate(`/activity?activity=${src.id}`);
  };
  const editAchievement = (goal: Goal, a: GoalAchievement) => {
    if (sourceOf(a)) setDlg({ t: 'review', achievement: a });
    else setDlg({ t: 'achievement', goal, achievement: a });
  };

  const exportYear = async () => {
    setExporting(true);
    try {
      const text = await exportGoalsMarkdown(year, includeArchived);
      const url = URL.createObjectURL(new Blob([text], { type: 'text/markdown;charset=utf-8' }));
      const a = document.createElement('a');
      a.href = url;
      a.download = exportFileName(year);
      a.click();
      URL.revokeObjectURL(url);
    } catch {
      showToast('The export did not work.', 'error');
    } finally {
      setExporting(false);
    }
  };

  const openNote = (a: GoalAchievement) => {
    if (a.note_id && a.account_id) navigate(`/?account=${a.account_id}&note=${a.note_id}`);
    else if (a.activity_id) navigate(`/activity?activity=${a.activity_id}`);
  };

  const openSource = (src: GoalSource) => {
    if (src.kind === 'note' && src.account_id) navigate(`/?account=${src.account_id}&note=${src.id}`);
    else if (src.kind === 'activity') navigate(`/activity?activity=${src.id}`);
  };

  // The year check: every note (archived too) and completed activity of the year, in the background.
  const [scan, setScan] = useState<GoalScan | null>(null);
  const scanning = Boolean(scan?.running);
  const matchingLink = (
    <a href={featuresLink('goal_matching')} className="gl-link" data-testid="goal-matching-link"
      onClick={(e) => { e.preventDefault(); navigate(featuresLink('goal_matching')); }}>Open Features</a>
  );
  const runScan = async () => {
    try {
      setScan(await startGoalScan(year));
    } catch (err) {
      const detail = (err as { response?: { data?: { detail?: string } } })?.response?.data?.detail;
      // "Goals from notes is switched off (Settings → Admin → Features)": offer the Features card (#117)
      const off = err && (err as { response?: { status?: number } }).response?.status === 403;
      showToast(detail || 'The check could not start.', 'error', off ? 10000 : 5000, off ? { label: 'Open Features', onClick: () => navigate(featuresLink('goal_matching')) } : undefined);
    }
  };
  useEffect(() => {
    if (!scanning) return undefined;
    const timer = window.setInterval(async () => {
      const next = await getGoalScan().catch(() => null);
      if (!next) return;
      setScan(next);
      if (!next.running) {
        await refresh();
        showToast(next.error
          ? 'The check stopped with an error.'
          : `Checked ${next.total} notes and activities of ${next.year}: ${next.confirmed} added, ${next.suggested} to review.`, next.error ? 'error' : 'success');
      }
    }, 2000);
    return () => window.clearInterval(timer);
  }, [scanning]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!goalsOn) {
    return (
      <div className="min-h-screen gl-page">
        <TopNav />
        <div className="gl-wrap">
          <div className="gl-card gl-empty" data-testid="goals-off">
            <span className="gl-empty-ic"><Trophy /></span>
            <p className="gl-empty-h">Goals is switched off</p>
            <p>Your goals and achievements are kept. Switch <b>Goals</b> on again in Settings → Admin → Features.</p>
            <button type="button" className="gl-tool gl-sm" onClick={() => navigate(featuresLink('goals'))}>Open Settings</button>
          </div>
        </div>
      </div>
    );
  }

  if (reviewOpen) {
    return (
      <div className="min-h-screen gl-page">
        <TopNav />
        <div className="gl-wrap">
          <GoalReview year={year} years={options} onYear={(y) => setParams({ year: String(y), review: '1' })}
            onBack={() => { setParams({ year: String(year) }); void load(); }}
            onExport={() => void exportYear()} exporting={exporting} />
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen gl-page">
      <TopNav />
      <div className="gl-wrap">
        <header className="gl-head">
          <div className="gl-head-tx">
            <p className="gl-kicker">Your year</p>
            <h1><Trophy aria-hidden="true" /> Goals</h1>
            <p className="gl-sub" data-testid="goals-subtitle">
              {goals === null ? 'Gathering your goals…' : `${goals.filter((g) => !g.is_archived).length} goals in ${year} · ${achievementCount(totals)}`}
            </p>
          </div>
          <div className="gl-head-act">
            <div className="gl-years" role="tablist" aria-label="Year">
              {options.map((y) => (
                <button key={y} type="button" role="tab" aria-selected={y === year} className={y === year ? 'is-on' : ''}
                  onClick={() => setParams({ year: String(y) })}>{y}</button>
              ))}
            </div>
            <button type="button" role="switch" aria-checked={includeArchived} className={`gl-switch${includeArchived ? ' is-on' : ''}`}
              onClick={() => setIncludeArchived((v) => !v)}>
              <span>Show archived</span><i aria-hidden="true"><b /></i>
            </button>
            <button type="button" className="gl-tool" onClick={() => void exportYear()} disabled={exporting} title={`Download all goals and achievements of ${year} as Markdown`}>
              {exporting ? <AiBubbles variant="dots" label="Exporting" /> : <Download />} Export {year}
            </button>
            {reviewOn && (
              <button type="button" className="gl-tool" onClick={() => setParams({ year: String(year), review: '1' })} data-testid="goal-review-open"
                title={`The guided year review of ${year}: merge entries, answer the critical questions, set each goal's status`}>
                <ClipboardCheck /> Year review
              </button>
            )}
            {years.includes(year - 1) && (
              <button type="button" className="gl-tool" onClick={() => setDlg({ t: 'copy' })} data-testid="goals-copy-open"
                title={`Copy goals of ${year - 1} into ${year}: title, text and group, without achievements`}>
                <Copy /> Copy from {year - 1}
              </button>
            )}
            <button type="button" className="gl-pri" onClick={() => setDlg({ t: 'goal', goal: null })}><Plus /> New goal</button>
          </div>
        </header>
        <div className="gl-toolbar">
          {tool.url ? (
            <>
              <a className="gl-tool gl-sm" href={tool.url} target="_blank" rel="noopener noreferrer" data-testid="goal-tool-link" title={tool.url}>
                <ExternalLink /> Open {tool.label || 'your goal tool'}
              </a>
              <button type="button" className="gl-icon" onClick={() => setDlg({ t: 'tool' })} title="Change the link to your goal tool" aria-label="Change the link to your goal tool"><Pencil /></button>
            </>
          ) : (
            <button type="button" className="gl-ghost" onClick={() => setDlg({ t: 'tool' })} title="Optional: a button that opens your company's goal tool">
              <Link2 /> Link your goal tool
            </button>
          )}
        </div>

        <p data-ai-control className="gl-how">
          <Sparkles aria-hidden="true" />
          {!matchingOn
            ? <span>Goals from notes is switched off. Notes and activities are not checked. {matchingLink}</span>
            : flag('goal_match_on_save')
            ? <span>When you save a note or complete an activity, the AI checks it against the goals of its year (all but dropped ones). Matches wait in <b>To review</b>; most notes count for no goal. Sensitive notes are never checked.</span>
            : <span>Notes and activities are not checked when you save them. <b>Year review</b> or <b>Check {year}</b> looks through all of them in one run; matches wait in <b>To review</b>. Sensitive notes are never checked.</span>}
          {matchingOn && <AiModelPill feature="goal_match" className="gl-model" />}
          {scanning ? (
            <span className="gl-scan" role="status" data-testid="goal-scan-progress">
              <AiBubbles label="Checking notes and activities" /> Checking {scan?.done ?? 0} of {scan?.total || '…'}
              <button type="button" className="gl-ghost" onClick={() => void stopGoalScan().catch(() => showToast('It could not be stopped.', 'error'))}
                title="Stop the check before its next note. What it found so far stays in To review." data-testid="goal-scan-stop"><X /> Stop</button>
            </span>
          ) : (
            <button type="button" className="gl-tool gl-sm" onClick={() => void runScan()} data-testid="goal-scan" disabled={!matchingOn}
              title={!matchingOn ? 'Goals from notes is switched off (Settings → Admin → Features)' : `Check every note (archived ones too) and every completed activity of ${year} once. Known matches and dismissed ones are skipped.`}>
              <RefreshCw /> Check {year}
            </button>
          )}
        </p>

        {error && <div className="gl-card gl-error" role="alert">{error}</div>}

        {/* two columns on wide windows: goals left, To review as a side column right (stacked when narrow) */}
        <div className={`gl-body${suggestions.length > 0 ? ' has-side' : ''}`}>
        {suggestions.length > 0 && (
          <section className="gl-card gl-review" aria-labelledby="gl-review-h" data-testid="goal-suggestions">
            <header><h2 id="gl-review-h">To review</h2><span className="gl-count">{suggestions.length}</span><small>Notes and activities that might count for a goal</small></header>
            {!matchingOn && <p className="gl-review-off" data-testid="goal-review-off">Goals from notes is off, so no new suggestions come in. {matchingLink}</p>}
            <ul>
              {(reviewAll ? suggestions : suggestions.slice(0, REVIEW_FIRST)).map((s) => (
                <li key={s.id} className="gl-sugg" data-testid="suggestion">
                  <span className="gl-sugg-ic"><Sparkles aria-hidden="true" /></span>
                  <div className="gl-sugg-tx">
                    <small className="gl-sugg-src">
                      {(s.note_title || s.activity_title) && (
                        <button type="button" className="gl-link" onClick={() => openNote(s)} title={s.note_title ? 'Open the note' : 'Open the activity'}>
                          {s.note_title ? <FileText aria-hidden="true" /> : <ListChecks aria-hidden="true" />}
                          {s.is_personal && <PersonalLock className="!ml-0 !mr-1" />}{s.note_title || s.activity_title}
                        </button>
                      )}
                      {s.account_name && <span className={ACCOUNT_NAME_CLASS}>{s.account_name}</span>}
                      {(s.people?.length ?? 0) > 0 && <span>with {s.people!.slice(0, 3).join(', ')}{s.people!.length > 3 ? ` +${s.people!.length - 3}` : ''}</span>}
                      {(s.customers?.length ?? 0) > 0 && <span className="gl-cust" title="Customer contacts"><Building2 aria-hidden="true" />{s.customers!.slice(0, 3).join(', ')}{s.customers!.length > 3 ? ` +${s.customers!.length - 3}` : ''}</span>}
                      {(s.source_date || s.achieved_on) && <span>{germanDay(s.source_date || s.achieved_on)}</span>}
                    </small>
                    <span className="gl-sugg-goal">for <em>{goals?.find((g) => g.id === s.goal_id)?.group ? `${goals!.find((g) => g.id === s.goal_id)!.group} · ` : ''}{s.goal_title}</em></span>
                    {/* an old suggestion without AI text has the note's own title: do not show it twice */}
                    {s.title !== (s.note_title || s.activity_title) ? <b>{s.title}</b> : !s.description && <span className="gl-sugg-sum">No achievement text yet: click Review to let the AI write it.</span>}
                    {s.description && <span className="gl-sugg-sum">{s.description}</span>}
                  </div>
                  <div className="gl-sugg-act">
                    <button type="button" className="gl-pri gl-sm" onClick={() => setDlg({ t: 'review', achievement: s })} data-testid="suggestion-review"><Pencil /> Review</button>
                    <button type="button" className="gl-tool gl-sm" onClick={() => void accept(s)} title="Add it as written"><Check /> Add as written</button>
                    <button type="button" className="gl-icon" onClick={() => void dismiss(s)} aria-label={`Dismiss: ${s.title}`} title="Not for this goal"><X /></button>
                  </div>
                </li>
              ))}
            </ul>
            {suggestions.length > REVIEW_FIRST && (
              <button type="button" className="gl-more" onClick={() => setReviewAll((v) => !v)} aria-expanded={reviewAll}>
                {reviewAll ? 'Show fewer' : `Show all ${suggestions.length}`}
              </button>
            )}
          </section>
        )}

        {goals === null && <div className="gl-card"><AiBubbles variant="field" label="Gathering your goals…" /></div>}

        {goals && goals.length === 0 && !error && (
          <div className="gl-card gl-empty">
            <span className="gl-empty-ic"><Trophy /></span>
            <p className="gl-empty-h">No goals for {year} yet</p>
            {!includeArchived && (
              <button type="button" className="gl-link" onClick={() => setIncludeArchived(true)}>Show archived goals of {year}</button>
            )}
            <p>Write down what you want to reach this year. The year review then collects from your notes what counts for it.</p>
            <button type="button" className="gl-pri" onClick={() => setDlg({ t: 'goal', goal: null })}><Plus /> Add your first goal</button>
            {years.includes(year - 1) && (
              <button type="button" className="gl-tool" onClick={() => setDlg({ t: 'copy' })}><Copy /> Copy the goals of {year - 1}</button>
            )}
          </div>
        )}

        {goals && goals.length > 0 && (
          <div className="gl-stats" role="group" aria-label="Filter by status">
            <button type="button" className={`gl-stat${statusFilter === null ? ' is-on' : ''}`} onClick={() => setStatusFilter(null)}>
              <b>{goals.filter((g) => !g.is_archived).length}</b><span>Goals</span>
            </button>
            {GOAL_STATUSES.filter((st) => st !== 'dropped' || counts.dropped).map((st) => (
              <button key={st} type="button" className={`gl-stat st-${st}${statusFilter === st ? ' is-on' : ''}`} aria-pressed={statusFilter === st}
                onClick={() => setStatusFilter((cur) => (cur === st ? null : st))}>
                <b>{counts[st] ?? 0}</b><span>{STATUS_LABEL[st]}</span>
              </button>
            ))}
          </div>
        )}

        <div className="gl-groups" data-testid="goals-list">
          {goals && groupList.length === 0 && !statusFilter && (
            <div className="gl-nogroups">
              <span>Sort your goals into groups, like in your company goal plan.</span>
              <button type="button" className="gl-tool gl-sm" onClick={() => void addDefaults()}><FolderPlus /> Add Business Outcomes, Skills and Behaviors</button>
              <button type="button" className="gl-ghost" onClick={() => setRenaming({ id: 'new', name: '' })}><Plus /> Own group</button>
            </div>
          )}
          {groups.map((group, gi) => {
            const isFolded = folded.has(group.name);
            const record = group.id ? groupList.find((x) => x.id === group.id) ?? null : null;
            const isRenaming = record && renaming?.id === record.id;
            return (
              <section key={group.id ?? 'none'} className="gl-group" data-group={group.name}>
                <div className="gl-group-row">
                  {isRenaming ? (
                    <form className="gl-group-edit" onSubmit={(e) => { e.preventDefault(); void saveGroupName(); }}>
                      <input autoFocus value={renaming.name} maxLength={60} onChange={(e) => setRenaming({ id: record.id, name: e.target.value })}
                        onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); setRenaming(null); } }} aria-label="Group name" />
                      <button type="submit" className="gl-icon" aria-label="Save the name"><Check /></button>
                      <button type="button" className="gl-icon" onClick={() => setRenaming(null)} aria-label="Cancel"><X /></button>
                    </form>
                  ) : (
                    <button type="button" className="gl-group-h" onClick={() => toggleGroup(group.name)} aria-expanded={!isFolded}>
                      {isFolded ? <ChevronRight /> : <ChevronDown />}<h2>{group.name}</h2><span className="gl-group-n">{group.goals.length}</span>
                    </button>
                  )}
                  {record && !isRenaming && (
                    <div className="gl-group-acts">
                      <button type="button" className="gl-icon" onClick={() => setDlg({ t: 'goal', goal: null, groupId: record.id })} title={`New goal in ${record.name}`} aria-label={`New goal in ${record.name}`}><Plus /></button>
                      <button type="button" className="gl-icon" onClick={() => setRenaming({ id: record.id, name: record.name })} title="Rename the group" aria-label={`Rename ${record.name}`}><Pencil /></button>
                      <button type="button" className="gl-icon" onClick={() => void moveGroup(record, -1)} disabled={gi === 0} title="Move up" aria-label={`Move ${record.name} up`}><ArrowUp /></button>
                      <button type="button" className="gl-icon" onClick={() => void moveGroup(record, 1)} disabled={gi >= groupList.length - 1} title="Move down" aria-label={`Move ${record.name} down`}><ArrowDown /></button>
                      <button type="button" className="gl-icon is-danger" onClick={() => setDlg({ t: 'delete-group', group: record })} title="Delete the group" aria-label={`Delete ${record.name}`}><Trash2 /></button>
                    </div>
                  )}
                </div>
                {!isFolded && group.goals.length === 0 && record && (
                  <button type="button" className="gl-empty-group" onClick={() => setDlg({ t: 'goal', goal: null, groupId: record.id })}>
                    <Plus /> No goals in {record.name} yet. Add one
                  </button>
                )}
                {!isFolded && group.goals.length > 0 && (
                  <div className="gl-grid">
                    {group.goals.map((goal) => (
                      <article key={goal.id} className={`gl-gcard st-${goal.status}${goal.is_archived ? ' is-archived' : ''}`} data-goal={goal.id}>
                        <button type="button" className="gl-gcard-main" onClick={() => openGoal(goal.id)} aria-label={`Open ${goal.title}`}>
                          <b>{goal.title}</b>
                          {goal.goal_text && <small>{goal.goal_text}</small>}
                        </button>
                        {(goal.sources?.length ?? 0) > 0 && (
                          <div className="gl-srcs" data-testid="goal-sources" aria-label="Counts from">
                            {goal.sources!.map((src) => (
                              <button key={src.achievement_id} type="button" className="gl-src" onClick={() => openSource(src)}
                                title={`${src.kind === 'note' ? 'Open the note' : 'Open the activity'}: ${src.title ?? ''}${src.achieved_on ? ` (${germanDay(src.achieved_on)})` : ''}`}>
                                {src.kind === 'note' ? <FileText aria-hidden="true" /> : <ListChecks aria-hidden="true" />}
                                {src.is_personal && <PersonalLock className="!ml-0 !mr-0.5" />}
                                <span>{src.title}</span>
                              </button>
                            ))}
                            {(goal.source_count ?? 0) > goal.sources!.length && (
                              <button type="button" className="gl-src gl-src-more" onClick={() => openGoal(goal.id)} title="Open the goal to see all">
                                +{(goal.source_count ?? 0) - goal.sources!.length}
                              </button>
                            )}
                          </div>
                        )}
                        <div className="gl-gcard-foot">
                          {goal.is_archived
                            ? <span className="gl-status st-archived">Archived</span>
                            : <StatusMenu status={goal.status} onPick={(st) => void setStatus(goal, st)} label={goal.title} />}
                          <span className="gl-num" title={achievementCount(goal.achievement_count)}><Trophy aria-hidden="true" />{goal.achievement_count}</span>
                          {goal.suggestion_count > 0 && <span className="gl-num gl-num-sugg" title={`${goal.suggestion_count} to review`}><Sparkles aria-hidden="true" />{goal.suggestion_count}</span>}
                          {goal.last_achieved_on && <span className="gl-last">last {germanDay(goal.last_achieved_on)}</span>}
                        </div>
                      </article>
                    ))}
                  </div>
                )}
              </section>
            );
          })}
          {goals && goals.length > 0 && groups.length === 0 && <p className="gl-none">No goal has this status.</p>}
          {groupList.length > 0 && !statusFilter && (renaming?.id === 'new' ? (
            <form className="gl-group-edit gl-group-new" onSubmit={(e) => { e.preventDefault(); void saveGroupName(); }}>
              <input autoFocus value={renaming.name} maxLength={60} placeholder="Name of the new group" onChange={(e) => setRenaming({ id: 'new', name: e.target.value })}
                onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); setRenaming(null); } }} aria-label="Name of the new group" />
              <button type="submit" className="gl-tool gl-sm"><Check /> Add group</button>
              <button type="button" className="gl-icon" onClick={() => setRenaming(null)} aria-label="Cancel"><X /></button>
            </form>
          ) : (
            <button type="button" className="gl-ghost gl-add-group" onClick={() => setRenaming({ id: 'new', name: '' })}><FolderPlus /> New group for {year}</button>
          ))}
          {groupList.length === 0 && renaming?.id === 'new' && (
            <form className="gl-group-edit gl-group-new" onSubmit={(e) => { e.preventDefault(); void saveGroupName(); }}>
              <input autoFocus value={renaming.name} maxLength={60} placeholder="Name of the new group" onChange={(e) => setRenaming({ id: 'new', name: e.target.value })} aria-label="Name of the new group" />
              <button type="submit" className="gl-tool gl-sm"><Check /> Add group</button>
              <button type="button" className="gl-icon" onClick={() => setRenaming(null)} aria-label="Cancel"><X /></button>
            </form>
          )}
        </div>
        </div>
      </div>

      {viewGoal && (
        <GoalView
          goal={viewGoal}
          detail={details[viewGoal.id]}
          onClose={() => openGoal(null)}
          onStatus={(st) => void setStatus(viewGoal, st)}
          onEdit={() => setDlg({ t: 'goal', goal: viewGoal })}
          onAdd={() => setDlg({ t: 'achievement', goal: viewGoal, achievement: null })}
          onArchive={() => void (viewGoal.is_archived ? restore(viewGoal) : archive(viewGoal))}
          onDelete={() => setDlg({ t: 'delete-goal', goal: viewGoal })}
          onEditAchievement={(a) => editAchievement(viewGoal, a)}
          onArchiveAchievement={(a) => void (a.is_archived ? restoreAch(a) : archiveAch(a))}
          onDeleteAchievement={(a) => setDlg({ t: 'delete-achievement', achievement: a })}
          onOpenNote={openNote}
          onOpenSource={(src) => {
            if (src.kind === 'note' && src.account_id) navigate(`/?account=${src.account_id}&note=${src.id}`);
            else if (src.kind === 'activity') navigate(`/activity?activity=${src.id}`);
          }}
          suspended={dlg !== null}
        />
      )}

      {dlg?.t === 'goal' && (
        <GoalDialog goal={dlg.goal} year={year} years={options} groups={groupList} groupId={dlg.groupId ?? null} onClose={() => setDlg(null)} onSave={(body) => saveGoal(dlg.goal, body)} />
      )}
      {dlg?.t === 'achievement' && (
        <AchievementDialog achievement={dlg.achievement} goals={(goals ?? []).filter((g) => !g.is_archived || g.id === dlg.goal.id)} goalId={dlg.goal.id}
          onClose={() => setDlg(null)} onSave={(body) => saveAchievement(dlg.goal, dlg.achievement, body)} />
      )}
      {dlg?.t === 'review' && (
        <AchievementReviewDialog
          heading={dlg.achievement.state === 'suggested' ? 'Review: does it count for a goal?' : 'Edit achievement'}
          source={sourceOf(dlg.achievement)}
          goals={(goals ?? []).filter((g) => (!g.is_archived && g.year === (dlg.achievement.goal_year ?? year)) || g.id === dlg.achievement.goal_id)}
          initial={{ goal_id: dlg.achievement.goal_id, title: dlg.achievement.title, description: dlg.achievement.description ?? null, achieved_on: dlg.achievement.achieved_on }}
          achievementId={dlg.achievement.id}
          saveLabel={dlg.achievement.state === 'suggested' ? 'Add to goal' : 'Save'}
          onSave={(body) => saveReview(dlg.achievement, body)}
          onDismiss={dlg.achievement.state === 'suggested' ? async () => { const a = dlg.achievement; setDlg(null); await dismiss(a); } : undefined}
          onOpenSource={(src) => { setDlg(null); openSourceOf(src); }}
          onClose={() => setDlg(null)} />
      )}
      {dlg?.t === 'tool' && (
        <GoalToolDialog url={tool.url} label={tool.label} onClose={() => setDlg(null)}
          onSave={async (url, label) => { const saved = await updateGoalSettings({ tool_url: url, tool_label: label }); setTool({ url: saved.tool_url, label: saved.tool_label }); setDlg(null); }} />
      )}
      {dlg?.t === 'delete-group' && (
        <ModalDialog title="Delete this group?" message={`The group "${dlg.group.name}" is deleted. Its goals stay and show under Other goals.`}
          confirmLabel="Delete group" cancelLabel="Cancel" onCancel={() => setDlg(null)} onConfirm={() => void removeGroup(dlg.group)} />
      )}
      {dlg?.t === 'copy' && (
        <CopyGoalsDialog fromYear={year - 1} toYear={year} onClose={() => setDlg(null)}
          load={loadLastYear}
          onCopy={async (ids) => {
            const out = await copyGoals(year - 1, year, ids);
            setDlg(null);
            await load();
            const made = out.created;
            if (made.length === 0) { showToast(`Nothing to copy: these goals are already in ${year}.`, 'info'); return; }
            showUndoToast({
              message: `${made.length} goal${made.length === 1 ? '' : 's'} copied to ${year}${out.skipped ? `, ${out.skipped} already there` : ''}.`,
              onUndo: async () => { await Promise.all(made.map((g) => deleteGoal(g.id))); await load(); },
            });
          }} />
      )}
      {dlg?.t === 'delete-goal' && (
        <ModalDialog title="Delete this goal?" message={`"${dlg.goal.title}" and its ${achievementCount(dlg.goal.achievement_count).toLowerCase()} are deleted for good. Archive it instead to keep them.`}
          confirmLabel="Delete" cancelLabel="Cancel" onCancel={() => setDlg(null)} onConfirm={() => void removeGoal(dlg.goal)} />
      )}
      {dlg?.t === 'delete-achievement' && (
        <ModalDialog title="Delete this achievement?" message={`"${dlg.achievement.title}" is deleted for good.${dlg.achievement.source === 'auto' ? ' Its note will not be suggested for this goal again.' : ''}`}
          confirmLabel="Delete" cancelLabel="Cancel" onCancel={() => setDlg(null)} onConfirm={() => void removeAch(dlg.achievement)} />
      )}
    </div>
  );
}

/** Plain text with its line breaks kept and links clickable (descriptions often hold dashboard links). */
function RichText({ text, className }: { text: string; className?: string }) {
  return (
    <p className={className}>
      {linkParts(text).map((part, i) => (part.href
        ? <a key={i} href={part.href} target="_blank" rel="noopener noreferrer">{part.text}</a>
        : <span key={i}>{part.text}</span>))}
    </p>
  );
}

/** Copies its text; the icon turns into a tick for a moment so you see it worked. */
function CopyButton({ text, label, className, children, title }: { text: string; label: string; className?: string; children?: React.ReactNode; title?: string }) {
  const [done, setDone] = useState(false);
  return (
    <button type="button" className={className} title={done ? 'Copied' : title || label} aria-label={label}
      onClick={async () => {
        if (await copyText(text)) { setDone(true); window.setTimeout(() => setDone(false), 1400); }
        else showToast('Copying did not work here. Select the text and copy it by hand.', 'error');
      }}>
      {done ? <Check /> : <Copy />}{children}
    </button>
  );
}

/** Status pill that is also the menu to change it (like the company goal plan). */
function StatusMenu({ status, onPick, label }: { status: Goal['status']; onPick: (s: Goal['status']) => void; label: string }) {
  return (
    <label className={`gl-status gl-status-sel st-${status}`} title="Change the status" data-label={STATUS_LABEL[status]}>
      <span className="sr-only">Status of {label}</span>
      <select value={status} onChange={(e) => onPick(e.target.value as Goal['status'])} onClick={(e) => e.stopPropagation()}>
        {GOAL_STATUSES.map((st) => <option key={st} value={st}>{STATUS_LABEL[st]}</option>)}
      </select>
      <ChevronDown aria-hidden="true" />
    </label>
  );
}

/** A goal opened large: full description, status, and every achievement with copy, edit, archive and delete. */
function GoalView({ goal, detail, onClose, onStatus, onEdit, onAdd, onArchive, onDelete, onEditAchievement, onArchiveAchievement, onDeleteAchievement, onOpenNote, onOpenSource, suspended }: {
  goal: Goal;
  detail?: Goal;
  onClose: () => void;
  onStatus: (s: Goal['status']) => void;
  onEdit: () => void;
  onAdd: () => void;
  onArchive: () => void;
  onDelete: () => void;
  onEditAchievement: (a: GoalAchievement) => void;
  onArchiveAchievement: (a: GoalAchievement) => void;
  onDeleteAchievement: (a: GoalAchievement) => void;
  onOpenNote: (a: GoalAchievement) => void;
  onOpenSource: (src: NonNullable<GoalAchievement['sources']>[number]) => void;
  suspended: boolean;
}) {
  useEscapeClose(onClose, !suspended);
  const box = useRef<HTMLDivElement>(null);
  useFocusTrap(box, !suspended);
  const achievements = detail?.achievements ?? null;
  const live = (achievements ?? []).filter((a) => !a.is_archived);
  return (
    <div role="presentation" className="modal-backdrop gl-view-back" onClick={onClose}>
      <div ref={box} className="modal-content gl-view" role="dialog" aria-modal="true" aria-label={goal.title} onClick={(e) => e.stopPropagation()} data-testid="goal-view">
        <header className="gl-view-head">
          <div className="gl-view-tt">
            <p className="gl-kicker">{goal.group || 'Goal'} · {goal.year}</p>
            <h2>{goal.title}</h2>
          </div>
          <div className="gl-view-act">
            {goal.is_archived ? <span className="gl-status st-archived">Archived</span> : <StatusMenu status={goal.status} onPick={onStatus} label={goal.title} />}
            <button type="button" className="gl-tool gl-sm" onClick={onAdd}><Plus /> Achievement</button>
            {live.length > 0 && <CopyButton text={goalCopyText(live)} label="Copy all achievements" className="gl-icon gl-copy-all" />}
            <CopyButton text={copilotPrompt(goal)} label="Copy a prompt for your e-mail assistant" className="gl-tool gl-sm"
              title="Copies a prompt for Copilot in Outlook (or another e-mail assistant): it searches your mails for evidence of this goal. Paste its answer into the AI Bubbler to add the achievements.">
              {' '}Mail prompt
            </CopyButton>
            <button type="button" className="gl-icon" onClick={onEdit} title="Edit the goal" aria-label="Edit the goal"><Pencil /></button>
            <button type="button" className="gl-icon" onClick={onArchive} title={goal.is_archived ? 'Restore' : 'Archive'} aria-label={goal.is_archived ? 'Restore the goal' : 'Archive the goal'}>{goal.is_archived ? <ArchiveRestore /> : <Archive />}</button>
            <button type="button" className="gl-icon is-danger" onClick={onDelete} title="Delete" aria-label="Delete the goal"><Trash2 /></button>
            <button type="button" className="gl-x" onClick={onClose} aria-label="Close"><X /></button>
          </div>
        </header>
        <div className="gl-view-body">
          {goal.goal_text && <RichText className="gl-goal-full" text={goal.goal_text} />}
          <div className="gl-view-sec">
            <h3>Achievements <span className="gl-group-n">{live.length}</span></h3>
          </div>
          {achievements === null && <AiBubbles variant="field" label="Loading achievements…" />}
          {achievements && achievements.length === 0 && (
            <p className="gl-none">Nothing yet. Save a note about it, or <button type="button" className="gl-link" onClick={onAdd}>add one by hand</button>.</p>
          )}
          {achievements?.map((a) => (
            <div key={a.id} className={`gl-ach${a.is_archived ? ' is-archived' : ''}`} data-achievement={a.id}>
              <span className="gl-ach-date">{germanDay(a.achieved_on)}</span>
              <div className="gl-ach-tx">
                <b>{a.title}{a.source === 'auto' && <span className="gl-auto" title="Found when the note was saved"><Sparkles aria-hidden="true" />from note</span>}
                  {lengthTone(achievementLength(a)) !== 'ok' && (
                    <span className={`gl-len is-${lengthTone(achievementLength(a))}`} title={`Title and text as copied: ${achievementLength(a)} of at most ${ACHIEVEMENT_LIMIT} characters`}>
                      {achievementLength(a)} / {ACHIEVEMENT_LIMIT}
                    </span>
                  )}
                </b>
                {a.description && <RichText className="gl-ach-desc" text={a.description} />}
                {/* an entry merged in the year review rests on several notes and activities: show them all */}
                {(a.sources?.length ?? 0) > 1 && (
                  <div className="gl-srcs gl-ach-srcs" data-testid="achievement-sources" aria-label="Rests on">
                    {a.sources!.map((src) => (
                      <button key={`${src.kind}-${src.id}`} type="button" className="gl-src" onClick={() => onOpenSource(src)}
                        title={`${src.kind === 'note' ? 'Open the note' : 'Open the activity'}: ${src.title ?? ''}${src.date ? ` (${germanDay(src.date)})` : ''}`}>
                        {src.kind === 'note' ? <FileText aria-hidden="true" /> : <ListChecks aria-hidden="true" />}
                        {src.is_personal && <PersonalLock className="!ml-0 !mr-0.5" />}
                        <span>{src.title}</span>
                      </button>
                    ))}
                  </div>
                )}
                {(a.sources?.length ?? 0) <= 1 && a.note_title && (
                  <button type="button" className="gl-link" onClick={() => onOpenNote(a)} title="Open the note">
                    <FileText aria-hidden="true" />{a.is_personal && <PersonalLock className="!ml-0 !mr-1" />}{a.note_title}
                    {a.account_name && <span className={`gl-acct ${ACCOUNT_NAME_CLASS}`}>· {a.account_name}</span>}
                  </button>
                )}
                {(a.sources?.length ?? 0) <= 1 && !a.note_title && a.activity_title && (
                  <button type="button" className="gl-link" onClick={() => onOpenNote(a)} title="Open the activity">
                    <ListChecks aria-hidden="true" />{a.is_personal && <PersonalLock className="!ml-0 !mr-1" />}{a.activity_title}
                    {a.account_name && <span className={`gl-acct ${ACCOUNT_NAME_CLASS}`}>· {a.account_name}</span>}
                  </button>
                )}
                {(((a.sources?.length ?? 0) > 1 && (a.people?.length ?? 0) > 0) || (a.customers?.length ?? 0) > 0) && (
                  <small className="gl-ach-who">
                    {(a.sources?.length ?? 0) > 1 && (a.people?.length ?? 0) > 0 && <span>with {a.people!.slice(0, 5).join(', ')}{a.people!.length > 5 ? ` +${a.people!.length - 5}` : ''}</span>}
                    {(a.customers?.length ?? 0) > 0 && <span className="gl-cust" title="Customer contacts"><Building2 aria-hidden="true" />{a.customers!.slice(0, 5).join(', ')}{a.customers!.length > 5 ? ` +${a.customers!.length - 5}` : ''}</span>}
                  </small>
                )}
              </div>
              <div className="gl-acts">
                <CopyButton text={achievementCopyText(a)} label={`Copy: ${a.title}`} className="gl-copy" />
                <button type="button" onClick={() => onEditAchievement(a)} title="Edit" aria-label={`Edit ${a.title}`}><Pencil /></button>
                <button type="button" onClick={() => onArchiveAchievement(a)} title={a.is_archived ? 'Restore' : 'Archive'} aria-label={`${a.is_archived ? 'Restore' : 'Archive'} ${a.title}`}>{a.is_archived ? <ArchiveRestore /> : <Archive />}</button>
                <button type="button" className="is-danger" onClick={() => onDeleteAchievement(a)} title="Delete" aria-label={`Delete ${a.title}`}><Trash2 /></button>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
