import { useEffect, useRef, useState } from 'react';
import { ExternalLink, FileText, ListChecks, Sparkles, X } from 'lucide-react';
import { useDialogClose } from '../../hooks/useDialogClose';
import UnsavedChangesDialog from '../common/UnsavedChangesDialog';
import { useFocusTrap } from '../../hooks/useFocusTrap';
import { draftAchievement, getGoalGroups, redraftAchievement, type Goal, type GoalAchievement, type GoalGroup, type GoalInput, type GoalStatus } from '../../services/api/goals.api';
import AiModelPill from '../common/AiModelPill';
import { PersonalLock } from '../common/IncludePrivateChip';
import { ACCOUNT_NAME_CLASS } from '../../utils/account/accountMask';
import AiBubbles from '../common/AiBubbles';
import AiStopButton from '../common/AiStopButton';
import { useCancelableRequest } from '../../hooks/useCancelableRequest';
import { isAiStopped } from '../../utils/ai/aiStop';
import { toLocalDay } from '../../utils/date';
import { ACHIEVEMENT_LIMIT, achievementLength, germanDay, lengthTone, STATUS_LABEL } from '../../utils/goals/goals';

/** `values`: what can be typed or chosen in the window. When it differs from the start, closing asks first (#191).
 * `footer` gets the function that closes with this question. */
function Shell({ title, onClose, children, footer, wide = false, values = null }: {
  title: string; onClose: () => void; children: React.ReactNode; footer: (close: () => void) => React.ReactNode; wide?: boolean; values?: unknown;
}) {
  const now = JSON.stringify(values);
  const [start] = useState(now);
  const closing = useDialogClose({ dirty: now !== start, onClose });
  const close = closing.requestClose;
  const box = useRef<HTMLDivElement>(null);
  useFocusTrap(box);
  return (
    <>
    <div role="presentation" className="modal-backdrop" onClick={close}>
      <div ref={box} className={`modal-content gl-dlg${wide ? ' gl-dlg-wide' : ''}`} role="dialog" aria-modal="true" aria-label={title} onClick={(e) => e.stopPropagation()}>
        <div className="gl-dlg-head">
          <h3>{title}</h3>
          <button type="button" className="gl-x" onClick={close} aria-label="Close"><X /></button>
        </div>
        <div className="gl-dlg-body">{children}</div>
        <div className="gl-dlg-foot">{footer(close)}</div>
      </div>
    </div>
    {closing.confirming && <UnsavedChangesDialog onDiscard={closing.discard} onKeepEditing={closing.keepEditing} />}
    </>
  );
}

/** Create or edit a goal: title, what counts as done, year and status. */
const NEW_GROUP = -1;

export function GoalDialog({ goal, year, years, groups = [], groupId = null, onSave, onClose }: {
  goal: Goal | null;
  year: number;
  years: number[];
  /** The groups of the page's year. */
  groups?: GoalGroup[];
  /** Preselected group (the + of a group header). */
  groupId?: number | null;
  onSave: (body: GoalInput) => Promise<void>;
  onClose: () => void;
}) {
  const [title, setTitle] = useState(goal?.title ?? '');
  const [text, setText] = useState(goal?.goal_text ?? '');
  const [goalYear, setGoalYear] = useState(goal?.year ?? year);
  const [status, setStatus] = useState<GoalStatus>(goal?.status ?? 'active');
  const [group, setGroup] = useState<number | null>(goal ? goal.group_id : groupId);
  const [newGroup, setNewGroup] = useState('');
  const [yearGroups, setYearGroups] = useState<GoalGroup[]>(groups);
  // the goal's year decides which groups can be picked
  useEffect(() => {
    if (goalYear === year) { setYearGroups(groups); return; }
    getGoalGroups(goalYear).then(setYearGroups).catch(() => setYearGroups([]));
  }, [goalYear, year, groups]);
  // another year: keep the group by its name (an existing group of that year, or a new one with the same name)
  const groupName = useRef<string | null>(goal?.group ?? groups.find((g) => g.id === groupId)?.name ?? null);
  useEffect(() => {
    if (group && group !== NEW_GROUP) {
      const known = [...groups, ...yearGroups].find((g) => g.id === group);
      if (known) groupName.current = known.name;
    }
  }, [group, groups, yearGroups]);
  useEffect(() => {
    if (!group || group === NEW_GROUP || yearGroups.some((g) => g.id === group)) return;
    const same = yearGroups.find((g) => g.name === groupName.current);
    if (same) setGroup(same.id);
    else if (groupName.current) { setGroup(NEW_GROUP); setNewGroup(groupName.current); }
    else setGroup(null);
  }, [yearGroups, group]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const save = async () => {
    if (!title.trim()) { setError('Give the goal a title.'); return; }
    setBusy(true);
    setError(null);
    try {
      const groupBody: Partial<GoalInput> = group === NEW_GROUP ? { group: newGroup.trim() || null } : { group_id: group };
      await onSave({ title: title.trim(), goal_text: text.trim() || null, year: goalYear, status, ...groupBody });
    } catch {
      setError('The goal could not be saved.');
      setBusy(false);
    }
  };
  return (
    <Shell title={goal ? 'Edit goal' : 'New goal'} values={[title, text, goalYear, status, group, newGroup]} onClose={onClose} footer={(close) => (
      <>
        <button type="button" className="btn btn-secondary" onClick={close}>Cancel</button>
        <button type="button" className="btn btn-primary" onClick={() => void save()} disabled={busy}>
          {busy ? <AiBubbles variant="dots" label="Saving" /> : goal ? 'Save' : 'Add goal'}
        </button>
      </>
    )}>
      <label className="gl-field">
        <span>Goal</span>
        <input autoFocus value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Win two reference customers" data-suggest
          onKeyDown={(e) => { if (e.key === 'Enter') void save(); }} maxLength={200} />
      </label>
      <label className="gl-field">
        <span>What counts as done</span>
        <textarea value={text} onChange={(e) => setText(e.target.value)} rows={10}
          placeholder="Describe it in a few words. Notes are matched against this text, so name the topics that count." />
      </label>
      <div className="gl-row">
        <label className="gl-field">
          <span>Group</span>
          <select value={group ?? ''} onChange={(e) => setGroup(e.target.value === '' ? null : Number(e.target.value))}>
            <option value="">No group</option>
            {yearGroups.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
            <option value={NEW_GROUP}>New group…</option>
          </select>
        </label>
        {group === NEW_GROUP && (
          <label className="gl-field">
            <span>Name of the new group</span>
            <input autoFocus value={newGroup} onChange={(e) => setNewGroup(e.target.value)} maxLength={60} placeholder="e.g. Skills" data-suggest />
          </label>
        )}
        <label className="gl-field gl-field-year">
          <span>Year</span>
          <select value={goalYear} onChange={(e) => setGoalYear(Number(e.target.value))}>
            {years.map((y) => <option key={y} value={y}>{y}</option>)}
          </select>
        </label>
      </div>
      <div className="gl-field">
          <span>Status</span>
          <div className="gl-seg" role="radiogroup" aria-label="Status">
            {(['active', 'overachieved', 'achieved', 'not_achieved', 'dropped'] as GoalStatus[]).map((s) => (
              <button key={s} type="button" role="radio" aria-checked={status === s} className={status === s ? 'is-on' : ''} onClick={() => setStatus(s)}>
                {STATUS_LABEL[s]}
              </button>
            ))}
          </div>
      </div>
      <p className="gl-hint">Only goals <b>In progress</b> are checked when you save a note. Groups belong to a year, like the groups of your company goal plan; a goal moved to another year keeps its group by name.</p>
      {error && <p className="gl-err" role="alert">{error}</p>}
    </Shell>
  );
}

/** Add or edit an achievement by hand: title, date, a short description and (when editing) the goal it counts for. */
export function AchievementDialog({ achievement, goals, goalId, onSave, onClose }: {
  achievement: GoalAchievement | null;
  goals: Goal[];
  goalId: number;
  onSave: (body: { title: string; description: string | null; achieved_on: string | null; goal_id: number }) => Promise<void>;
  onClose: () => void;
}) {
  const [title, setTitle] = useState(achievement?.title ?? '');
  const [description, setDescription] = useState(achievement?.description ?? '');
  const [day, setDay] = useState(achievement?.achieved_on ?? toLocalDay());
  const [target, setTarget] = useState(achievement?.goal_id ?? goalId);
  const used = achievementLength({ title: title.trim(), description: description.trim() || null });
  const tone = lengthTone(used);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const save = async () => {
    if (!title.trim()) { setError('Say in a few words what you achieved.'); return; }
    if (used > ACHIEVEMENT_LIMIT) { setError(`Title and text together have ${used} characters; at most ${ACHIEVEMENT_LIMIT} fit into SuccessFactors.`); return; }
    setBusy(true);
    setError(null);
    try {
      await onSave({ title: title.trim(), description: description.trim() || null, achieved_on: day || null, goal_id: target });
    } catch {
      setError('The achievement could not be saved.');
      setBusy(false);
    }
  };
  return (
    <Shell title={achievement ? 'Edit achievement' : 'Add achievement'} values={[title, description, day, target]} onClose={onClose} footer={(close) => (
      <>
        <button type="button" className="btn btn-secondary" onClick={close}>Cancel</button>
        <button type="button" className="btn btn-primary" onClick={() => void save()} disabled={busy}>
          {busy ? <AiBubbles variant="dots" label="Saving" /> : achievement ? 'Save' : 'Add'}
        </button>
      </>
    )}>
      <label className="gl-field">
        <span>Achievement</span>
        <input autoFocus value={title} onChange={(e) => setTitle(e.target.value)} maxLength={500}
          placeholder="e.g. Pilot signed with Acme Retail" data-suggest onKeyDown={(e) => { if (e.key === 'Enter') void save(); }} />
      </label>
      <div className="gl-row">
        <label className="gl-field gl-field-year">
          <span>Date</span>
          <input type="date" value={day ?? ''} onChange={(e) => setDay(e.target.value)} />
        </label>
        <label className="gl-field">
          <span>Counts for</span>
          <select value={target} onChange={(e) => setTarget(Number(e.target.value))}>
            {goals.map((g) => <option key={g.id} value={g.id}>{g.title}</option>)}
          </select>
        </label>
      </div>
      <label className="gl-field">
        <span>Details (optional)</span>
        <textarea value={description} onChange={(e) => setDescription(e.target.value)} rows={12} placeholder="Numbers, names, what changed, links." />
      </label>
      <p className={`gl-count-chars is-${tone}`} aria-live="polite" data-testid="achievement-length">
        {used} / {ACHIEVEMENT_LIMIT} characters (title and text, as copied){tone === 'over' ? ': too long for SuccessFactors' : ''}
      </p>
      {achievement?.note_title && <p className="gl-hint">From the note <b>{achievement.note_title}</b>.</p>}
      {error && <p className="gl-err" role="alert">{error}</p>}
    </Shell>
  );
}

/** The optional link to the company's own goal tool (for example SAP SuccessFactors), shown on the Goals page. */
export function GoalToolDialog({ url, label, onSave, onClose }: {
  url: string | null;
  label: string | null;
  onSave: (url: string | null, label: string | null) => Promise<void>;
  onClose: () => void;
}) {
  const [link, setLink] = useState(url ?? '');
  const [name, setName] = useState(label ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const save = async (clear = false) => {
    const value = clear ? '' : link.trim();
    if (value && !/^https?:\/\//i.test(value)) { setError('The link must start with https:// or http://'); return; }
    setBusy(true);
    setError(null);
    try {
      await onSave(value || null, clear ? null : name.trim() || null);
    } catch {
      setError('The link could not be saved.');
      setBusy(false);
    }
  };
  return (
    <Shell title="Your goal tool" values={[name, link]} onClose={onClose} footer={(close) => (
      <>
        {url && <button type="button" className="btn btn-secondary gl-dlg-left" onClick={() => void save(true)} disabled={busy}>Remove link</button>}
        <button type="button" className="btn btn-secondary" onClick={close}>Cancel</button>
        <button type="button" className="btn btn-primary" onClick={() => void save()} disabled={busy}>
          {busy ? <AiBubbles variant="dots" label="Saving" /> : 'Save'}
        </button>
      </>
    )}>
      <p className="gl-hint">Optional: where your company keeps your official goals. The Goals page then has a button that opens it.</p>
      <label className="gl-field">
        <span>Name</span>
        <input autoFocus value={name} onChange={(e) => setName(e.target.value)} maxLength={100} placeholder="e.g. SAP SuccessFactors" data-suggest />
      </label>
      <label className="gl-field">
        <span>Link</span>
        <input value={link} onChange={(e) => setLink(e.target.value)} placeholder="https://…" onKeyDown={(e) => { if (e.key === 'Enter') void save(); }} />
      </label>
      {error && <p className="gl-err" role="alert">{error}</p>}
    </Shell>
  );
}

/** Where an achievement comes from, as the review shows it. */
export interface AchievementSource {
  kind: 'note' | 'activity';
  id: number;
  title: string | null;
  account_id?: number | null;
  account_name?: string | null;
  is_personal?: boolean;
  people?: string[];
  date?: string | null;
  excerpt?: string | null;
}

export function sourceOf(a: GoalAchievement): AchievementSource | null {
  if (a.note_id) return { kind: 'note', id: a.note_id, title: a.note_title, account_id: a.account_id, account_name: a.account_name, is_personal: a.is_personal, people: a.people, date: a.source_date, excerpt: a.source_excerpt };
  if (a.activity_id) return { kind: 'activity', id: a.activity_id, title: a.activity_title ?? null, account_id: a.account_id, account_name: a.account_name, is_personal: a.is_personal, people: a.people, date: a.source_date, excerpt: a.source_excerpt };
  return null;
}

export interface ReviewSave { goal_id: number; title: string; description: string | null; achieved_on: string | null }

const FITS: Record<string, string> = { clear: 'Fits clearly', possible: 'Might fit', no: 'Hardly fits' };

/**
 * Review an achievement before it counts: where it comes from (note or activity, account, people, date, the start of
 * its text), which goal it goes to (changeable), and the text as it would go into the goal tool: a title and a summary,
 * together at most 1,000 characters. "Write with AI" lets the AI (model chip) write title and summary for the chosen
 * goal; everything stays editable. Used for suggestions (To review), for "+ Goal" on a note or activity and to edit an
 * achievement that came from one.
 */
export function AchievementReviewDialog({ heading, source, goals, initial, achievementId, autoDraft = false, saveLabel, onSave, onDismiss, onOpenSource, onClose }: {
  heading: string;
  source: AchievementSource | null;
  goals: Goal[];
  initial: { goal_id: number; title: string; description: string | null; achieved_on: string | null };
  /** An achievement that exists already (a suggestion or one to edit): the AI writes it again from its source. */
  achievementId?: number;
  /** Let the AI write title and summary at once (a new achievement from "+ Goal"). */
  autoDraft?: boolean;
  saveLabel: string;
  onSave: (body: ReviewSave) => Promise<void>;
  onDismiss?: () => Promise<void>;
  onOpenSource?: (source: AchievementSource) => void;
  onClose: () => void;
}) {
  const [goalId, setGoalId] = useState(initial.goal_id);
  const [title, setTitle] = useState(initial.title);
  const [description, setDescription] = useState(initial.description ?? '');
  const [day, setDay] = useState(initial.achieved_on ?? source?.date ?? toLocalDay());
  const [drafting, setDrafting] = useState(false);
  const draftRequest = useCancelableRequest(); // the Stop button while the AI writes title and summary
  const [fits, setFits] = useState<string | null>(null);
  const [reason, setReason] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const edited = useRef(false);
  const used = achievementLength({ title: title.trim(), description: description.trim() || null });
  const tone = lengthTone(used);
  const goal = goals.find((g) => g.id === goalId);

  const write = async (forGoal: number) => {
    if (!source) return;
    setDrafting(true);
    setError(null);
    const signal = draftRequest.start();
    try {
      const d = achievementId
        ? await redraftAchievement(achievementId, forGoal, signal)
        : await draftAchievement(forGoal, source.kind === 'note' ? { note_id: source.id } : { action_item_id: source.id }, signal);
      setTitle(d.title);
      setDescription(d.description ?? '');
      if (d.achieved_on) setDay(d.achieved_on);
      setFits(d.fits);
      setReason(d.reason ?? null);
      edited.current = false;
    } catch (err) {
      if (isAiStopped(err)) return; // stopped: title and summary stay as they were
      const detail = (err as { response?: { data?: { detail?: string } } })?.response?.data?.detail;
      setError(detail || 'The AI could not write it. Write it yourself, or try again.');
    } finally {
      if (!signal.aborted) setDrafting(false);
    }
  };
  const stopWriting = () => { draftRequest.stop(); setDrafting(false); };
  useEffect(() => { if (autoDraft) void write(initial.goal_id); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const pickGoal = (id: number) => {
    setGoalId(id);
    // nothing typed yet: write it for the new goal right away
    if (source && !edited.current && (autoDraft || fits !== null)) void write(id);
  };
  const save = async () => {
    if (!title.trim()) { setError('Say in a few words what you achieved.'); return; }
    if (used > ACHIEVEMENT_LIMIT) { setError(`Title and summary together have ${used} characters; at most ${ACHIEVEMENT_LIMIT} fit into the goal tool.`); return; }
    setBusy(true);
    setError(null);
    try {
      await onSave({ goal_id: goalId, title: title.trim(), description: description.trim() || null, achieved_on: day || null });
    } catch {
      setError('It could not be saved.');
      setBusy(false);
    }
  };
  const dismiss = async () => {
    if (!onDismiss) return;
    setBusy(true);
    try { await onDismiss(); } catch { setError('It could not be dismissed.'); setBusy(false); }
  };

  return (
    <Shell wide title={heading} values={[goalId, title, description, day]} onClose={onClose} footer={(close) => (
      <>
        {onDismiss && <button type="button" className="btn btn-secondary gl-dismiss" onClick={() => void dismiss()} disabled={busy}>Not for a goal</button>}
        <span className="gl-foot-gap" />
        <button type="button" className="btn btn-secondary" onClick={close}>Cancel</button>
        <button type="button" className="btn btn-primary" onClick={() => void save()} disabled={busy || drafting} data-testid="review-save">
          {busy ? <AiBubbles variant="dots" label="Saving" /> : saveLabel}
        </button>
      </>
    )}>
      {source && (
        <section className="gl-rv-src" data-testid="review-source" aria-label="Where it comes from">
          <div className="gl-rv-src-h">
            {source.kind === 'note' ? <FileText aria-hidden="true" /> : <ListChecks aria-hidden="true" />}
            <span className="gl-rv-kind">{source.kind === 'note' ? 'Note' : 'Activity'}</span>
            <b>{source.is_personal && <PersonalLock className="!ml-0 !mr-1" />}{source.title}</b>
            {onOpenSource && (
              <button type="button" className="gl-link gl-rv-open" onClick={() => onOpenSource(source)} title={`Open the ${source.kind}`}>
                <ExternalLink aria-hidden="true" /> Open
              </button>
            )}
          </div>
          <p className="gl-rv-meta">
            {source.account_name && <span className={ACCOUNT_NAME_CLASS}>{source.account_name}</span>}
            {(source.people?.length ?? 0) > 0 && <span>with {source.people!.join(', ')}</span>}
            {source.date && <span>{germanDay(source.date)}</span>}
          </p>
          {source.excerpt && <blockquote className="gl-rv-ex">{source.excerpt}</blockquote>}
        </section>
      )}
      <div className="gl-row">
        <label className="gl-field">
          <span>Counts for</span>
          <select value={goalId} onChange={(e) => pickGoal(Number(e.target.value))} data-testid="review-goal">
            {goals.map((g) => <option key={g.id} value={g.id}>{g.group ? `${g.group} · ` : ''}{g.title}</option>)}
          </select>
        </label>
        <label className="gl-field gl-field-year">
          <span>Date</span>
          <input type="date" value={day ?? ''} onChange={(e) => setDay(e.target.value)} />
        </label>
      </div>
      {goal?.goal_text && <p className="gl-rv-goal" title={goal.goal_text}>{goal.goal_text}</p>}
      <div className="gl-rv-ai">
        {source && (
          <button data-ai-control type="button" className="gl-tool gl-sm" onClick={() => void write(goalId)} disabled={drafting} data-testid="review-write">
            <Sparkles /> {drafting ? 'Writing…' : title ? 'Write again with AI' : 'Write with AI'}
          </button>
        )}
        {source && <AiModelPill feature="goal_match" />}
        {fits && !drafting && <span className={`gl-fit is-${fits}`}>{FITS[fits] ?? fits}</span>}
      </div>
      {reason && !drafting && <p className="gl-rv-reason" data-testid="review-reason">{reason}</p>}
      {drafting ? (
        <div className="gl-rv-wait"><div className="ai-wait-stack"><AiBubbles variant="field" label="Writing title and summary for this goal" /><AiStopButton onStop={stopWriting} title="Stop. Title and summary stay as they are." /></div></div>
      ) : (
        <>
          <label className="gl-field">
            <span>Achievement</span>
            <input value={title} onChange={(e) => { setTitle(e.target.value); edited.current = true; }} maxLength={500} autoFocus
              placeholder="e.g. Pilot signed with Acme Retail" data-suggest data-testid="review-title" />
          </label>
          <label className="gl-field">
            <span>Summary</span>
            <textarea value={description} onChange={(e) => { setDescription(e.target.value); edited.current = true; }} rows={8}
              placeholder="What you did, with whom, the result, and which part of the goal it serves." data-testid="review-summary" />
          </label>
          <p className={`gl-count-chars is-${tone}`} aria-live="polite" data-testid="achievement-length">
            {used} / {ACHIEVEMENT_LIMIT} characters (title and summary, as copied){tone === 'over' ? ': too long for the goal tool' : ''}
          </p>
        </>
      )}
      {error && (
        <p className="gl-err" role="alert">
          {error}
          {/model|ollama|provider|AI could not/i.test(error) && <> <a className="gl-link" href="/settings?section=ai">Open Settings → AI</a></>}
        </p>
      )}
    </Shell>
  );
}


/** Copy goals of another year into this one: pick which (all by default). Only title, text and group are copied. */
export function CopyGoalsDialog({ fromYear, toYear, load, onCopy, onClose }: {
  fromYear: number;
  toYear: number;
  load: () => Promise<Goal[]>;
  onCopy: (ids: number[]) => Promise<void>;
  onClose: () => void;
}) {
  const [goals, setGoals] = useState<Goal[] | null>(null);
  const [picked, setPicked] = useState<Set<number>>(new Set());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    load()
      .then((list) => { if (alive) { setGoals(list); setPicked(new Set(list.filter((g) => g.status !== 'dropped').map((g) => g.id))); } })
      .catch(() => { if (alive) { setGoals([]); setError(`The goals of ${fromYear} could not be loaded.`); } });
    return () => { alive = false; };
  }, [load, fromYear]);
  const toggle = (id: number) => setPicked((prev) => {
    const next = new Set(prev);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });
  const copy = async () => {
    setBusy(true);
    setError(null);
    try {
      await onCopy([...picked]);
    } catch {
      setError('The goals could not be copied.');
      setBusy(false);
    }
  };
  return (
    <Shell title={`Copy goals from ${fromYear}`} onClose={onClose} footer={(close) => (
      <>
        <button type="button" className="btn btn-secondary" onClick={close}>Cancel</button>
        <button type="button" className="btn btn-primary" onClick={() => void copy()} disabled={busy || picked.size === 0} data-testid="copy-goals-confirm">
          {busy ? <AiBubbles variant="dots" label="Copying" /> : `Copy ${picked.size} goal${picked.size === 1 ? '' : 's'} to ${toYear}`}
        </button>
      </>
    )}>
      <p className="gl-hint">Title, text and group are copied. The copies start in progress and without achievements; a goal that is already in {toYear} is skipped.</p>
      {goals === null && <AiBubbles variant="field" label={`Gathering the goals of ${fromYear}…`} />}
      {goals && goals.length === 0 && !error && <p className="gl-none">There are no goals in {fromYear}.</p>}
      {goals && goals.length > 0 && (
        <div className="gl-copy-list" role="group" aria-label={`Goals of ${fromYear}`}>
          {goals.map((g) => (
            <label key={g.id} className="gl-copy-row" data-testid="copy-goal-row">
              <input type="checkbox" checked={picked.has(g.id)} onChange={() => toggle(g.id)} />
              <span>
                <b>{g.title}</b>
                {g.goal_text && <small>{g.goal_text}</small>}
                <em>{[g.group, g.status === 'dropped' ? 'dropped' : null].filter(Boolean).join(' · ')}</em>
              </span>
            </label>
          ))}
        </div>
      )}
      {error && <p className="gl-err" role="alert">{error}</p>}
    </Shell>
  );
}
