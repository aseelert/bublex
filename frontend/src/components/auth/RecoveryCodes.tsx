import { useId, useRef, useState } from 'react';
import { Check, Copy, Download } from 'lucide-react';
import { copyText } from '../../utils/clipboard';
import { saveBlob } from '../account-export/download';
import { RECOVERY_CODES_FILE_NAME, recoveryCodesText } from '../../utils/auth/auth';
import { useFocusTrap } from '../../hooks/useFocusTrap';

interface RecoveryCodesProps {
  codes: string[];
  /** Text of the button that leaves this view ("Continue" after the first setup, "Done" in Settings). */
  doneLabel?: string;
  onDone: () => void;
}

/**
 * The recovery codes, shown once: after the first setup, after the first password in Settings and after
 * "New recovery codes". Copy and Download build the text in the browser; the button to go on stays
 * disabled until "I saved these codes" is ticked.
 */
export function RecoveryCodes({ codes, doneLabel = 'Done', onDone }: RecoveryCodesProps) {
  const checkId = useId();
  const [saved, setSaved] = useState(false);
  const [copied, setCopied] = useState<'yes' | 'failed' | null>(null);

  const copy = async () => {
    const ok = await copyText(codes.join('\n'));
    setCopied(ok ? 'yes' : 'failed');
    if (ok) window.setTimeout(() => setCopied(null), 2000);
  };
  const download = () => {
    saveBlob(new Blob([recoveryCodesText(codes)], { type: 'text/plain;charset=utf-8' }), RECOVERY_CODES_FILE_NAME);
  };

  return (
    <div className="bx-codes" data-testid="recovery-codes">
      <ol className="bx-codes-grid" aria-label="Recovery codes">
        {codes.map((code) => (
          <li key={code}><code>{code}</code></li>
        ))}
      </ol>
      <p className="bx-codes-note">
        Each code works once. Keep them somewhere safe: they are the only way back in if you forget the password and cannot reach the computer. They are shown only now.
      </p>
      <div className="bx-codes-actions">
        <button type="button" className="bx-codes-btn" onClick={copy}>
          {copied === 'yes' ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
          {copied === 'yes' ? 'Copied' : 'Copy'}
        </button>
        <button type="button" className="bx-codes-btn" onClick={download}>
          <Download className="w-4 h-4" />
          Download
        </button>
        {copied === 'failed' && <span className="bx-codes-fail" role="status">Copy failed, select the codes and copy them by hand.</span>}
      </div>
      <label className="bx-codes-check" htmlFor={checkId}>
        <input id={checkId} type="checkbox" checked={saved} onChange={(e) => setSaved(e.target.checked)} />
        <span>I saved these codes</span>
      </label>
      <button type="button" className="bx-auth-btn" disabled={!saved} onClick={onDone} data-testid="recovery-codes-done">
        {doneLabel}
      </button>
    </div>
  );
}

/**
 * The same view as a dialog (Settings, Security). It has no close button and does not close on Esc or
 * a click outside: the codes cannot be shown again, so the only way out is "I saved these codes".
 */
export function RecoveryCodesDialog({ codes, title = 'Your recovery codes', onDone }: { codes: string[]; title?: string; onDone: () => void }) {
  const boxRef = useRef<HTMLDivElement>(null);
  useFocusTrap(boxRef);
  return (
    <div role="presentation" className="modal-backdrop">
      <div ref={boxRef} className="modal-content max-w-lg" role="dialog" aria-modal="true" aria-label={title}>
        <h3 className="text-xl font-semibold text-apple-gray-900 mb-4">{title}</h3>
        <RecoveryCodes codes={codes} onDone={onDone} />
      </div>
    </div>
  );
}
