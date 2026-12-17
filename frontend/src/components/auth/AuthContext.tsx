import { createContext, useContext } from 'react';
import type { AuthStatus } from '../../types';

export interface AuthContextValue {
  /** The last login status the gate (or Settings, Security) read; null when the backend did not answer. */
  status: AuthStatus | null;
  /** Settings, Security hands a fresher status back, so the dock's "Log out" follows it. */
  setStatus: (status: AuthStatus) => void;
}

export const AuthContext = createContext<AuthContextValue>({ status: null, setStatus: () => undefined });

/** The login status of this window (see components/auth/AuthGate.tsx). */
export function useAuth(): AuthContextValue {
  return useContext(AuthContext);
}
