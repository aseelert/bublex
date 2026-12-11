import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  Archive, ArchiveRestore, Check, ChevronDown, ChevronRight, Copy, Download, ExternalLink, FileText, Link2, Pencil, Plus, Sparkles, Trash2, Trophy, X,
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
  acceptAchievement, archiveAchievement, archiveGoal, createAchievement, createGoal, deleteAchievement, deleteGoal, dismissAchievement,
  exportGoalsMarkdown, getGoal, getGoals, getGoalSuggestions, restoreAchievement, restoreGoal, updateAchievement, updateGoal, updateGoalSettings,
  type Goal, type GoalAchievement, type GoalInput,
} from '../../services/api/goals.api';
import { achievementCopyText, achievementCount, exportFileName, germanDay, goalCopyText, linkParts, sortGoals, STATUS_LABEL, yearOptions } from '../../utils/goals/goals';
import { copyText } from '../../utils/clipboard';
import { AchievementDialog, GoalDialog, GoalToolDialog } from './GoalDialogs';

type Dlg =
  | { t: 'goal'; goal: Goal | null }
  | { t: 'achievement'; goal: Goal; achievement: GoalAchievement | null }
  | { t: 'delete-goal'; goal: Goal }
  | { t: 'delete-achievement'; achievement: GoalAchievement }
  | { t: 'tool' };

/**
 * Goals: this year's goals and what counts for them. Achievements come from notes (found when a note is saved,
 * see the "Goals from notes" flag) or are added by hand. Possible matches wait in "To review".
 */
export default function GoalsPage() {
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const year = Number(params.get('year')) || new Date().getFullYear();
  const [goals, setGoals] = useState<Goal[] | null>(null);
  const [years, setYears] = useState<number[]>([]);
  const [suggestions, setSuggestions] = useState<GoalAchievement[]>([]);
  const [details, setDetails] = useState<Record<number, Goal>>({});
  const [includeArchived, setIncludeArchived] = useState(false);
  const [open, setOpen] = useState<Set<number>>(() => {
    return new Set(getJSON<number[]>('goalsOpen', []));
  });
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
      setSuggestions(sugg);
      setError(null);
    } catch {
      setError('The goals could not be loaded.');
      setGoals([]);
    }
  }, [year, includeArchived]);
  useEffect(() => { setGoals(null); void load(); }, [load]);

  const loadDetail = useCallback(async (id: number) => {
    try {
      const goal = await getGoal(id, includeArchived);
      setDetails((d) => ({ ...d, [id]: goal }));
    } catch { /* the row stays as it is */ }
  }, [includeArchived]);
  useEffect(() => { open.forEach((id) => void loadDetail(id)); }, [open, loadDetail]);

  const toggle = (id: number) => setOpen((prev) => {
    const next = new Set(prev);
    if (next.has(id)) next.delete(id); else next.add(id);
    setJSON('goalsOpen', [...next]);
    return next;
  });
  const refresh = async (goalId?: number) => {
    await load();
    if (goalId && open.has(goalId)) await loadDetail(goalId);
  };

  const options = useMemo(() => yearOptions(years), [years]);
  const totals = useMemo(() => (goals ?? []).filter((g) => !g.is_archived).reduce((n, g) => n + g.achievement_count, 0), [goals]);

  const saveGoal = async (goal: Goal | null, body: GoalInput) => {
    const saved = goal ? await updateGoal(goal.id, body) : await createGoal(body);
    setDlg(null);
    if (saved.year !== year) setParams({ year: String(saved.year) });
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
    showToast(`"${goal.title}" deleted with its achievements.`, 'success');
    await refresh();
  };

  const saveAchievement = async (goal: Goal, achievement: GoalAchievement | null, body: { title: string; description: string | null; achieved_on: string | null; goal_id: number }) => {
    if (achievement) await updateAchievement(achievement.id, body);
    else await createAchievement(body.goal_id, body);
    setDlg(null);
    await refresh(goal.id);
    if (body.goal_id !== goal.id && open.has(body.goal_id)) await loadDetail(body.goal_id);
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

  const openNote = (a: GoalAchievement) => { if (a.note_id && a.account_id) navigate(`/?account=${a.account_id}&note=${a.note_id}`); };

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

        <p className="gl-how">
          <Sparkles aria-hidden="true" />
          <span>When you save a note, it is checked against the active goals of its year. Clear matches are added here at once, unclear ones wait in <b>To review</b>. Sensitive notes are never checked.</span>
          <AiModelPill feature="goal_match" className="gl-model" />
        </p>

        {error && <div className="gl-card gl-error" role="alert">{error}</div>}

        {suggestions.length > 0 && (
          <section className="gl-card gl-review" aria-labelledby="gl-review-h" data-testid="goal-suggestions">
            <header><h2 id="gl-review-h">To review</h2><span className="gl-count">{suggestions.length}</span><small>Notes that might count for a goal</small></header>
            <ul>
              {suggestions.map((s) => (
                <li key={s.id} className="gl-sugg">
                  <span className="gl-sugg-ic"><Sparkles aria-hidden="true" /></span>
                  <div className="gl-sugg-tx">
                    <b>{s.title}</b>
                    <small>
                      for <em>{s.goal_title}</em>
                      {s.note_title && <> · <button type="button" className="gl-link" onClick={() => openNote(s)}><FileText aria-hidden="true" />{s.is_personal && <PersonalLock className="!ml-0 !mr-1" />}{s.note_title}</button></>}
                      {s.achieved_on && <> · {germanDay(s.achieved_on)}</>}
                    </small>
                  </div>
                  <div className="gl-sugg-act">
                    <button type="button" className="gl-pri gl-sm" onClick={() => void accept(s)}><Check /> Add</button>
                    <button type="button" className="gl-tool gl-sm" onClick={() => void dismiss(s)} aria-label={`Dismiss: ${s.title}`}><X /> Dismiss</button>
                  </div>
                </li>
              ))}
            </ul>
          </section>
        )}

        {goals === null && <div className="gl-card"><AiBubbles variant="field" label="Gathering your goals…" /></div>}

        {goals && goals.length === 0 && !error && (
          <div className="gl-card gl-empty">
            <span className="gl-empty-ic"><Trophy /></span>
            <p className="gl-empty-h">No goals for {year} yet</p>
            <p>Write down what you want to reach this year. Notes you save are then checked against it, so your achievements collect themselves.</p>
            <button type="button" className="gl-pri" onClick={() => setDlg({ t: 'goal', goal: null })}><Plus /> Add your first goal</button>
          </div>
        )}

        <div className="gl-list" data-testid="goals-list">
          {(goals ?? []).map((goal) => {
            const isOpen = open.has(goal.id);
            const detail = details[goal.id];
            return (
              <section key={goal.id} className={`gl-card gl-goal st-${goal.status}${goal.is_archived ? ' is-archived' : ''}${isOpen ? ' is-open' : ''}`} data-goal={goal.id}>
                <div className="gl-goal-row">
                  <button type="button" className="gl-goal-main" onClick={() => toggle(goal.id)} aria-expanded={isOpen}>
                    {isOpen ? <ChevronDown className="gl-chev" /> : <ChevronRight className="gl-chev" />}
                    <span className="gl-goal-tx">
                      <b>{goal.title}</b>
                      {goal.goal_text && <small>{goal.goal_text}</small>}
                    </span>
                  </button>
                  <div className="gl-goal-meta">
                    <span className={`gl-status st-${goal.status}`}>{goal.is_archived ? 'Archived' : STATUS_LABEL[goal.status]}</span>
                    <span className="gl-num" title={achievementCount(goal.achievement_count)}><Trophy aria-hidden="true" />{goal.achievement_count}</span>
                    {goal.suggestion_count > 0 && <span className="gl-num gl-num-sugg" title={`${goal.suggestion_count} to review`}><Sparkles aria-hidden="true" />{goal.suggestion_count}</span>}
                    {goal.last_achieved_on && <span className="gl-last">last {germanDay(goal.last_achieved_on)}</span>}
                  </div>
                  <div className="gl-acts">
                    {detail?.achievements && detail.achievements.length > 0 && isOpen && (
                      <CopyButton text={goalCopyText(detail.achievements.filter((x) => !x.is_archived))} label={`Copy all achievements of ${goal.title}`} />
                    )}
                    <button type="button" onClick={() => setDlg({ t: 'achievement', goal, achievement: null })} title="Add an achievement" aria-label={`Add an achievement to ${goal.title}`}><Plus /></button>
                    <button type="button" onClick={() => setDlg({ t: 'goal', goal })} title="Edit the goal" aria-label={`Edit ${goal.title}`}><Pencil /></button>
                    {goal.is_archived
                      ? <button type="button" onClick={() => void restore(goal)} title="Restore" aria-label={`Restore ${goal.title}`}><ArchiveRestore /></button>
                      : <button type="button" onClick={() => void archive(goal)} title="Archive" aria-label={`Archive ${goal.title}`}><Archive /></button>}
                    <button type="button" className="is-danger" onClick={() => setDlg({ t: 'delete-goal', goal })} title="Delete" aria-label={`Delete ${goal.title}`}><Trash2 /></button>
                  </div>
                </div>
                {isOpen && (
                  <div className="gl-achs">
                    {goal.goal_text && <RichText className="gl-goal-full" text={goal.goal_text} />}
                    {!detail && <AiBubbles variant="field" label="Loading achievements…" />}
                    {detail && detail.achievements && detail.achievements.length === 0 && (
                      <p className="gl-none">Nothing yet. Save a note about it, or <button type="button" className="gl-link" onClick={() => setDlg({ t: 'achievement', goal, achievement: null })}>add one by hand</button>.</p>
                    )}
                    {detail?.achievements?.map((a) => (
                      <div key={a.id} className={`gl-ach${a.is_archived ? ' is-archived' : ''}`} data-achievement={a.id}>
                        <span className="gl-ach-date">{germanDay(a.achieved_on)}</span>
                        <div className="gl-ach-tx">
                          <b>{a.title}{a.source === 'auto' && <span className="gl-auto" title="Found when the note was saved"><Sparkles aria-hidden="true" />from note</span>}</b>
                          {a.description && <RichText className="gl-ach-desc" text={a.description} />}
                          {a.note_title && (
                            <button type="button" className="gl-link" onClick={() => openNote(a)} title="Open the note">
                              <FileText aria-hidden="true" />{a.is_personal && <PersonalLock className="!ml-0 !mr-1" />}{a.note_title}
                              {a.account_name && <span className={`gl-acct ${ACCOUNT_NAME_CLASS}`}>· {a.account_name}</span>}
                            </button>
                          )}
                        </div>
                        <div className="gl-acts">
                          <CopyButton text={achievementCopyText(a)} label={`Copy: ${a.title}`} className="gl-copy" />
                          <button type="button" onClick={() => setDlg({ t: 'achievement', goal, achievement: a })} title="Edit" aria-label={`Edit ${a.title}`}><Pencil /></button>
                          {a.is_archived
                            ? <button type="button" onClick={() => void restoreAch(a)} title="Restore" aria-label={`Restore ${a.title}`}><ArchiveRestore /></button>
                            : <button type="button" onClick={() => void archiveAch(a)} title="Archive" aria-label={`Archive ${a.title}`}><Archive /></button>}
                          <button type="button" className="is-danger" onClick={() => setDlg({ t: 'delete-achievement', achievement: a })} title="Delete" aria-label={`Delete ${a.title}`}><Trash2 /></button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </section>
            );
          })}
        </div>
      </div>

      {dlg?.t === 'goal' && (
        <GoalDialog goal={dlg.goal} year={year} years={options} onClose={() => setDlg(null)} onSave={(body) => saveGoal(dlg.goal, body)} />
      )}
      {dlg?.t === 'achievement' && (
        <AchievementDialog achievement={dlg.achievement} goals={(goals ?? []).filter((g) => !g.is_archived || g.id === dlg.goal.id)} goalId={dlg.goal.id}
          onClose={() => setDlg(null)} onSave={(body) => saveAchievement(dlg.goal, dlg.achievement, body)} />
      )}
      {dlg?.t === 'tool' && (
        <GoalToolDialog url={tool.url} label={tool.label} onClose={() => setDlg(null)}
          onSave={async (url, label) => { const saved = await updateGoalSettings({ tool_url: url, tool_label: label }); setTool({ url: saved.tool_url, label: saved.tool_label }); setDlg(null); }} />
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
function CopyButton({ text, label, className }: { text: string; label: string; className?: string }) {
  const [done, setDone] = useState(false);
  return (
    <button type="button" className={className} title={done ? 'Copied' : label} aria-label={label}
      onClick={async () => {
        if (await copyText(text)) { setDone(true); window.setTimeout(() => setDone(false), 1400); }
        else showToast('Copying did not work here. Select the text and copy it by hand.', 'error');
      }}>
      {done ? <Check /> : <Copy />}
    </button>
  );
}
