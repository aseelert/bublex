import { useEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { useEscapeClose } from '../../hooks/useDialogClose';
import { useFocusTrap } from '../../hooks/useFocusTrap';
import { getGoalGroups, type Goal, type GoalAchievement, type GoalGroup, type GoalInput, type GoalStatus } from '../../services/api/goals.api';
import AiBubbles from '../common/AiBubbles';
import { ACHIEVEMENT_LIMIT, achievementLength, lengthTone, STATUS_LABEL } from '../../utils/goals/goals';

function Shell({ title, onClose, children, footer }: { title: string; onClose: () => void; children: React.ReactNode; footer: React.ReactNode }) {
  useEscapeClose(onClose);
  const box = useRef<HTMLDivElement>(null);
  useFocusTrap(box);
  return (
    <div role="presentation" className="modal-backdrop" onClick={onClose}>
      <div ref={box} className="modal-content gl-dlg" role="dialog" aria-modal="true" aria-label={title} onClick={(e) => e.stopPropagation()}>
        <div className="gl-dlg-head">
          <h3>{title}</h3>
          <button type="button" className="gl-x" onClick={onClose} aria-label="Close"><X /></button>
        </div>
        <div className="gl-dlg-body">{children}</div>
        <div className="gl-dlg-foot">{footer}</div>
      </div>
    </div>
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
    <Shell title={goal ? 'Edit goal' : 'New goal'} onClose={onClose} footer={(
      <>
        <button type="button" className="btn btn-secondary" onClick={onClose}>Cancel</button>
        <button type="button" className="btn btn-primary" onClick={() => void save()} disabled={busy}>
          {busy ? <AiBubbles variant="dots" label="Saving" /> : goal ? 'Save' : 'Add goal'}
        </button>
      </>
    )}>
      <label className="gl-field">
        <span>Goal</span>
        <input autoFocus value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Win two reference customers"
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
            <input autoFocus value={newGroup} onChange={(e) => setNewGroup(e.target.value)} maxLength={60} placeholder="e.g. Skills" />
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
  const [day, setDay] = useState(achievement?.achieved_on ?? new Date().toISOString().slice(0, 10));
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
    <Shell title={achievement ? 'Edit achievement' : 'Add achievement'} onClose={onClose} footer={(
      <>
        <button type="button" className="btn btn-secondary" onClick={onClose}>Cancel</button>
        <button type="button" className="btn btn-primary" onClick={() => void save()} disabled={busy}>
          {busy ? <AiBubbles variant="dots" label="Saving" /> : achievement ? 'Save' : 'Add'}
        </button>
      </>
    )}>
      <label className="gl-field">
        <span>Achievement</span>
        <input autoFocus value={title} onChange={(e) => setTitle(e.target.value)} maxLength={500}
          placeholder="e.g. Pilot signed with Acme Retail" onKeyDown={(e) => { if (e.key === 'Enter') void save(); }} />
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
    <Shell title="Your goal tool" onClose={onClose} footer={(
      <>
        {url && <button type="button" className="btn btn-secondary gl-dlg-left" onClick={() => void save(true)} disabled={busy}>Remove link</button>}
        <button type="button" className="btn btn-secondary" onClick={onClose}>Cancel</button>
        <button type="button" className="btn btn-primary" onClick={() => void save()} disabled={busy}>
          {busy ? <AiBubbles variant="dots" label="Saving" /> : 'Save'}
        </button>
      </>
    )}>
      <p className="gl-hint">Optional: where your company keeps your official goals. The Goals page then has a button that opens it.</p>
      <label className="gl-field">
        <span>Name</span>
        <input autoFocus value={name} onChange={(e) => setName(e.target.value)} maxLength={100} placeholder="e.g. SAP SuccessFactors" />
      </label>
      <label className="gl-field">
        <span>Link</span>
        <input value={link} onChange={(e) => setLink(e.target.value)} placeholder="https://…" onKeyDown={(e) => { if (e.key === 'Enter') void save(); }} />
      </label>
      {error && <p className="gl-err" role="alert">{error}</p>}
    </Shell>
  );
}
