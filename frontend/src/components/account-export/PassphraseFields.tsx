import { useState } from 'react';
import { Eye, EyeOff } from 'lucide-react';
import { checkPassphrase } from '../../utils/accountExport';

const field =
  'w-full px-3 py-2 text-sm rounded-lg border border-apple-gray-300 bg-surface focus:outline-none focus:ring-2 focus:ring-primary focus:border-transparent';

/** Passphrase plus confirmation, with an eye to check what was typed. Nothing is stored here. */
export function PassphraseFields({
  passphrase,
  confirm,
  onPassphrase,
  onConfirm,
}: {
  passphrase: string;
  confirm: string;
  onPassphrase: (value: string) => void;
  onConfirm: (value: string) => void;
}) {
  const [shown, setShown] = useState(false);
  const check = checkPassphrase(passphrase, confirm);
  const showHint = !check.ok && (passphrase.length > 0 || confirm.length > 0);

  return (
    <div className="space-y-2">
      <div className="grid gap-2 sm:grid-cols-2">
        <label className="block">
          <span className="block text-xs font-medium text-apple-gray-600 mb-1">Passphrase (at least 8 characters)</span>
          <input
            type={shown ? 'text' : 'password'}
            value={passphrase}
            onChange={(e) => onPassphrase(e.target.value)}
            autoComplete="new-password"
            className={field}
          />
        </label>
        <label className="block">
          <span className="block text-xs font-medium text-apple-gray-600 mb-1">Repeat the passphrase</span>
          <input
            type={shown ? 'text' : 'password'}
            value={confirm}
            onChange={(e) => onConfirm(e.target.value)}
            autoComplete="new-password"
            className={field}
          />
        </label>
      </div>
      <div className="flex items-center gap-3">
        <button
          type="button"
          onClick={() => setShown((v) => !v)}
          className="inline-flex items-center gap-1 text-xs text-apple-gray-500 hover:text-apple-gray-800"
        >
          {shown ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
          {shown ? 'Hide' : 'Show'} what I typed
        </button>
        {showHint && <span className="text-xs text-warning-dark">{check.message}</span>}
        {check.ok && <span className="text-xs text-success-dark">Passphrase accepted.</span>}
      </div>
    </div>
  );
}

export default PassphraseFields;
