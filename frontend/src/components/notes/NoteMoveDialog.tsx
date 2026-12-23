import { useMemo, useRef, useState } from 'react';
import { ArrowRightLeft, Search, X } from 'lucide-react';
import type { Account, Note } from '../../types';
import { updateNote } from '../../services/api';
import { showToast } from '../common/Toast';
import { PersonalLock } from '../common/IncludePrivateChip';
import { moveConfirmation } from '../../utils/account/personalAccounts';
import { ACCOUNT_NAME_CLASS } from '../../utils/account/accountMask';
import { useEscapeClose } from '../../hooks/useDialogClose';
import { useFocusTrap } from '../../hooks/useFocusTrap';

interface Props {
  note: Note;
  /** The account the note is in now. */
  from: Account;
  accounts: Account[];
  onClose: () => void;
  onMoved: (note: Note, target: Account) => void;
}

/**
 * "Move to account...": pick the target account. Moving between a personal and a business account
 * asks first: the note becomes private, or becomes visible to AI and reports.
 */
export default function NoteMoveDialog({ note, from, accounts, onClose, onMoved }: Props) {
  const [query, setQuery] = useState('');
  const [target, setTarget] = useState<Account | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  useEscapeClose(onClose);
  useFocusTrap(boxRef);
  const list = useMemo(() => {
    const q = query.trim().toLowerCase();
    return accounts.filter((a) => a.id !== from.id && (!q || a.name.toLowerCase().includes(q))).sort((a, b) => a.name.localeCompare(b.name));
  }, [accounts, from.id, query]);
  const confirm = target ? moveConfirmation(!!from.is_personal, !!target.is_personal) : null;

  const move = async () => {
    if (!target) return;
    setBusy(true);
    setError(null);
    try {
      const updated = await updateNote(note.id, { account_id: target.id });
      showToast('Note moved', 'success');
      onMoved(updated, target);
    } catch (e: any) {
      setError(e?.response?.data?.detail || 'The note could not be moved.');
      setBusy(false);
    }
  };

  return (
    <div role="presentation" className="modal-backdrop" onClick={onClose}>
      <div ref={boxRef} className="modal-content alc" role="dialog" aria-modal="true" aria-label="Move note" onClick={(e) => e.stopPropagation()}>
        <div className="alc-head">
          <div>
            <h3><ArrowRightLeft className="w-5 h-5 inline mr-2" />Move note to another account</h3>
            <p>{note.title}</p>
          </div>
          <button type="button" className="alc-x" onClick={onClose} aria-label="Close"><X className="w-5 h-5" /></button>
        </div>
        {!confirm ? (
          <>
            <label className="relative block">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-apple-gray-400" />
              <input autoFocus className="w-full pl-9 pr-3 h-10 rounded-lg border border-apple-gray-300 bg-surface text-sm" placeholder="Search accounts" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Search accounts" />
            </label>
            <div className="max-h-72 overflow-y-auto flex flex-col gap-1" role="radiogroup" aria-label="Target account">
              {list.map((a) => (
                <button key={a.id} type="button" role="radio" aria-checked={target?.id === a.id}
                  className={`text-left px-3 py-2 rounded-lg text-sm border ${target?.id === a.id ? 'border-primary bg-primary-light' : 'border-transparent hover:bg-apple-gray-50'}`}
                  onClick={() => setTarget(a)}>
                  <span className={ACCOUNT_NAME_CLASS}>{a.name}</span>{a.is_personal && <PersonalLock />}
                </button>
              ))}
              {list.length === 0 && <p className="text-sm text-apple-gray-500 px-1">No other account matches.</p>}
            </div>
            <p className="text-xs text-apple-gray-500">Activities linked to the note stay on their account and keep the link.</p>
          </>
        ) : (
          <div className="alc-msg alc-msg-ok" role="alertdialog" aria-label={confirm.title}>
            <div><b>{confirm.title}</b><p className="mt-1">{confirm.message}</p></div>
          </div>
        )}
        {error && <div className="alc-msg alc-msg-err" role="alert">{error}</div>}
        <div className="alc-actions justify-end">
          {confirm && <button type="button" className="alc-btn" onClick={() => setTarget(null)} disabled={busy}>Back</button>}
          <button type="button" className="alc-btn" onClick={onClose} disabled={busy}>Cancel</button>
          <button type="button" className="alc-btn alc-btn-pri" disabled={!target || busy} onClick={move}>
            {confirm ? confirm.confirm : 'Move'}
          </button>
        </div>
      </div>
    </div>
  );
}
