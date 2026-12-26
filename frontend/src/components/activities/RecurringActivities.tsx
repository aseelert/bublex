import { useEffect, useRef, useState } from 'react';
import { Pause, Pencil, Play, Plus, Trash2, X } from 'lucide-react';
import {
  createRecurringActivity, deleteRecurringActivity, getRecurringActivities, updateRecurringActivity,
  type RecurringActivity, type RecurringActivityChange, type Rhythm,
} from '../../services/api/recurring-activities.api';
import type { Account } from '../../types';
import { useDialogClose } from '../../hooks/useDialogClose';
import { useFocusTrap } from '../../hooks/useFocusTrap';
import { ACCOUNT_NAME_CLASS } from '../../utils/account/accountMask';
import { dayOfMonth, describeRhythm, isMonthly, RHYTHMS, tomorrow } from '../../utils/activity/recurrence';
import { getErrorMessage } from '../../utils/errorHandler';
import { germanDay } from '../../utils/goals/goals';
import AiBubbles from '../common/AiBubbles';
import BxSelect from '../common/BxSelect';
import { confirmDialog } from '../common/confirmDialog';
import UnsavedChangesDialog from '../common/UnsavedChangesDialog';

interface Draft {
  id: number | null;
  title: string;
  description: string;
  accountId: number | '';
  rhythm: Rhythm;
  next: string;
}

interface Props {
  accounts: Account[];
  includePrivate: boolean;
  /** Preselected in a new template (the account the page is filtered to). */
  accountId?: number;
  onClose: () => void;
}

/** Window "Recurring activities": the templates with their next date, and the form to add or change one. */
export default function RecurringActivities({ accounts, includePrivate: privateOn, accountId, onClose }: Props) {
  // The page filtered to a private account shows that account, so this window shows it too, but no other private one
  const includePrivate = privateOn || !!accounts.find((a) => a.id === accountId)?.is_personal;
  const shown = (a?: Account) => privateOn || !a?.is_personal || a.id === accountId;
  const [items, setItems] = useState<RecurringActivity[] | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [before, setBefore] = useState<Draft | null>(null); // the draft as it was opened
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const box = useRef<HTMLDivElement>(null);
  useFocusTrap(box);

  const load = () => getRecurringActivities(includePrivate).then((all) => setItems(all.filter((i) => shown(accounts.find((a) => a.id === i.account_id)))));
  useEffect(() => {
    load().catch((e) => { setItems([]); setError(getErrorMessage(e)); });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [includePrivate]);

  const open = (d: Draft) => { setDraft(d); setBefore(d); setError(null); };
  const closeForm = () => { setDraft(null); setBefore(null); setError(null); };
  const dirty = JSON.stringify(draft) !== JSON.stringify(before);

  const run = async (work: () => Promise<unknown>): Promise<boolean> => {
    setBusy(true); setError(null);
    try {
      await work();
    } catch (e) {
      setError(getErrorMessage(e)); setBusy(false);
      return false;
    }
    // Done, even when the list cannot be read again: a second Save would add it twice
    await load().catch((e) => setError(getErrorMessage(e)));
    setBusy(false);
    return true;
  };

  // The 31st stays the 31st although the next date may be a 28th: the day only follows a date the user changed
  const keptDay = draft && before && draft.next === before.next && isMonthly(before.rhythm) ? items?.find((i) => i.id === draft.id)?.recurrence_day : null;

  const save = async () => {
    if (!draft || !before || busy) return;
    const title = draft.title.trim();
    if (!title) { setError('Give the activity a title.'); return; }
    if (!draft.accountId) { setError('Choose the account.'); return; }
    if (!draft.next || ((draft.id === null || draft.next !== before.next) && draft.next < tomorrow())) { setError('The next date must be after today.'); return; }
    const body: RecurringActivityChange = { title, description: draft.description.trim() || null };
    if (draft.id === null || draft.next !== before.next || draft.rhythm !== before.rhythm) {
      body.recurrence_pattern = draft.rhythm;
      body.next_generation_date = draft.next;
      body.recurrence_day = isMonthly(draft.rhythm) ? keptDay || dayOfMonth(draft.next) : null;
    }
    const { id, accountId: account } = draft;
    const saved = await run(
      () => (id === null
        ? createRecurringActivity({ ...body, title, account_id: account, recurrence_pattern: draft.rhythm, next_generation_date: draft.next })
        : updateRecurringActivity(id, body)),
    );
    if (saved) { setDraft(null); setBefore(null); }
  };

  const closing = useDialogClose({ dirty, onClose: draft ? closeForm : onClose, onSave: save });

  const remove = async (item: RecurringActivity) => {
    const sure = await confirmDialog({
      title: 'Delete recurring activity?',
      message: `“${item.title}” creates no more activities. The ones it already created stay.`,
      confirmLabel: 'Delete', cancelLabel: 'Cancel',
    });
    if (sure) await run(() => deleteRecurringActivity(item.id));
  };

  const accountName = (id: number) => accounts.find((a) => a.id === id)?.name ?? '';
  const status = (item: RecurringActivity) => (item.is_archived ? 'Archived' : item.is_active ? `Next: ${germanDay(item.next_generation_date)}` : 'Paused');
  const running = (item: RecurringActivity) => item.is_active && !item.is_archived;
  const set = (change: Partial<Draft>) => setDraft((d) => d && { ...d, ...change });

  return (
    <div role="presentation" className="modal-backdrop" onClick={closing.requestClose}>
      <div ref={box} className="modal-content rec-dlg" role="dialog" aria-modal="true" aria-label="Recurring activities" onClick={(e) => e.stopPropagation()}>
        <div className="gl-dlg-head">
          <h3>{!draft ? 'Recurring activities' : draft.id === null ? 'New recurring activity' : 'Edit recurring activity'}</h3>
          <button type="button" className="gl-x" onClick={closing.requestClose} aria-label="Close"><X /></button>
        </div>

        {draft ? (
          <form className="gl-dlg-body" onSubmit={(e) => { e.preventDefault(); void save(); }}>
            <label className="gl-field">
              <span>Title</span>
              <input autoFocus value={draft.title} maxLength={500} onChange={(e) => set({ title: e.target.value })} placeholder="e.g. Weekly status call" data-suggest />
            </label>
            <div className="gl-field">
              <span>Account</span>
              {draft.id === null
                ? (
                  <BxSelect aria-label="Account" value={draft.accountId} onChange={(e) => set({ accountId: e.target.value ? Number(e.target.value) : '' })}>
                    <option value="">Choose an account</option>
                    {accounts.filter(shown).sort((a, b) => a.name.localeCompare(b.name)).map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
                  </BxSelect>
                )
                : <b className={ACCOUNT_NAME_CLASS}>{accountName(Number(draft.accountId))}</b>}
            </div>
            <div className="gl-row">
              <div className="gl-field">
                <span>Repeat</span>
                <BxSelect aria-label="Repeat" value={draft.rhythm} onChange={(e) => set({ rhythm: e.target.value as Rhythm })}>
                  {RHYTHMS.map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}
                </BxSelect>
              </div>
              <label className="gl-field">
                <span>{draft.id === null ? 'First on' : 'Next on'}</span>
                <input type="date" value={draft.next} onChange={(e) => set({ next: e.target.value })} />
              </label>
            </div>
            {draft.next && (
              <p className="gl-hint">
                {describeRhythm(draft.rhythm, draft.next, keptDay)}.
                {' '}On each date Bublex adds a normal activity that is due that day.
              </p>
            )}
            <label className="gl-field">
              <span>Description (optional)</span>
              <textarea rows={3} value={draft.description} onChange={(e) => set({ description: e.target.value })} />
            </label>
            {error && <p className="gl-err" role="alert">{error}</p>}
            <div className="gl-dlg-foot">
              <button type="button" className="btn btn-secondary" onClick={closing.requestClose}>Cancel</button>
              <button type="submit" className="btn btn-primary" disabled={busy}>{busy ? <AiBubbles variant="dots" label="Saving" /> : 'Save'}</button>
            </div>
          </form>
        ) : (
          <div className="gl-dlg-body">
            {items === null && <AiBubbles variant="field" label="Loading recurring activities" />}
            {items?.length === 0 && !error && <p className="gl-hint">Nothing repeats yet. Add a weekly call or a monthly report, and Bublex creates the activity on each date.</p>}
            {!!items?.length && (
              <ul className="rec-list">
                {items.map((item) => (
                  <li key={item.id} className={running(item) ? '' : 'is-off'}>
                    <div className="rec-tx">
                      <b>{item.title}</b>
                      <small><span className={ACCOUNT_NAME_CLASS}>{accountName(item.account_id)}</span> · {describeRhythm(item.recurrence_pattern, item.next_generation_date, item.recurrence_day)}</small>
                    </div>
                    <span className="rec-next">{status(item)}</span>
                    <button
                      type="button" className="gl-x" disabled={busy}
                      title={running(item) ? 'Pause: no new activities until you resume it' : 'Resume'} aria-label={`${running(item) ? 'Pause' : 'Resume'} ${item.title}`}
                      onClick={() => void run(() => updateRecurringActivity(item.id, running(item) ? { is_active: false } : { is_active: true, is_archived: false }))}
                    >{running(item) ? <Pause /> : <Play />}</button>
                    <button
                      type="button" className="gl-x" title="Edit" aria-label={`Edit ${item.title}`}
                      onClick={() => open({ id: item.id, title: item.title, description: item.description ?? '', accountId: item.account_id, rhythm: item.recurrence_pattern, next: item.next_generation_date })}
                    ><Pencil /></button>
                    <button type="button" className="gl-x" disabled={busy} title="Delete" aria-label={`Delete ${item.title}`} onClick={() => void remove(item)}><Trash2 /></button>
                  </li>
                ))}
              </ul>
            )}
            {error && <p className="gl-err" role="alert">{error}</p>}
            <div className="gl-dlg-foot">
              <button
                type="button" autoFocus className="btn btn-primary rec-add"
                onClick={() => open({ id: null, title: '', description: '', accountId: accountId ?? '', rhythm: 'weekly', next: tomorrow() })}
              ><Plus /> New recurring activity</button>
            </div>
          </div>
        )}
      </div>
      {closing.confirming && <div role="presentation" onClick={(e) => e.stopPropagation()}><UnsavedChangesDialog onKeepEditing={closing.keepEditing} onDiscard={closing.discard} onSaveAndClose={closing.saveAndClose} /></div>}
    </div>
  );
}
