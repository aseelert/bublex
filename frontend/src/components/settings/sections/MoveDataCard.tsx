import { useEffect, useRef, useState } from 'react';
import { FolderOpen } from 'lucide-react';
import AiBubbles from '../../common/AiBubbles';
import { DirectoryPicker } from '../../common/DirectoryPicker';
import { confirmDialog } from '../../common/confirmDialog';
import { checkMove, getMove, startMove } from '../../../services/api';
import { databasePause } from '../../../services/api/client';
import type { MovePlan, MoveState, MoveWhat } from '../../../services/api/setup.api';
import { useFocusTrap } from '../../../hooks/useFocusTrap';
import { getErrorMessage } from '../../../utils/errorHandler';
import { MOVE_CHOICES, confirmText, doneText, planText, stepText } from '../../../utils/onboarding/moveData';
import { useUnsavedInput } from '../../../hooks/useUnsavedInput';

const CHECK_DELAY_MS = 300;
const POLL_MS = 700;

/** Settings, Admin, Data storage: move everything, only the data or only the backups to another folder. */
export function MoveDataCard() {
  const [what, setWhat] = useState<MoveWhat>('everything');
  const [folder, setFolder] = useState('');
  const [plan, setPlan] = useState<MovePlan | null>(null);
  const [picking, setPicking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [move, setMove] = useState<MoveState | null>(null);
  useUnsavedInput(!!folder.trim() && move?.state !== 'done', true);

  useEffect(() => { getMove().then((m) => { if (m.state === 'running') setMove(m); }).catch(() => undefined); }, []);

  useEffect(() => {
    let alive = true;
    setPlan(null);
    if (!folder.trim()) return undefined;
    const timer = setTimeout(() => {
      checkMove(what, folder).then((p) => alive && setPlan(p)).catch((e) => alive && setError(getErrorMessage(e)));
    }, CHECK_DELAY_MS);
    return () => { alive = false; clearTimeout(timer); };
  }, [what, folder]);

  const running = move?.state === 'running';
  useEffect(() => {
    if (!running) return undefined;
    const timer = window.setInterval(() => { getMove().then(setMove).catch(() => undefined); }, POLL_MS);
    return () => window.clearInterval(timer);
  }, [running]);

  const start = async () => {
    if (!plan?.folder) return;
    if (!(await confirmDialog({ title: 'Move to the new folder?', message: confirmText(plan), confirmLabel: 'Move' }))) return;
    setError(null);
    try {
      setMove(await startMove(what, plan.folder, !!plan.existing));
    } catch (e) {
      setError(getErrorMessage(e));
    }
  };

  const failed = move?.state === 'failed' ? move.error : null;
  return (
    <div className="bz-card" id="admin-move" data-testid="move-data">
      <div className="bz-card-h"><h3 id="sc-move-data">Move to another folder</h3></div>
      <p className="text-xs text-apple-gray-500 mb-2">To another folder or drive on this computer. The copy is checked before Bublex uses it, and the old files stay until you delete them.</p>

      <div className="stg-row" role="radiogroup" aria-label="What to move">
        {MOVE_CHOICES.map((c) => (
          <label key={c.what} className="stg-radio">
            <input type="radio" name="move-what" checked={what === c.what} onChange={() => { setError(null); setWhat(c.what); }} /> {c.label}
          </label>
        ))}
      </div>
      <p className="stg-sub">{MOVE_CHOICES.find((c) => c.what === what)!.hint}</p>

      <div className="stg-row">
        <input className="stg-input" type="text" value={folder} onChange={(e) => { setError(null); setFolder(e.target.value); }} aria-label="New folder" placeholder="New folder" spellCheck={false} data-testid="move-folder" />
        <button type="button" className="stg-btn" onClick={() => setPicking(true)}><FolderOpen className="w-3.5 h-3.5" /> Browse</button>
        <button type="button" className="stg-btn stg-btn-pri" disabled={!plan || !!plan.error} onClick={() => void start()} data-testid="move-start">Move…</button>
      </div>

      {plan && !plan.error && (
        <>
          <p className="stg-sub break-words" data-testid="move-plan">{planText(plan)}</p>
          {plan.stays.map((s) => <p key={s.name} className="stg-sub break-words">{s.name} stay in {s.folder}</p>)}
          {plan.warning && <p className="stg-hints">{plan.warning}</p>}
        </>
      )}
      {(plan?.error || error || failed) && <p role="alert" className="stg-err-text break-words">{plan?.error || error || failed}</p>}
      <p className="stg-sub mt-2">The program folder itself moves with one command in a terminal: <code>./scripts/bublex.sh move &lt;new folder&gt;</code> (not needed with Homebrew or Docker).</p>

      {(running || move?.state === 'done') && <MoveWindow move={move!} />}
      {picking && (
        <DirectoryPicker title="Choose the new folder" showFiles={false} currentPath={plan?.browse_from ?? ''} onSelect={(p) => { setError(null); setFolder(p); }} onClose={() => setPicking(false)} />
      )}
    </div>
  );
}

/** Covers the app while it moves, so nothing is typed that could not be saved. */
function MoveWindow({ move }: { move: MoveState }) {
  const box = useRef<HTMLDivElement>(null);
  useFocusTrap(box);
  useEffect(() => { databasePause.expected = true; return () => { databasePause.expected = false; }; }, []);
  const done = move.state === 'done';
  return (
    <div className="modal-backdrop" style={{ zIndex: 400 }} role="dialog" aria-modal="true" aria-labelledby="move-title" data-testid="move-window">
      <div ref={box} tabIndex={-1} className="modal-content max-w-lg">
        <h2 id="move-title" className="text-xl font-semibold text-apple-gray-900 mb-2">{done ? 'Moved' : 'Moving your files'}</h2>
        {done ? (
          <>
            <p className="text-sm text-apple-gray-600 break-words">{doneText(move)}</p>
            <div className="flex justify-end mt-4">
              <button type="button" autoFocus onClick={() => window.location.reload()} className="px-4 py-2 text-sm font-medium bg-primary text-white rounded-md hover:bg-primary-hover">Continue</button>
            </div>
          </>
        ) : (
          <div aria-live="polite"><AiBubbles variant="field" label={stepText(move)} /></div>
        )}
      </div>
    </div>
  );
}
