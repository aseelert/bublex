/**
 * Promises tracker: ONE review card with every commitment found in a note. Each row has a checkbox (preselected),
 * an editable text, the side ("We owe" / "They owe"), the owner and the due date. Nothing is created until
 * "Create n activities" is clicked.
 */
import AiBubbles from '../common/AiBubbles';
import AiStopButton from '../common/AiStopButton';
import { useCancelableRequest } from '../../hooks/useCancelableRequest';
import { isAiStopped } from '../../utils/ai/aiStop';
import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { Handshake, Sparkles, X } from 'lucide-react';
import { findNotePromises, type NotePromises } from '../../services/api/ai-operations.api';
import { createActionItem } from '../../services/api/action-items.api';
import { useEscapeClose } from '../../hooks/useDialogClose';
import { formatDe, rowToActivity, toRows, type PromiseRow } from '../../utils/promises/promises';

interface Props {
  noteId: number;
  accountId: number;
  /** Result already fetched (the "N promises found" prompt); otherwise the card loads it itself. */
  initial?: NotePromises | null;
  /** Skip the model on the first load (instant, checkboxes and next steps only). */
  quickFirst?: boolean;
  onClose: () => void;
  /** Called after activities were created, so the lists can reload. */
  onCreated?: (count: number) => void;
}

export default function PromisesCard({ noteId, accountId, initial = null, quickFirst = false, onClose, onCreated }: Props) {
  const [data, setData] = useState<NotePromises | null>(initial);
  const [rows, setRows] = useState<PromiseRow[]>(() => (initial ? toRows(initial.promises) : []));
  const [loading, setLoading] = useState(!initial);
  const [asking, setAsking] = useState(false);
  const request = useCancelableRequest(); // the Stop button while the AI reads the note
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  useEscapeClose(onClose);

  const load = async (useModel: boolean) => {
    useModel ? setAsking(true) : setLoading(true);
    setError('');
    const signal = useModel ? request.start() : undefined;
    try {
      const res = await findNotePromises(noteId, useModel, signal);
      setData(res);
      setRows(toRows(res.promises));
    } catch (e: unknown) {
      if (isAiStopped(e)) return; // stopped: the list found so far stays as it is
      const detail = (e as { response?: { data?: { detail?: string } } })?.response?.data?.detail;
      setError(detail || 'Could not look for promises in this note.');
    } finally {
      if (!signal?.aborted) { setLoading(false); setAsking(false); }
    }
  };
  // Stop the AI: what was found without it stays; when the AI was asked first, the quick look takes over.
  const stopAsking = () => {
    const first = loading;
    request.stop();
    setAsking(false);
    setLoading(false);
    if (first && !data) void load(false);
  };

  useEffect(() => {
    if (!initial) void load(!quickFirst);
  }, [noteId]); // eslint-disable-line react-hooks/exhaustive-deps

  const patch = (key: number, change: Partial<PromiseRow>) => setRows((rs) => rs.map((r) => (r.key === key ? { ...r, ...change } : r)));
  const chosen = useMemo(() => rows.filter((r) => r.selected && r.text.trim()), [rows]);

  const pickOwner = (row: PromiseRow, value: string) => {
    if (value.startsWith('p:')) patch(row.key, { personId: Number(value.slice(2)), customerId: null, side: 'ours' });
    else if (value.startsWith('c:')) patch(row.key, { customerId: Number(value.slice(2)), personId: null, side: 'customer' });
    else patch(row.key, { personId: null, customerId: null });
  };

  const create = async () => {
    setSaving(true);
    setError('');
    let made = 0;
    try {
      for (const row of chosen) {
        await createActionItem(rowToActivity(row, accountId, noteId));
        made += 1;
        setRows((rs) => rs.filter((r) => r.key !== row.key));
      }
      onCreated?.(made);
      onClose();
    } catch {
      if (made > 0) onCreated?.(made);
      setError(`Created ${made} of ${chosen.length}. The rest could not be saved, please try again.`);
    } finally {
      setSaving(false);
    }
  };

  const ownerValue = (r: PromiseRow) => (r.personId ? `p:${r.personId}` : r.customerId ? `c:${r.customerId}` : '');

  return createPortal(
    <div role="presentation" className="modal-backdrop" onClick={onClose}>
      <div className="pr-card" role="dialog" aria-label="Promises found in this note" onClick={(e) => e.stopPropagation()}>
        <div className="pr-head">
          <Handshake className="w-4 h-4" aria-hidden="true" />
          <h3>Promises in this note</h3>
          <button className="pr-btn" style={{ marginLeft: 'auto', width: 34, padding: 0, justifyContent: 'center' }} onClick={onClose} aria-label="Close"><X className="w-4 h-4" /></button>
        </div>
        <p className="pr-sub">
          Review what was promised and by whom. Nothing is created until you click the button below.
          {data && data.already_tracked > 0 && ` ${data.already_tracked} already ${data.already_tracked === 1 ? 'exists' : 'exist'} as an activity of this note.`}
        </p>

        {loading ? (
          <div className="pr-empty"><div className="ai-wait-stack"><AiBubbles variant="field" label="Reading the note…" />{!quickFirst && !initial && <AiStopButton onStop={stopAsking} title="Stop the AI. Checkboxes and next steps are still read." />}</div></div>
        ) : rows.length === 0 ? (
          <div className="pr-empty">{error ? '' : 'No open promises found in this note.'}</div>
        ) : (
          <div className="pr-list">
            {rows.map((r) => (
              <div key={r.key} className={`pr-row${r.selected ? '' : ' is-off'}`}>
                <input type="checkbox" checked={r.selected} onChange={(e) => patch(r.key, { selected: e.target.checked })} aria-label="Create this activity" />
                <div>
                  <input className="pr-text" value={r.text} onChange={(e) => patch(r.key, { text: e.target.value })} aria-label="Promise" />
                  <div className="pr-meta">
                    <button
                      type="button"
                      className={`pr-side ${r.side === 'ours' ? 'is-ours' : 'is-theirs'}`}
                      onClick={() => patch(r.key, r.side === 'ours' ? { side: 'customer', personId: null } : { side: 'ours', customerId: null })}
                      title="Click to switch who owes it"
                    >
                      {r.side === 'ours' ? 'We owe' : 'They owe'}
                    </button>
                    <select className="pr-select" value={ownerValue(r)} onChange={(e) => pickOwner(r, e.target.value)} aria-label="Owner">
                      <option value="">{r.side === 'ours' ? 'Nobody assigned' : 'No contact assigned'}</option>
                      {(data?.people ?? []).length > 0 && (
                        <optgroup label="Our team">
                          {data!.people.map((p) => <option key={p.id} value={`p:${p.id}`}>{p.name}</option>)}
                        </optgroup>
                      )}
                      {(data?.customers ?? []).length > 0 && (
                        <optgroup label="Customer contacts">
                          {data!.customers.map((c) => <option key={c.id} value={`c:${c.id}`}>{c.name}</option>)}
                        </optgroup>
                      )}
                    </select>
                    <input type="date" className="pr-date" value={r.dueDate} onChange={(e) => patch(r.key, { dueDate: e.target.value })} aria-label="Due date" />
                    {r.dueDate && <span className="pr-src">{formatDe(r.dueDate)}</span>}
                  </div>
                  {r.quote && <div className="pr-quote" title={r.quote}>“{r.quote}”</div>}
                </div>
              </div>
            ))}
          </div>
        )}

        {error && <p className="pr-error">{error}</p>}
        <div className="pr-foot">
          <span className="pr-grow">
            {data && !data.ai_used && !loading && !data.ai_error ? 'From checkboxes and next steps only.' : data?.ai_error ?? ''}
          </span>
          {data && !data.ai_used && (
            <button data-ai-control className="pr-btn" onClick={() => load(true)} disabled={asking || saving}>
              {asking ? <AiBubbles label="Asking the AI" /> : <Sparkles className="w-3.5 h-3.5" />}{asking ? 'Asking the AI…' : 'Also ask the AI'}
            </button>
          )}
          {asking && <AiStopButton compact onStop={stopAsking} label="Stop asking the AI" />}
          <button className="pr-btn" onClick={onClose} disabled={saving}>Cancel</button>
          <button className="pr-btn primary" disabled={chosen.length === 0 || saving || loading} onClick={create}>
            {saving && <AiBubbles label="Creating" />}{saving ? 'Creating…' : `Create ${chosen.length} ${chosen.length === 1 ? 'activity' : 'activities'}`}
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}
