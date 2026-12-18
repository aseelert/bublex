import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import AiBubbles from '../common/AiBubbles';
import { AuthContext } from './AuthContext';
import LoginScreen from './LoginScreen';
import SetupScreen from './SetupScreen';
import { getAuthStatus } from '../../services/api/auth.api';
import { isAuthStatus, LOGIN_REQUIRED_EVENT, screenFor } from '../../utils/auth/auth';
import type { AuthStatus } from '../../types';

/** A fast answer (the normal case on this computer) shows nothing in between; a slow one shows the bubbles. */
const SHOW_WAITING_AFTER_MS = 150;
/** At most one status re-check per this time when API calls report "login required". */
const RECHECK_EVERY_MS = 3000;

/**
 * The gate in front of the whole app.
 *
 * Before anything of the app renders it asks `GET /api/auth/status`:
 *  - a login is required and this window is not logged in -> the login screen, nothing else;
 *  - a login is required but no password exists yet        -> the first setup;
 *  - otherwise, or when the backend does not answer        -> the app, as before.
 *
 * While the app is shown, an API call refused with "login required" (the session ended, or a login was
 * switched on meanwhile) re-reads the status and switches to the login screen. Logging in reloads the
 * page once, so the app starts clean; nothing here reloads on its own, so there is no reload loop.
 */
export default function AuthGate({ children }: { children: ReactNode }) {
  const [checked, setChecked] = useState(false);
  const [status, setStatus] = useState<AuthStatus | null>(null);
  const [slow, setSlow] = useState(false);
  // The first setup shows the recovery codes after the password is set: stay on it until they are saved.
  const [inSetup, setInSetup] = useState(false);
  const checking = useRef(false);
  const lastCheck = useRef(0);
  const pending = useRef<number | null>(null);

  const check = useCallback(async () => {
    if (checking.current) return;
    checking.current = true;
    lastCheck.current = Date.now();
    try {
      const answer = await getAuthStatus();
      if (isAuthStatus(answer)) {
        setStatus(answer);
        if (screenFor(answer) === 'setup') setInSetup(true);
      }
    } catch {
      // The backend did not answer: keep what is on screen (first load: the app with its own connection handling).
    } finally {
      checking.current = false;
      setChecked(true);
    }
  }, []);

  useEffect(() => { void check(); }, [check]);
  useEffect(() => {
    if (checked) return;
    const timer = window.setTimeout(() => setSlow(true), SHOW_WAITING_AFTER_MS);
    return () => window.clearTimeout(timer);
  }, [checked]);

  const screen = inSetup ? 'setup' : screenFor(status);

  useEffect(() => {
    if (!checked || screen !== 'app') return;
    const onLoginRequired = () => {
      if (pending.current !== null) return;
      // Many calls fail together when a session ends: one re-check answers them all.
      const waitMs = Math.max(0, lastCheck.current + RECHECK_EVERY_MS - Date.now());
      pending.current = window.setTimeout(() => {
        pending.current = null;
        void check();
      }, waitMs);
    };
    window.addEventListener(LOGIN_REQUIRED_EVENT, onLoginRequired);
    return () => {
      window.removeEventListener(LOGIN_REQUIRED_EVENT, onLoginRequired);
      if (pending.current !== null) window.clearTimeout(pending.current);
      pending.current = null;
    };
  }, [checked, screen, check]);

  const context = useMemo(() => ({ status, setStatus }), [status]);
  const reload = () => window.location.reload();

  if (!checked) {
    return (
      <div className="bx-auth bx-auth-wait" data-testid="auth-checking">
        {slow && <AiBubbles variant="field" label="Starting Bublex…" />}
      </div>
    );
  }
  if (screen === 'setup' && status) return <SetupScreen status={status} onFinished={reload} />;
  if (screen === 'login' && status) return <LoginScreen status={status} onLoggedIn={reload} />;
  return <AuthContext.Provider value={context}>{children}</AuthContext.Provider>;
}
