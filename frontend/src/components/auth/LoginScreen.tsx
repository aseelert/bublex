import { useState, type FormEvent } from 'react';
import AiBubbles from '../common/AiBubbles';
import AuthShell from './AuthShell';
import PasswordField from './PasswordField';
import ResetPasswordHelp from './ResetPasswordHelp';
import { useRetryWait } from './useRetryWait';
import { logIn, logInWithCode, recoverPassword } from '../../services/api/auth.api';
import { cleanTotpCode, errorDetail, loginTicketEnded, passwordProblem, retryAfterSeconds, secondFactorTicket } from '../../utils/auth/auth';
import type { AuthStatus } from '../../types';

interface LoginScreenProps {
  status: AuthStatus;
  /** Called once the backend has set the session cookie. */
  onLoggedIn: () => void;
}

/**
 * The full-page login: one password field, and "Forgot your password?" for the recovery form
 * (recovery code + new password). With the second factor on, a right password leads to a second step
 * that asks for the 6-digit code of the authenticator app. Nothing of the app is rendered behind it.
 */
export default function LoginScreen({ status, onLoggedIn }: LoginScreenProps) {
  const [mode, setMode] = useState<'login' | 'code' | 'recover'>('login');
  const [password, setPassword] = useState('');
  const [ticket, setTicket] = useState<string | null>(null);
  const [otp, setOtp] = useState('');
  const [code, setCode] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [repeat, setRepeat] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [waitLeft, wait] = useRetryWait(status.retry_after);

  const fail = (err: unknown, fallback: string) => {
    setError(errorDetail(err, fallback));
    wait(retryAfterSeconds(err));
    setBusy(false);
  };

  const submitLogin = async (e: FormEvent) => {
    e.preventDefault();
    if (busy || !password || waitLeft > 0) return;
    setBusy(true);
    setError(null);
    try {
      await logIn(password);
      onLoggedIn();
    } catch (err) {
      const next = secondFactorTicket(err);
      if (next) {
        // The password was right; it is not needed any more, only the ticket that proves it.
        setTicket(next);
        setPassword('');
        setOtp('');
        setMode('code');
        setBusy(false);
        return;
      }
      fail(err, 'Could not log in. Please try again.');
    }
  };

  const submitCode = async (e: FormEvent) => {
    e.preventDefault();
    if (busy || !ticket || otp.length !== 6 || waitLeft > 0) return;
    setBusy(true);
    setError(null);
    try {
      await logInWithCode(ticket, otp);
      onLoggedIn();
    } catch (err) {
      setOtp('');
      if (loginTicketEnded(err)) {
        // Too slow or five wrong codes: back to the password, with the reason under it.
        setTicket(null);
        setMode('login');
      }
      fail(err, 'Could not log in. Please try again.');
    }
  };

  const problem = passwordProblem(newPassword, repeat, status.min_password_length);
  const submitRecover = async (e: FormEvent) => {
    e.preventDefault();
    if (busy || !code.trim() || waitLeft > 0) return;
    if (problem) { setError(problem); return; }
    setBusy(true);
    setError(null);
    try {
      await recoverPassword(code.trim(), newPassword);
      onLoggedIn();
    } catch (err) {
      fail(err, 'Could not set the new password. Please try again.');
    }
  };

  const switchTo = (next: 'login' | 'recover') => {
    setMode(next);
    setError(null);
    setTicket(null);
    setOtp('');
    setPassword('');
    setNewPassword('');
    setRepeat('');
  };

  if (mode === 'code') {
    return (
      <AuthShell title="Enter the code">
        <p className="bx-auth-sub">Open your authenticator app and enter the 6-digit code for Bublex.</p>
        <form className="bx-auth-form" onSubmit={submitCode} data-testid="code-form">
          <div className="bx-auth-field">
            <label htmlFor="bx-login-code">Code</label>
            <input
              id="bx-login-code"
              className="bx-auth-input bx-auth-mono"
              type="text"
              inputMode="numeric"
              pattern="[0-9 ]*"
              value={otp}
              onChange={(e) => setOtp(cleanTotpCode(e.target.value))}
              autoComplete="one-time-code"
              autoFocus
              disabled={busy}
              data-testid="login-code"
            />
          </div>
          {error && <p className="bx-auth-error" role="alert">{error}</p>}
          <button type="submit" className="bx-auth-btn" disabled={busy || otp.length !== 6 || waitLeft > 0}>
            {busy ? <><AiBubbles label="Logging in" /> Logging in</> : waitLeft > 0 ? `Try again in ${waitLeft} s` : 'Log in'}
          </button>
          <button type="button" className="bx-auth-link" onClick={() => switchTo('login')} disabled={busy}>Back to the password</button>
          <button type="button" className="bx-auth-link" onClick={() => switchTo('recover')} disabled={busy}>Lost your phone? Use a recovery code</button>
        </form>
        <p className="bx-auth-help bx-auth-help-sep">A recovery code sets a new password and switches the code off. You can switch it on again in Settings, Security.</p>
      </AuthShell>
    );
  }

  if (mode === 'recover') {
    return (
      <AuthShell title="Set a new password">
        <p className="bx-auth-sub">Enter one of your recovery codes and choose a new password. Every code works once. It also switches off the code from the authenticator app.</p>
        <form className="bx-auth-form" onSubmit={submitRecover} data-testid="recover-form">
          <div className="bx-auth-field">
            <label htmlFor="bx-recovery-code">Recovery code</label>
            <input
              id="bx-recovery-code"
              className="bx-auth-input bx-auth-mono"
              type="text"
              value={code}
              onChange={(e) => setCode(e.target.value)}
              autoComplete="off"
              autoCapitalize="characters"
              autoCorrect="off"
              spellCheck={false}
              autoFocus
              disabled={busy}
            />
          </div>
          <PasswordField label="New password" value={newPassword} onChange={setNewPassword} autoComplete="new-password" disabled={busy} hint={`At least ${status.min_password_length} characters.`} />
          <PasswordField label="Repeat the new password" value={repeat} onChange={setRepeat} autoComplete="new-password" disabled={busy} />
          {error && <p className="bx-auth-error" role="alert">{error}</p>}
          <button type="submit" className="bx-auth-btn" disabled={busy || !code.trim() || !newPassword || !repeat || waitLeft > 0}>
            {busy ? <><AiBubbles label="Setting the new password" /> Setting the new password</> : waitLeft > 0 ? `Try again in ${waitLeft} s` : 'Set password and log in'}
          </button>
          <button type="button" className="bx-auth-link" onClick={() => switchTo('login')} disabled={busy}>Back to log in</button>
        </form>
        <ResetPasswordHelp className="bx-auth-help-sep" />
      </AuthShell>
    );
  }

  return (
    <AuthShell title="Log in">
      <p className="bx-auth-sub">
        {status.reason === 'remote'
          ? 'You are connected from another computer. Enter the Bublex password to go on.'
          : 'Enter the Bublex password to go on.'}
      </p>
      <form className="bx-auth-form" onSubmit={submitLogin} data-testid="login-form">
        <PasswordField label="Password" value={password} onChange={setPassword} autoComplete="current-password" autoFocus disabled={busy} testId="login-password" />
        {error && <p className="bx-auth-error" role="alert">{error}</p>}
        <button type="submit" className="bx-auth-btn" disabled={busy || !password || waitLeft > 0}>
          {busy ? <><AiBubbles label="Logging in" /> Logging in</> : waitLeft > 0 ? `Try again in ${waitLeft} s` : 'Log in'}
        </button>
        <button type="button" className="bx-auth-link" onClick={() => switchTo('recover')} disabled={busy}>Forgot your password?</button>
      </form>
    </AuthShell>
  );
}
