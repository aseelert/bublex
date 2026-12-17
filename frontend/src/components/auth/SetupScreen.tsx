import { useState, type FormEvent } from 'react';
import { Check, ChevronDown, ChevronRight, Copy } from 'lucide-react';
import AiBubbles from '../common/AiBubbles';
import AuthShell from './AuthShell';
import PasswordField from './PasswordField';
import { RecoveryCodes } from './RecoveryCodes';
import { useRetryWait } from './useRetryWait';
import { setupFirstPassword } from '../../services/api/auth.api';
import { errorDetail, passwordProblem, retryAfterSeconds } from '../../utils/auth/auth';
import { copyText } from '../../utils/clipboard';
import type { AuthStatus } from '../../types';

interface SetupScreenProps {
  status: AuthStatus;
  /** Called after the password is set AND the recovery codes were confirmed as saved. */
  onFinished: () => void;
}

/**
 * First setup: this Bublex needs a login but has no password yet. The setup code proves that you can
 * read the Bublex log (or its data folder); then the recovery codes are shown once.
 */
export default function SetupScreen({ status, onFinished }: SetupScreenProps) {
  const [setupCode, setSetupCode] = useState('');
  const [password, setPassword] = useState('');
  const [repeat, setRepeat] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [codes, setCodes] = useState<string[] | null>(null);
  const [waitLeft, wait] = useRetryWait(status.retry_after);
  const [whereOpen, setWhereOpen] = useState(false);
  const [copied, setCopied] = useState<'' | 'path' | 'command' | 'failed'>('');
  const command = status.setup_code_command || '';
  const path = status.setup_code_path || '';

  const copy = async (what: 'path' | 'command') => {
    setCopied((await copyText(what === 'path' ? path : command)) ? what : 'failed');
  };

  const copyButton = (what: 'path' | 'command', label: string) => (
    <button type="button" className="bx-codes-btn" onClick={() => copy(what)} aria-label={label}>
      {copied === what ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
      {copied === what ? 'Copied' : 'Copy'}
    </button>
  );

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy || !setupCode.trim() || waitLeft > 0) return;
    const problem = passwordProblem(password, repeat, status.min_password_length);
    if (problem) { setError(problem); return; }
    setBusy(true);
    setError(null);
    try {
      const answer = await setupFirstPassword(setupCode.trim(), password);
      setPassword('');
      setRepeat('');
      if (answer.recovery_codes && answer.recovery_codes.length > 0) setCodes(answer.recovery_codes);
      else onFinished();
    } catch (err) {
      setError(errorDetail(err, 'Could not set the password. Please try again.'));
      wait(retryAfterSeconds(err));
      setBusy(false);
    }
  };

  if (codes) {
    return (
      <AuthShell title="Save your recovery codes" wide>
        <p className="bx-auth-sub">The password is set. Before you go on, save these codes.</p>
        <RecoveryCodes codes={codes} doneLabel="Continue" onDone={onFinished} />
      </AuthShell>
    );
  }

  return (
    <AuthShell title="Set a password">
      {command || path ? (
        <>
          <p className="bx-auth-sub">
            This Bublex has no password yet. To set one you need the setup code. It proves that you can reach the machine
            where Bublex runs, so this page cannot show it.
          </p>
          <button
            type="button"
            className="bx-auth-where"
            onClick={() => setWhereOpen((open) => !open)}
            aria-expanded={whereOpen}
            aria-controls="bx-setup-where"
          >
            {whereOpen ? <ChevronDown className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
            Click here to see where the setup code is
          </button>
          {whereOpen && (
            <div id="bx-setup-where" className="bx-auth-wherebox" data-testid="setup-code-where">
              {path && (
                <>
                  <p>{status.setup_code_in_container ? 'The code is in this file inside the Bublex container:' : 'The code is in this file on the machine where Bublex runs:'}</p>
                  <div className="bx-auth-cmd">
                    <code data-testid="setup-code-path">{path}</code>
                    {copyButton('path', 'Copy the path')}
                  </div>
                </>
              )}
              {command && (
                <>
                  <p>{status.setup_code_in_container ? 'This command prints it. Run it in the folder with compose.yaml:' : 'This command prints it. Run it in a terminal there:'}</p>
                  <div className="bx-auth-cmd">
                    <code data-testid="setup-code-command">{command}</code>
                    {copyButton('command', 'Copy the command')}
                  </div>
                </>
              )}
              {copied === 'failed' && <p className="bx-codes-fail" role="status">Copy failed, select the text and copy it by hand.</p>}
            </div>
          )}
        </>
      ) : (
        <p className="bx-auth-sub">
          This Bublex has no password yet. To set one you need the setup code: it is in the Bublex log and in the file{' '}
          <code>setup-code.txt</code> next to the login file in the Bublex data folder.
        </p>
      )}
      <form className="bx-auth-form" onSubmit={submit} data-testid="setup-form">
        <div className="bx-auth-field">
          <label htmlFor="bx-setup-code">Setup code</label>
          <input
            id="bx-setup-code"
            className="bx-auth-input bx-auth-mono"
            type="text"
            value={setupCode}
            onChange={(e) => setSetupCode(e.target.value)}
            autoComplete="off"
            autoCapitalize="characters"
            autoCorrect="off"
            spellCheck={false}
            autoFocus
            disabled={busy}
          />
        </div>
        <PasswordField label="Password" value={password} onChange={setPassword} autoComplete="new-password" disabled={busy} hint={`At least ${status.min_password_length} characters.`} />
        <PasswordField label="Repeat the password" value={repeat} onChange={setRepeat} autoComplete="new-password" disabled={busy} />
        {error && <p className="bx-auth-error" role="alert">{error}</p>}
        <button type="submit" className="bx-auth-btn" disabled={busy || !setupCode.trim() || !password || !repeat || waitLeft > 0}>
          {busy ? <><AiBubbles label="Setting the password" /> Setting the password</> : waitLeft > 0 ? `Try again in ${waitLeft} s` : 'Set password'}
        </button>
      </form>
    </AuthShell>
  );
}
