import { useRef, useState } from 'react';
import { X } from 'lucide-react';
import { useEscapeClose } from '../../hooks/useDialogClose';
import { useFocusTrap } from '../../hooks/useFocusTrap';
import type { Goal, GoalAchievement, GoalInput, GoalStatus } from '../../services/api/goals.api';
import AiBubbles from '../common/AiBubbles';
import { STATUS_LABEL } from '../../utils/goals/goals';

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
export function GoalDialog({ goal, year, years, categories = [], onSave, onClose }: {
  goal: Goal | null;
  year: number;
  years: number[];
  categories?: string[];
  onSave: (body: GoalInput) => Promise<void>;
  onClose: () => void;
}) {
  const [title, setTitle] = useState(goal?.title ?? '');
  const [text, setText] = useState(goal?.goal_text ?? '');
  const [goalYear, setGoalYear] = useState(goal?.year ?? year);
  const [status, setStatus] = useState<GoalStatus>(goal?.status ?? 'active');
  const [category, setCategory] = useState(goal?.category ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const save = async () => {
    if (!title.trim()) { setError('Give the goal a title.'); return; }
    setBusy(true);
    setError(null);
    try {
      await onSave({ title: title.trim(), goal_text: text.trim() || null, year: goalYear, status, category: category.trim() || null });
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
          <input value={category} onChange={(e) => setCategory(e.target.value)} list="gl-categories" maxLength={60} placeholder="e.g. Skills" />
          <datalist id="gl-categories">{categories.map((c) => <option key={c} value={c} />)}</datalist>
        </label>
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
      <p className="gl-hint">Only goals <b>In progress</b> are checked when you save a note. The group sorts the goal on the page (for example Business Outcomes, Skills, Behaviors, like in your company goal plan).</p>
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
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const save = async () => {
    if (!title.trim()) { setError('Say in a few words what you achieved.'); return; }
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
