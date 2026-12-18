import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { AuthStatus } from '../../types';

const api = vi.hoisted(() => ({
  getAuthStatus: vi.fn(),
  logIn: vi.fn(),
  logInWithCode: vi.fn(),
  recoverPassword: vi.fn(),
  setupFirstPassword: vi.fn(),
}));
vi.mock('../../services/api/auth.api', () => api);

import AuthGate from './AuthGate';
import { useAuth } from './AuthContext';
import { LOGIN_REQUIRED_EVENT } from '../../utils/auth/auth';

const status = (over: Partial<AuthStatus> = {}): AuthStatus => ({
  login_required: false, reason: null, password_set: false, setup_needed: false, authenticated: false,
  switch_on: false, switch_fixed: false, recovery_codes_left: null, min_password_length: 12, retry_after: 0, ...over,
});

function App() {
  const { status: s } = useAuth();
  return <div data-testid="app">the app{s?.authenticated ? ' (logged in)' : ''}</div>;
}

describe('AuthGate', () => {
  beforeEach(() => {
    Object.values(api).forEach((fn) => fn.mockReset());
  });

  it('renders the app when no login is required', async () => {
    api.getAuthStatus.mockResolvedValue(status());
    render(<AuthGate><App /></AuthGate>);
    expect(screen.queryByTestId('app')).toBeNull(); // nothing of the app before the answer
    expect(await screen.findByTestId('app')).toBeTruthy();
    expect(screen.queryByTestId('login-form')).toBeNull();
  });

  it('renders the app when the status call fails (backend down)', async () => {
    api.getAuthStatus.mockRejectedValue(new Error('Network Error'));
    render(<AuthGate><App /></AuthGate>);
    expect(await screen.findByTestId('app')).toBeTruthy();
  });

  it('renders the app when something other than a status comes back', async () => {
    api.getAuthStatus.mockResolvedValue('<!doctype html>');
    render(<AuthGate><App /></AuthGate>);
    expect(await screen.findByTestId('app')).toBeTruthy();
  });

  it('shows the login screen instead of the app when a login is required', async () => {
    api.getAuthStatus.mockResolvedValue(status({ login_required: true, reason: 'switch', password_set: true }));
    render(<AuthGate><App /></AuthGate>);
    expect(await screen.findByTestId('login-form')).toBeTruthy();
    expect(screen.queryByTestId('app')).toBeNull();
    const field = screen.getByTestId('login-password') as HTMLInputElement;
    expect(field.type).toBe('password');
    expect(field.getAttribute('autocomplete')).toBe('current-password');
  });

  it('shows the wrong-password text under the field and stays on the login screen', async () => {
    api.getAuthStatus.mockResolvedValue(status({ login_required: true, reason: 'remote', password_set: true }));
    api.logIn.mockRejectedValue({ response: { status: 401, data: { detail: 'Wrong password.' }, headers: {} } });
    render(<AuthGate><App /></AuthGate>);
    fireEvent.change(await screen.findByTestId('login-password'), { target: { value: 'not the password' } });
    fireEvent.submit(screen.getByTestId('login-form'));
    expect((await screen.findByRole('alert')).textContent).toBe('Wrong password.');
    expect(api.logIn).toHaveBeenCalledWith('not the password');
    expect(screen.queryByTestId('app')).toBeNull();
  });

  it('asks for the code of the authenticator app after a right password', async () => {
    api.getAuthStatus.mockResolvedValue(status({ login_required: true, reason: 'remote', password_set: true }));
    api.logIn.mockRejectedValue({ response: { status: 401, data: { code: 'second_factor_required', login_ticket: 'ticket-1', detail: 'Enter the 6-digit code from your authenticator app.' }, headers: {} } });
    api.logInWithCode.mockRejectedValueOnce({ response: { status: 401, data: { detail: 'Wrong code.' }, headers: {} } });
    render(<AuthGate><App /></AuthGate>);
    fireEvent.change(await screen.findByTestId('login-password'), { target: { value: 'correct horse battery' } });
    fireEvent.submit(screen.getByTestId('login-form'));
    const field = (await screen.findByTestId('login-code')) as HTMLInputElement;
    expect(field.getAttribute('autocomplete')).toBe('one-time-code');
    expect(screen.queryByRole('alert')).toBeNull();
    fireEvent.change(field, { target: { value: '123 456' } });
    expect(field.value).toBe('123456');
    fireEvent.submit(screen.getByTestId('code-form'));
    expect((await screen.findByRole('alert')).textContent).toBe('Wrong code.');
    expect(api.logInWithCode).toHaveBeenCalledWith('ticket-1', '123456');
    expect(screen.queryByTestId('app')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Lost your phone? Use a recovery code' }));
    expect(screen.getByTestId('recover-form')).toBeTruthy();
  });

  it('goes back to the password when the code step has ended', async () => {
    api.getAuthStatus.mockResolvedValue(status({ login_required: true, reason: 'remote', password_set: true }));
    api.logIn.mockRejectedValue({ response: { status: 401, data: { code: 'second_factor_required', login_ticket: 'ticket-1', detail: 'Enter the code.' }, headers: {} } });
    api.logInWithCode.mockRejectedValueOnce({ response: { status: 401, data: { code: 'login_ticket_expired', detail: 'The login took too long or was started elsewhere. Enter the password again.' }, headers: {} } });
    render(<AuthGate><App /></AuthGate>);
    fireEvent.change(await screen.findByTestId('login-password'), { target: { value: 'correct horse battery' } });
    fireEvent.submit(screen.getByTestId('login-form'));
    fireEvent.change(await screen.findByTestId('login-code'), { target: { value: '123456' } });
    fireEvent.submit(screen.getByTestId('code-form'));
    expect((await screen.findByRole('alert')).textContent).toContain('Enter the password again.');
    expect(screen.getByTestId('login-form')).toBeTruthy();
    expect(screen.queryByTestId('code-form')).toBeNull();
  });

  it('switches to the recovery form and back', async () => {
    api.getAuthStatus.mockResolvedValue(status({ login_required: true, reason: 'switch', password_set: true }));
    render(<AuthGate><App /></AuthGate>);
    fireEvent.click(await screen.findByRole('button', { name: 'Forgot your password?' }));
    expect(screen.getByTestId('recover-form')).toBeTruthy();
    expect(screen.getByText('./scripts/bublex.sh reset-password')).toBeTruthy();
    expect(screen.getByText('RESET_PASSWORD')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Back to log in' }));
    expect(screen.getByTestId('login-form')).toBeTruthy();
  });

  it('says where the setup code is after a click, with path and command to copy', async () => {
    api.getAuthStatus.mockResolvedValue(status({
      login_required: true, reason: 'env', setup_needed: true, setup_code_in_container: true,
      setup_code_path: '/data/config/setup-code.txt', setup_code_command: 'docker compose exec bublex cat /data/config/setup-code.txt',
    }));
    render(<AuthGate><App /></AuthGate>);
    const where = await screen.findByRole('button', { name: 'Click here to see where the setup code is' });
    expect(where.getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByTestId('setup-code-where')).toBeNull();
    fireEvent.click(where);
    expect(where.getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByTestId('setup-code-path').textContent).toBe('/data/config/setup-code.txt');
    expect(screen.getByText('The code is in this file inside the Bublex container:')).toBeTruthy();
    expect(screen.getByTestId('setup-code-command').textContent).toBe('docker compose exec bublex cat /data/config/setup-code.txt');
    expect(screen.getByRole('button', { name: 'Copy the path' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Copy the command' })).toBeTruthy();
    expect(screen.getByLabelText('Setup code')).toBeTruthy();
  });

  it('shows the first setup when no password exists yet, then the recovery codes', async () => {
    api.getAuthStatus.mockResolvedValue(status({ login_required: true, reason: 'remote', setup_needed: true }));
    api.setupFirstPassword.mockResolvedValue({ ...status({ login_required: true, password_set: true, authenticated: true }), recovery_codes: ['AAAAA-BBBBB', 'CCCCC-DDDDD'] });
    render(<AuthGate><App /></AuthGate>);
    const form = await screen.findByTestId('setup-form');
    fireEvent.change(screen.getByLabelText('Setup code'), { target: { value: 'SETUP-1234' } });
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'a long enough password' } });
    fireEvent.change(screen.getByLabelText('Repeat the password'), { target: { value: 'a long enough password' } });
    fireEvent.submit(form);
    expect(await screen.findByTestId('recovery-codes')).toBeTruthy();
    expect(api.setupFirstPassword).toHaveBeenCalledWith('SETUP-1234', 'a long enough password');
    expect(screen.getByText('AAAAA-BBBBB')).toBeTruthy();
    // the app only comes after "I saved these codes"
    expect(screen.queryByTestId('app')).toBeNull();
    const done = screen.getByTestId('recovery-codes-done') as HTMLButtonElement;
    expect(done.disabled).toBe(true);
    fireEvent.click(screen.getByLabelText('I saved these codes'));
    expect(done.disabled).toBe(false);
  });

  it('does not send a first password that is too short or not repeated', async () => {
    api.getAuthStatus.mockResolvedValue(status({ login_required: true, reason: 'remote', setup_needed: true }));
    render(<AuthGate><App /></AuthGate>);
    const form = await screen.findByTestId('setup-form');
    fireEvent.change(screen.getByLabelText('Setup code'), { target: { value: 'SETUP-1234' } });
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'short' } });
    fireEvent.change(screen.getByLabelText('Repeat the password'), { target: { value: 'short' } });
    fireEvent.submit(form);
    expect((await screen.findByRole('alert')).textContent).toBe('The password needs at least 12 characters.');
    expect(api.setupFirstPassword).not.toHaveBeenCalled();
  });

  it('switches from the app to the login screen when an API call reports "login required"', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      api.getAuthStatus.mockResolvedValueOnce(status({ login_required: true, reason: 'switch', password_set: true, authenticated: true }));
      render(<AuthGate><App /></AuthGate>);
      expect((await screen.findByTestId('app')).textContent).toContain('logged in');

      // the session ended: several calls fail together, one re-check answers them all
      api.getAuthStatus.mockResolvedValue(status({ login_required: true, reason: 'switch', password_set: true }));
      act(() => {
        window.dispatchEvent(new Event(LOGIN_REQUIRED_EVENT));
        window.dispatchEvent(new Event(LOGIN_REQUIRED_EVENT));
        window.dispatchEvent(new Event(LOGIN_REQUIRED_EVENT));
      });
      await act(async () => { await vi.advanceTimersByTimeAsync(4000); });
      await waitFor(() => expect(screen.getByTestId('login-form')).toBeTruthy());
      expect(screen.queryByTestId('app')).toBeNull();
      expect(api.getAuthStatus).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });
});
