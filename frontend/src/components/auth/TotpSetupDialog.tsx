import { useRef, useState, type FormEvent } from 'react';
import { Check, Copy, X } from 'lucide-react';
import AiBubbles from '../common/AiBubbles';
import { useFocusTrap } from '../../hooks/useFocusTrap';
import { useEscapeClose } from '../../hooks/useDialogClose';
import { confirmTotp } from '../../services/api/auth.api';
import { copyText } from '../../utils/clipboard';
import { cleanTotpCode, errorDetail, groupSecret, retryAfterSeconds } from '../../utils/auth/auth';
import { useRetryWait } from './useRetryWait';
import type { AuthStatus, TotpSetup } from '../../types';

interface TotpSetupDialogProps {
  setup: TotpSetup;
  /** Called with the new status once a right code switched the second factor on. */
  onDone: (status: AuthStatus) => void;
  onCancel: () => void;
}

/**
 * Step 2 of switching the second factor on: scan the QR code (or type the key) in an authenticator app,
 * then enter one code from it. Nothing changes for the login until that code is confirmed; Cancel leaves
 * the login as it was. The key lives only in this dialog's state.
 */
export default function TotpSetupDialog({ setup, onDone, onCancel }: TotpSetupDialogProps) {
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [waitLeft, wait] = useRetryWait();
  const boxRef = useRef<HTMLDivElement>(null);
  const cancel = () => { if (!busy) onCancel(); };
  useEscapeClose(cancel);
  useFocusTrap(boxRef);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy || code.length !== 6 || waitLeft > 0) return;
    setBusy(true);
    setError(null);
    try {
      onDone(await confirmTotp(code));
    } catch (err) {
      setError(errorDetail(err, 'The code could not be checked. Please try again.'));
      wait(retryAfterSeconds(err));
      setCode('');
      setBusy(false);
    }
  };

  const copyKey = async () => setCopied(await copyText(setup.secret));

  return (
    <div role="presentation" className="modal-backdrop" onClick={cancel}>
      <div ref={boxRef} className="modal-content max-w-md" role="dialog" aria-modal="true" aria-label="Set up the code from an authenticator app" onClick={(e) => e.stopPropagation()} data-testid="totp-setup">
        <div className="flex items-start justify-between gap-4 mb-3">
          <h3 className="text-xl font-semibold text-apple-gray-900">Set up the authenticator app</h3>
          <button type="button" onClick={cancel} className="p-2 hover:bg-apple-gray-100 rounded-lg transition-colors" aria-label="Close">
            <X className="w-5 h-5 text-apple-gray-600" />
          </button>
        </div>
        <ol className="bx-totp-steps">
          <li>Open an authenticator app on your phone (for example the one of your password manager) and add an account.</li>
          <li>Scan this QR code. Or type the key below by hand.</li>
          <li>Enter the 6-digit code the app shows.</li>
        </ol>
        <div className="bx-totp-qr">
          <img src={setup.qr_svg} alt="QR code for the authenticator app" width={200} height={200} />
        </div>
        <div className="bx-totp-key">
          <code data-testid="totp-secret">{groupSecret(setup.secret)}</code>
          <button type="button" className="bz-pill" onClick={() => void copyKey()}>
            {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />} {copied ? 'Copied' : 'Copy key'}
          </button>
        </div>
        <form onSubmit={submit} className="bx-auth-form">
          <div className="bx-auth-field">
            <label htmlFor="bx-totp-code">Code from the app</label>
            <input
              id="bx-totp-code"
              className="bx-auth-input bx-auth-mono"
              type="text"
              inputMode="numeric"
              pattern="[0-9 ]*"
              value={code}
              onChange={(e) => setCode(cleanTotpCode(e.target.value))}
              autoComplete="one-time-code"
              autoFocus
              data-autofocus=""
              disabled={busy}
              data-testid="totp-code"
            />
          </div>
          {error && <p className="bx-auth-error" role="alert">{error}</p>}
          <p className="bz-sub">Keep your recovery codes: if the phone is lost, a recovery code sets a new password and switches the code off.</p>
          <div className="flex justify-end gap-3 mt-2">
            <button type="button" className="btn btn-secondary disabled:opacity-50" onClick={cancel} disabled={busy}>Cancel</button>
            <button type="submit" className="btn btn-primary disabled:opacity-50 disabled:cursor-not-allowed" disabled={busy || code.length !== 6 || waitLeft > 0}>
              {busy ? <AiBubbles label="Checking" /> : waitLeft > 0 ? `Wait ${waitLeft} s` : 'Switch on'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
