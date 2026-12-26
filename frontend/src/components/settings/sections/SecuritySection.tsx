/**
 * Settings, Security
 * ==================
 * The owner password and everything around it: the "Require login" switch, recovery codes, the
 * second factor (a code from an authenticator app after the password), the browsers that are logged in, tokens for scripts, the token of the calendar feed address, how to get
 * back in without the password, and Log out.
 *
 * Every step that gives more access than this window already has asks for the password again
 * (PasswordConfirmDialog). Passwords, recovery codes and tokens live only in component state while they
 * are on screen: nothing is stored, logged or put into an address.
 */
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { CalendarDays, Check, Copy, KeyRound, LogOut, Monitor, Plus, RefreshCw, Smartphone, Terminal, Trash2 } from 'lucide-react';
import { SectionHeader } from './SectionHeader';
import AiBubbles from '../../common/AiBubbles';
import ModalDialog from '../../common/ModalDialog';
import PasswordField from '../../auth/PasswordField';
import PasswordConfirmDialog from '../../auth/PasswordConfirmDialog';
import ResetPasswordHelp from '../../auth/ResetPasswordHelp';
import { RecoveryCodesDialog } from '../../auth/RecoveryCodes';
import TotpSetupDialog from '../../auth/TotpSetupDialog';
import { useAuth } from '../../auth/AuthContext';
import {
  createRecoveryCodes,
  createScriptToken,
  deleteScriptToken,
  disableTotp,
  endAuthSession,
  endOtherAuthSessions,
  getAuthSessions,
  getAuthStatus,
  getScriptTokens,
  logOut,
  renewFeedToken,
  setOwnerPassword,
  setRequireLogin,
  startTotp,
} from '../../../services/api/auth.api';
import { copyText } from '../../../utils/clipboard';
import {
  errorDetail,
  formatAuthTime,
  isLoginRequired,
  passwordProblem,
  recoveryCodesLeftLabel,
  retryAfterSeconds,
  userAgentLabel,
} from '../../../utils/auth/auth';
import { useRetryWait } from '../../auth/useRetryWait';
import type { AuthScriptToken, AuthSession, AuthStatus, TotpSetup } from '../../../types';
import { useUnsavedInput } from '../../../hooks/useUnsavedInput';

type Notice = { ok: boolean; text: string } | null;

function NoticeLine({ notice }: { notice: Notice }) {
  if (!notice) return null;
  return (
    <p className={notice.ok ? 'bx-sec-ok' : 'bx-auth-error'} role={notice.ok ? 'status' : 'alert'}>
      {notice.text}
    </p>
  );
}

/** Set the first password, or change it. */
function PasswordCard({ status, onChanged, onCodes }: { status: AuthStatus; onChanged: (next: AuthStatus) => void; onCodes: (codes: string[]) => void }) {
  const [current, setCurrent] = useState('');
  const [password, setPassword] = useState('');
  const [repeat, setRepeat] = useState('');
  useUnsavedInput(!!(current || password || repeat));
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);
  const [waitLeft, wait] = useRetryWait();
  const hasPassword = status.password_set;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy || waitLeft > 0) return;
    const problem = passwordProblem(password, repeat, status.min_password_length);
    if (problem) { setNotice({ ok: false, text: problem }); return; }
    setBusy(true);
    setNotice(null);
    try {
      const { recovery_codes: codes, ...next } = await setOwnerPassword(password, hasPassword ? current : undefined);
      setCurrent('');
      setPassword('');
      setRepeat('');
      onChanged(next);
      if (codes && codes.length > 0) onCodes(codes);
      setNotice({ ok: true, text: hasPassword ? 'Password changed. Other browsers were logged out; script tokens still work.' : 'Password set.' });
    } catch (err) {
      setNotice({ ok: false, text: errorDetail(err, 'The password could not be saved. Please try again.') });
      wait(retryAfterSeconds(err));
    } finally {
      setBusy(false);
    }
  };

  const incomplete = !password || !repeat || (hasPassword && !current);
  return (
    <div className="bz-card" data-testid="security-password">
      <div className="bz-card-h">
        <h3 id="sc-password">{hasPassword ? 'Change password' : 'Password'}</h3>
        <span className={`bz-status bz-push ${hasPassword ? '' : 'bz-status-off'}`}>● {hasPassword ? 'Password set' : 'No password'}</span>
      </div>
      <p className="bz-sub">
        {hasPassword
          ? 'One password protects this Bublex. Changing it logs out every other browser.'
          : 'This Bublex has no password yet. Set one to protect it: you need it to switch "Require login" on and to reach Bublex from another computer. You get recovery codes right after.'}
      </p>
      <form className="bx-auth-form bx-sec-form" onSubmit={submit}>
        {hasPassword && <PasswordField label="Current password" value={current} onChange={setCurrent} autoComplete="current-password" disabled={busy} />}
        <PasswordField label={hasPassword ? 'New password' : 'Password'} value={password} onChange={setPassword} autoComplete="new-password" disabled={busy} hint={`At least ${status.min_password_length} characters.`} />
        <PasswordField label={hasPassword ? 'Repeat the new password' : 'Repeat the password'} value={repeat} onChange={setRepeat} autoComplete="new-password" disabled={busy} />
        <NoticeLine notice={notice} />
        <div className="bz-actions">
          <button type="submit" className="bz-pill bz-pill-pri" disabled={busy || incomplete || waitLeft > 0}>
            {busy ? <AiBubbles label="Saving" /> : <KeyRound className="w-3.5 h-3.5" />}
            {waitLeft > 0 ? `Try again in ${waitLeft} s` : hasPassword ? 'Change password' : 'Set password'}
          </button>
        </div>
      </form>
    </div>
  );
}

type Confirm =
  | { kind: 'switch'; enabled: boolean }
  | { kind: 'codes' }
  | { kind: 'totp-on' }
  | { kind: 'totp-off' }
  | { kind: 'token' }
  | { kind: 'feed' };

export function SecuritySection() {
  const auth = useAuth();
  const publish = auth.setStatus;
  const [status, setStatusState] = useState<AuthStatus | null>(auth.status);
  const [loadFailed, setLoadFailed] = useState(false);
  const [sessions, setSessions] = useState<AuthSession[] | null>(null);
  const [tokens, setTokens] = useState<AuthScriptToken[] | null>(null);
  const [listError, setListError] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<Confirm | null>(null);
  const [codes, setCodes] = useState<string[] | null>(null);
  const [totpSetup, setTotpSetup] = useState<TotpSetup | null>(null);
  const [tokenName, setTokenName] = useState('');
  useUnsavedInput(!!tokenName.trim());
  const [newToken, setNewToken] = useState<{ name: string; token: string } | null>(null);
  const [tokenCopied, setTokenCopied] = useState(false);
  const [deleteToken, setDeleteToken] = useState<AuthScriptToken | null>(null);
  const [endOthers, setEndOthers] = useState(false);
  const [busyRow, setBusyRow] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ where: 'switch' | 'codes' | 'totp' | 'sessions' | 'tokens' | 'feed' | 'logout'; ok: boolean; text: string } | null>(null);
  const [loggingOut, setLoggingOut] = useState(false);

  const applyStatus = useCallback((next: AuthStatus) => {
    setStatusState(next);
    publish(next);
  }, [publish]);

  const loadStatus = useCallback(async () => {
    try {
      applyStatus(await getAuthStatus());
      setLoadFailed(false);
    } catch {
      setLoadFailed(true);
    }
  }, [applyStatus]);

  const loadLists = useCallback(async () => {
    try {
      const [s, t] = await Promise.all([getAuthSessions(), getScriptTokens()]);
      setSessions(s);
      setTokens(t);
      setListError(null);
    } catch (err) {
      setListError(errorDetail(err, 'The sessions and tokens could not be loaded.'));
      // The session ended meanwhile: the fresh status switches the whole window to the login screen
      const response = (err as { response?: { status?: number; data?: unknown } } | null)?.response;
      if (isLoginRequired(response?.status, response?.data)) void loadStatus();
    }
  }, [loadStatus]);

  useEffect(() => { void loadStatus(); }, [loadStatus]);
  const hasPassword = !!status?.password_set;
  useEffect(() => { if (hasPassword) void loadLists(); }, [hasPassword, loadLists]);

  const say = (where: NonNullable<typeof notice>['where'], ok: boolean, text: string) => setNotice({ where, ok, text });
  const noticeFor = (where: NonNullable<typeof notice>['where']): Notice => (notice && notice.where === where ? { ok: notice.ok, text: notice.text } : null);

  const header = (
    <SectionHeader
      title="Security"
      description="The password that protects this Bublex, who is logged in, and tokens for scripts."
      badge={status ? (
        status.login_required
          ? <span className="bz-status">● Login required</span>
          : <span className="bz-cnt">No login on this computer</span>
      ) : undefined}
    />
  );

  if (!status) {
    return (
      <div className="bx-sec space-y-5">
        {header}
        {loadFailed ? (
          <div className="bz-note bz-note-bad">
            <div>
              <b>Could not read the login settings</b>
              <small>Bublex did not answer. Check that it is running, then try again.</small>
            </div>
            <button type="button" className="bz-pill" onClick={() => void loadStatus()}><RefreshCw className="w-3.5 h-3.5" /> Try again</button>
          </div>
        ) : (
          <AiBubbles variant="field" label="Loading the login settings…" />
        )}
      </div>
    );
  }

  // A fixed installation shows what it enforces, whatever the stored switch says
  const switchOn = status.switch_fixed ? status.login_required : !!status.switch_on;
  const remote = status.reason === 'remote';
  const switchDisabled = status.switch_fixed || !hasPassword;

  // ---- the steps behind the password dialog
  const runConfirm = async (password: string) => {
    if (!confirm) return;
    if (confirm.kind === 'switch') {
      applyStatus(await setRequireLogin(confirm.enabled, password));
      say('switch', true, confirm.enabled ? 'Bublex now asks for the password on this computer too.' : 'Bublex no longer asks for the password on this computer.');
      void loadLists();
    } else if (confirm.kind === 'codes') {
      const fresh = await createRecoveryCodes(password);
      setCodes(fresh);
      void loadStatus();
    } else if (confirm.kind === 'totp-on') {
      setTotpSetup(await startTotp(password));
    } else if (confirm.kind === 'totp-off') {
      applyStatus(await disableTotp(password));
      say('totp', true, 'The code is switched off. The login asks for the password only.');
    } else if (confirm.kind === 'token') {
      const created = await createScriptToken(tokenName.trim(), password);
      setNewToken({ name: created.name, token: created.token });
      setTokenCopied(false);
      setTokenName('');
      void loadLists();
    } else {
      await renewFeedToken(password);
      say('feed', true, 'The calendar feed address has a new token. Copy the new address in Settings, Calendar and subscribe again.');
    }
    setConfirm(null);
  };

  const endSession = async (session: AuthSession) => {
    setBusyRow(`s${session.id}`);
    setSessions((list) => (list ? list.filter((s) => s.id !== session.id) : list));
    try {
      await endAuthSession(session.id);
      if (session.current) { window.location.reload(); return; }
    } catch (err) {
      say('sessions', false, errorDetail(err, 'The session could not be ended.'));
      void loadLists();
    } finally {
      setBusyRow(null);
    }
  };

  const endAllOthers = async () => {
    setEndOthers(false);
    setBusyRow('others');
    try {
      const ended = await endOtherAuthSessions();
      say('sessions', true, ended === 1 ? '1 other session ended.' : `${ended} other sessions ended.`);
    } catch (err) {
      say('sessions', false, errorDetail(err, 'The other sessions could not be ended.'));
    } finally {
      setBusyRow(null);
      void loadLists();
    }
  };

  const removeToken = async () => {
    const token = deleteToken;
    if (!token) return;
    setDeleteToken(null);
    setTokens((list) => (list ? list.filter((t) => t.id !== token.id) : list));
    try {
      await deleteScriptToken(token.id);
    } catch (err) {
      say('tokens', false, errorDetail(err, 'The token could not be deleted.'));
      void loadLists();
    }
  };

  const doLogOut = async () => {
    setLoggingOut(true);
    try {
      await logOut();
      window.location.reload();
    } catch (err) {
      say('logout', false, errorDetail(err, 'Could not log out. Please try again.'));
      setLoggingOut(false);
    }
  };

  const copyNewToken = async () => {
    if (!newToken) return;
    setTokenCopied(await copyText(newToken.token));
  };

  const otherSessions = (sessions ?? []).filter((s) => !s.current).length;

  return (
    <div className="bx-sec space-y-5" data-testid="security-section">
      {header}

      <div className="bz-ai-board">
        <PasswordCard status={status} onChanged={applyStatus} onCodes={setCodes} />

        <div className="space-y-3">
          <div className="bz-card" data-testid="security-require-login">
            <div className="bz-card-h"><h3 id="sc-require-login">Require login</h3></div>
            <div className="bz-srow">
              <div className="bz-tx">
                <b>Ask for the password on this computer</b>
                <small>
                  {!status.switch_fixed
                    ? 'On this computer Bublex needs no login. From another computer it always asks for one. Switch this on to ask on this computer too.'
                    : status.login_required
                      ? 'This Bublex always asks for the password, on this computer too.'
                      : 'This Bublex never asks for a password, also not from another computer.'}
                </small>
              </div>
              <span className={`bz-onoff ${switchOn ? 'on' : ''}`}>{switchOn ? 'On' : 'Off'}</span>
              <button
                type="button"
                role="switch"
                aria-checked={switchOn}
                aria-label={`Require login: ${switchOn ? 'on' : 'off'}`}
                disabled={switchDisabled}
                onClick={() => { setNotice(null); setConfirm({ kind: 'switch', enabled: !switchOn }); }}
                className={`relative inline-flex h-6 w-11 flex-shrink-0 items-center rounded-full transition-colors disabled:opacity-60 disabled:cursor-not-allowed ${switchOn ? 'bg-primary' : 'bg-apple-gray-300'}`}
              >
                <span className={`inline-block h-5 w-5 rounded-full bg-white shadow transition-transform ${switchOn ? 'translate-x-5' : 'translate-x-0.5'}`} />
              </button>
            </div>
            {status.switch_fixed && (
              <p className="bz-sub bx-sec-after" data-testid="security-switch-fixed">
                Fixed by the installation (the <code>BUBLEX_LOGIN</code> setting). It cannot be changed here.
              </p>
            )}
            {!status.switch_fixed && !hasPassword && <p className="bz-sub bx-sec-after">Set a password first.</p>}
            {remote && (
              <p className="bz-sub bx-sec-after" data-testid="security-remote-note">This window is connected from another computer, so a login is always required here.</p>
            )}
            <NoticeLine notice={noticeFor('switch')} />
          </div>

          {hasPassword && (
            <div className="bz-card" data-testid="security-recovery-codes">
              <div className="bz-card-h">
                <h3 id="sc-recovery-codes">Recovery codes</h3>
                <span className="bz-cnt">{recoveryCodesLeftLabel(status.recovery_codes_left)}</span>
              </div>
              <p className="bz-sub">A recovery code sets a new password when you forgot yours. Each code works once. New codes replace the old ones.</p>
              <div className="bz-actions">
                <button type="button" className="bz-pill" onClick={() => { setNotice(null); setConfirm({ kind: 'codes' }); }}>
                  <RefreshCw className="w-3.5 h-3.5" /> New recovery codes
                </button>
              </div>
              <NoticeLine notice={noticeFor('codes')} />
            </div>
          )}

          {hasPassword && (
            <div className="bz-card" data-testid="security-totp">
              <div className="bz-card-h">
                <h3 id="sc-authenticator">Code from an authenticator app</h3>
                <span className={`bz-status bz-push ${status.totp_enabled ? '' : 'bz-status-off'}`}>● {status.totp_enabled ? 'On' : 'Off'}</span>
              </div>
              <p className="bz-sub">
                {status.totp_enabled
                  ? `After the password, the login asks for the 6-digit code of your authenticator app. On since ${formatAuthTime(status.totp_enabled_at)}. Script tokens and the MCP token work as before.`
                  : 'A second step for the login: after the password, Bublex asks for a 6-digit code from an app on your phone. Script tokens and the MCP token work as before.'}
              </p>
              <div className="bz-actions">
                {status.totp_enabled ? (
                  <button type="button" className="bz-pill" onClick={() => { setNotice(null); setConfirm({ kind: 'totp-off' }); }}>
                    <Smartphone className="w-3.5 h-3.5" /> Switch off
                  </button>
                ) : (
                  <button type="button" className="bz-pill bz-pill-pri" onClick={() => { setNotice(null); setConfirm({ kind: 'totp-on' }); }}>
                    <Smartphone className="w-3.5 h-3.5" /> Set up
                  </button>
                )}
              </div>
              <NoticeLine notice={noticeFor('totp')} />
            </div>
          )}
        </div>
      </div>

      {!hasPassword && (
        <div className="bz-note">
          <div>
            <b>More appears once a password is set</b>
            <small>Recovery codes, the list of logged-in browsers, script tokens and the calendar feed token.</small>
          </div>
        </div>
      )}

      {hasPassword && (
        <div className="bz-card" data-testid="security-sessions">
          <div className="bz-card-h">
            <h3 id="sc-sessions">Sessions</h3>
            {sessions && <span className="bz-cnt">{sessions.length}</span>}
            <button type="button" className="bz-pill bz-push" disabled={otherSessions === 0 || busyRow === 'others'} onClick={() => setEndOthers(true)}>
              {busyRow === 'others' ? <AiBubbles label="Ending sessions" /> : <LogOut className="w-3.5 h-3.5" />} End all other sessions
            </button>
          </div>
          <p className="bz-sub">Browsers and apps that are logged in. A session ends on its own when it is not used for a while.</p>
          <NoticeLine notice={noticeFor('sessions')} />
          {listError && <p className="bx-auth-error" role="alert">{listError}</p>}
          {!sessions && !listError && <AiBubbles variant="field" label="Loading sessions…" />}
          {sessions && sessions.length === 0 && <div className="bz-empty">Nobody is logged in.</div>}
          {sessions && sessions.length > 0 && (
            <div className="bz-list">
              {sessions.map((s) => (
                <div key={s.id} className="bz-list-r" data-testid="security-session-row">
                  <Monitor className="w-4 h-4 bx-sec-ico" aria-hidden="true" />
                  <div className="bz-tx">
                    <div className="bz-chips">
                      <b>{userAgentLabel(s.user_agent)}</b>
                      {s.current && <span className="bz-chip bz-chip-sky">This session</span>}
                    </div>
                    <small>
                      {s.ip ? `${s.ip} · ` : ''}Last used {formatAuthTime(s.last_seen_at ?? s.created_at)} · Logged in {formatAuthTime(s.created_at)}
                    </small>
                  </div>
                  <button type="button" className="bz-pill" disabled={busyRow === `s${s.id}`} onClick={() => void endSession(s)} aria-label={`End the session ${userAgentLabel(s.user_agent)}${s.current ? ' (this session)' : ''}`}>
                    End
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {hasPassword && (
        <div className="bz-card" data-testid="security-tokens">
          <div className="bz-card-h">
            <h3 id="sc-script-tokens">Script tokens</h3>
            {tokens && <span className="bz-cnt">{tokens.length}</span>}
            <button type="button" className="bz-pill bz-pill-pri bz-push" onClick={() => { setNotice(null); setTokenName(''); setConfirm({ kind: 'token' }); }}>
              <Plus className="w-3.5 h-3.5" /> New token
            </button>
          </div>
          <p className="bz-sub">
            For scripts and tools that call the Bublex API: send it as the header <code>Authorization: Bearer &lt;token&gt;</code>. A token works until you delete it.
          </p>
          {newToken && (
            <div className="bz-note bz-note-ok bx-sec-newtoken" data-testid="security-new-token">
              <div>
                <b>Token “{newToken.name}” created</b>
                <small>Copy it now. It will not be shown again.</small>
                <code className="bz-token">{newToken.token}</code>
                <div className="bz-actions">
                  <button type="button" className="bz-pill" onClick={() => void copyNewToken()}>
                    {tokenCopied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />} {tokenCopied ? 'Copied' : 'Copy'}
                  </button>
                  <button type="button" className="bz-pill" onClick={() => setNewToken(null)}>Done</button>
                </div>
              </div>
            </div>
          )}
          <NoticeLine notice={noticeFor('tokens')} />
          {!tokens && !listError && <AiBubbles variant="field" label="Loading tokens…" />}
          {tokens && tokens.length === 0 && <div className="bz-empty">No script tokens yet.</div>}
          {tokens && tokens.length > 0 && (
            <div className="bz-list">
              {tokens.map((t) => (
                <div key={t.id} className="bz-list-r" data-testid="security-token-row">
                  <Terminal className="w-4 h-4 bx-sec-ico" aria-hidden="true" />
                  <div className="bz-tx">
                    <b>{t.name}</b>
                    <small>Created {formatAuthTime(t.created_at)} · Last used {formatAuthTime(t.last_seen_at)}</small>
                  </div>
                  <button type="button" className="bz-ic" onClick={() => setDeleteToken(t)} aria-label={`Delete the token ${t.name}`} title="Delete token">
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      <div className={hasPassword ? 'bz-ai-board' : undefined}>
        {hasPassword && (
          <div className="bz-card" data-testid="security-feed">
            <div className="bz-card-h"><h3 id="sc-security-calendar-feed">Calendar feed</h3></div>
            <p className="bz-sub">
              A calendar app cannot log in, so the subscription address in Settings, Calendar carries its own token. Make a new one if the address got into the wrong hands.
            </p>
            <div className="bz-actions">
              <button type="button" className="bz-pill" onClick={() => { setNotice(null); setConfirm({ kind: 'feed' }); }}>
                <CalendarDays className="w-3.5 h-3.5" /> New feed address token
              </button>
            </div>
            <NoticeLine notice={noticeFor('feed')} />
          </div>
        )}

        <div className="bz-card" data-testid="security-forgot">
          <div className="bz-card-h"><h3 id="sc-forgot-password">Forgot the password?</h3></div>
          <p className="bz-sub">On the login page, choose “Forgot your password?” and enter a recovery code to set a new password.</p>
          <ResetPasswordHelp />
        </div>
      </div>

      {status.authenticated && (
        <div className="bz-card" data-testid="security-logout">
          <div className="bz-srow">
            <div className="bz-tx">
              <b>Log out</b>
              <small>Ends the session of this window. Other browsers stay logged in.</small>
            </div>
            <button type="button" className="bz-pill" onClick={() => void doLogOut()} disabled={loggingOut}>
              {loggingOut ? <AiBubbles label="Logging out" /> : <LogOut className="w-3.5 h-3.5" />} Log out
            </button>
          </div>
          <NoticeLine notice={noticeFor('logout')} />
        </div>
      )}

      {confirm?.kind === 'switch' && (
        <PasswordConfirmDialog
          title={confirm.enabled ? 'Switch "Require login" on?' : 'Switch "Require login" off?'}
          message={confirm.enabled
            ? 'Bublex will then ask for the password on this computer too. This window stays logged in.'
            : 'Bublex will then open without a password on this computer. From another computer it still asks for one.'}
          confirmLabel={confirm.enabled ? 'Switch on' : 'Switch off'}
          onConfirm={runConfirm}
          onCancel={() => setConfirm(null)}
        />
      )}
      {confirm?.kind === 'codes' && (
        <PasswordConfirmDialog
          title="Make new recovery codes?"
          message="You get 8 new codes. The old codes stop working at once."
          confirmLabel="Make new codes"
          onConfirm={runConfirm}
          onCancel={() => setConfirm(null)}
        />
      )}
      {confirm?.kind === 'totp-on' && (
        <PasswordConfirmDialog
          title="Set up the code from an authenticator app?"
          message="Next you scan a QR code with the app and enter one code from it. Until then the login does not change."
          confirmLabel="Next"
          onConfirm={runConfirm}
          onCancel={() => setConfirm(null)}
        />
      )}
      {confirm?.kind === 'totp-off' && (
        <PasswordConfirmDialog
          title="Switch the code off?"
          message="The login then asks for the password only. You can switch it on again at any time, with a new QR code."
          confirmLabel="Switch off"
          onConfirm={runConfirm}
          onCancel={() => setConfirm(null)}
        />
      )}
      {totpSetup && (
        <TotpSetupDialog
          setup={totpSetup}
          onCancel={() => setTotpSetup(null)}
          onDone={(next) => {
            setTotpSetup(null);
            applyStatus(next);
            say('totp', true, 'The code is on. The next login asks for it after the password.');
          }}
        />
      )}
      {confirm?.kind === 'token' && (
        <PasswordConfirmDialog
          title="New script token"
          message="Give the token a name, so you know later what uses it. The token is shown once, right after."
          confirmLabel="Create token"
          ready={tokenName.trim().length > 0}
          onConfirm={runConfirm}
          onCancel={() => { setConfirm(null); setTokenName(''); }}
        >
          <div className="bx-auth-field">
            <label htmlFor="bx-token-name">Name</label>
            <input
              id="bx-token-name"
              className="bx-auth-input"
              type="text"
              value={tokenName}
              maxLength={80}
              onChange={(e) => setTokenName(e.target.value)}
              placeholder="For example: backup script" data-suggest
              autoComplete="off"
              autoFocus
              data-autofocus=""
            />
          </div>
        </PasswordConfirmDialog>
      )}
      {confirm?.kind === 'feed' && (
        <PasswordConfirmDialog
          title="Make a new feed address token?"
          message="Calendars that are subscribed with the old address stop updating. You then copy the new address in Settings, Calendar and subscribe again."
          confirmLabel="Make new token"
          onConfirm={runConfirm}
          onCancel={() => setConfirm(null)}
        />
      )}

      {codes && (
        <RecoveryCodesDialog
          codes={codes}
          onDone={() => { setCodes(null); void loadStatus(); }}
        />
      )}

      {deleteToken && (
        <ModalDialog
          title="Delete this token?"
          message={`Scripts that use the token “${deleteToken.name}” can no longer reach Bublex. This cannot be undone.`}
          confirmLabel="Delete token"
          cancelLabel="Cancel"
          onConfirm={() => void removeToken()}
          onCancel={() => setDeleteToken(null)}
        />
      )}
      {endOthers && (
        <ModalDialog
          title="End all other sessions?"
          message={`${otherSessions === 1 ? '1 other browser is' : `${otherSessions} other browsers are`} logged out and must enter the password again. This window stays logged in.`}
          confirmLabel="End sessions"
          cancelLabel="Cancel"
          onConfirm={() => void endAllOthers()}
          onCancel={() => setEndOthers(false)}
        />
      )}
    </div>
  );
}

export default SecuritySection;
