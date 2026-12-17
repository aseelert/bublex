import { useRef, useState, type FormEvent, type ReactNode } from 'react';
import { X } from 'lucide-react';
import AiBubbles from '../common/AiBubbles';
import PasswordField from './PasswordField';
import { useFocusTrap } from '../../hooks/useFocusTrap';
import { useEscapeClose } from '../../hooks/useDialogClose';
import { errorDetail, retryAfterSeconds } from '../../utils/auth/auth';
import { useRetryWait } from './useRetryWait';

interface PasswordConfirmDialogProps {
  title: string;
  /** What happens when you confirm, in plain words (and what stops working, if anything). */
  message: ReactNode;
  confirmLabel: string;
  /** Extra fields above the password (the name of a new script token). */
  children?: ReactNode;
  /** False while the extra fields are not filled in. */
  ready?: boolean;
  /** Does the work with the typed password. Throw (the API error) to keep the dialog open and show the reason. */
  onConfirm: (password: string) => Promise<void>;
  onCancel: () => void;
}

/**
 * "Enter your password to confirm": one dialog for every step in Settings, Security that gives more
 * access than the window already has (the switch, recovery codes, script tokens, the feed token).
 */
export default function PasswordConfirmDialog({ title, message, confirmLabel, children, ready = true, onConfirm, onCancel }: PasswordConfirmDialogProps) {
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [waitLeft, wait] = useRetryWait();
  const boxRef = useRef<HTMLDivElement>(null);
  const cancel = () => { if (!busy) onCancel(); };
  useEscapeClose(cancel);
  useFocusTrap(boxRef);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy || !password || !ready || waitLeft > 0) return;
    setBusy(true);
    setError(null);
    try {
      await onConfirm(password);
    } catch (err) {
      setError(errorDetail(err, 'That did not work. Please try again.'));
      wait(retryAfterSeconds(err));
      setBusy(false);
    }
  };

  return (
    <div role="presentation" className="modal-backdrop" onClick={cancel}>
      <div ref={boxRef} className="modal-content max-w-md" role="dialog" aria-modal="true" aria-label={title} onClick={(e) => e.stopPropagation()}>
        <div className="flex items-start justify-between gap-4 mb-3">
          <h3 className="text-xl font-semibold text-apple-gray-900">{title}</h3>
          <button type="button" onClick={cancel} className="p-2 hover:bg-apple-gray-100 rounded-lg transition-colors" aria-label="Close">
            <X className="w-5 h-5 text-apple-gray-600" />
          </button>
        </div>
        <div className="text-sm text-apple-gray-700 mb-4">{message}</div>
        <form onSubmit={submit} className="bx-auth-form">
          {children}
          <PasswordField label="Password" value={password} onChange={setPassword} autoComplete="current-password" autoFocus={!children} disabled={busy} testId="confirm-password" />
          {error && <p className="bx-auth-error" role="alert">{error}</p>}
          <div className="flex justify-end gap-3 mt-2">
            <button type="button" className="btn btn-secondary disabled:opacity-50" onClick={cancel} disabled={busy}>Cancel</button>
            <button type="submit" className="btn btn-primary disabled:opacity-50 disabled:cursor-not-allowed" disabled={busy || !password || !ready || waitLeft > 0}>
              {busy ? <AiBubbles label="Working" /> : waitLeft > 0 ? `Wait ${waitLeft} s` : confirmLabel}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
