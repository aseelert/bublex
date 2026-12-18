import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { AuthStatus } from '../../../types';

const api = vi.hoisted(() => ({
  getAuthStatus: vi.fn(),
  getAuthSessions: vi.fn(),
  getScriptTokens: vi.fn(),
  setOwnerPassword: vi.fn(),
  setRequireLogin: vi.fn(),
  createRecoveryCodes: vi.fn(),
  createScriptToken: vi.fn(),
  deleteScriptToken: vi.fn(),
  endAuthSession: vi.fn(),
  endOtherAuthSessions: vi.fn(),
  renewFeedToken: vi.fn(),
  logOut: vi.fn(),
  startTotp: vi.fn(),
  confirmTotp: vi.fn(),
  disableTotp: vi.fn(),
}));
vi.mock('../../../services/api/auth.api', () => api);

import { SecuritySection } from './SecuritySection';

const status = (over: Partial<AuthStatus> = {}): AuthStatus => ({
  login_required: false, reason: null, password_set: true, setup_needed: false, authenticated: false,
  switch_on: false, switch_fixed: false, recovery_codes_left: 8, min_password_length: 12, retry_after: 0, ...over,
});
const now = 1797500000;

describe('SecuritySection', () => {
  beforeEach(() => {
    Object.values(api).forEach((fn) => fn.mockReset());
    api.getAuthSessions.mockResolvedValue([]);
    api.getScriptTokens.mockResolvedValue([]);
  });

  it('asks for a password first and hides what needs one', async () => {
    api.getAuthStatus.mockResolvedValue(status({ password_set: false, recovery_codes_left: null }));
    render(<SecuritySection />);
    expect(await screen.findByRole('button', { name: 'Set password' })).toBeTruthy();
    expect((screen.getByRole('switch') as HTMLButtonElement).disabled).toBe(true);
    expect(screen.queryByTestId('security-sessions')).toBeNull();
    expect(screen.queryByTestId('security-tokens')).toBeNull();
    expect(screen.queryByTestId('security-recovery-codes')).toBeNull();
    expect(screen.queryByTestId('security-logout')).toBeNull();
    expect(screen.getByTestId('security-forgot')).toBeTruthy();
    expect(api.getAuthSessions).not.toHaveBeenCalled();
  });

  it('shows the recovery codes once after the first password', async () => {
    api.getAuthStatus.mockResolvedValue(status({ password_set: false, recovery_codes_left: null }));
    api.setOwnerPassword.mockResolvedValue({ ...status(), recovery_codes: ['AAAAA-BBBBB', 'CCCCC-DDDDD'] });
    render(<SecuritySection />);
    await screen.findByRole('button', { name: 'Set password' });
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'a long enough password' } });
    fireEvent.change(screen.getByLabelText('Repeat the password'), { target: { value: 'a long enough password' } });
    fireEvent.click(screen.getByRole('button', { name: 'Set password' }));
    expect(await screen.findByTestId('recovery-codes')).toBeTruthy();
    expect(api.setOwnerPassword).toHaveBeenCalledWith('a long enough password', undefined);
    expect(screen.getByText('CCCCC-DDDDD')).toBeTruthy();
  });

  it('sets up the code from an authenticator app: password, QR code, one confirmed code', async () => {
    api.getAuthStatus.mockResolvedValue(status({ totp_enabled: false }));
    api.startTotp.mockResolvedValue({ secret: 'ABCDEFGHIJKLMNOP', otpauth_uri: 'otpauth://totp/Bublex:owner?secret=ABCDEFGHIJKLMNOP', qr_svg: 'data:image/svg+xml;utf8,<svg/>' });
    api.confirmTotp.mockRejectedValueOnce({ response: { status: 401, data: { detail: 'Wrong code.' }, headers: {} } });
    api.confirmTotp.mockResolvedValueOnce(status({ totp_enabled: true, totp_enabled_at: now }));
    render(<SecuritySection />);
    const card = await screen.findByTestId('security-totp');
    expect(card.textContent).toContain('Off');
    fireEvent.click(screen.getByRole('button', { name: 'Set up' }));
    fireEvent.change(screen.getByTestId('confirm-password'), { target: { value: 'correct horse battery' } });
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    expect(await screen.findByTestId('totp-setup')).toBeTruthy();
    expect(api.startTotp).toHaveBeenCalledWith('correct horse battery');
    expect(screen.getByTestId('totp-secret').textContent).toBe('ABCD EFGH IJKL MNOP');
    expect((screen.getByAltText('QR code for the authenticator app') as HTMLImageElement).src).toContain('data:image/svg+xml');
    const field = screen.getByTestId('totp-code') as HTMLInputElement;
    fireEvent.change(field, { target: { value: '111111' } });
    fireEvent.click(screen.getByRole('button', { name: 'Switch on' }));
    expect((await screen.findByRole('alert')).textContent).toBe('Wrong code.');
    fireEvent.change(field, { target: { value: '222 222' } });
    fireEvent.click(screen.getByRole('button', { name: 'Switch on' }));
    await waitFor(() => expect(screen.queryByTestId('totp-setup')).toBeNull());
    expect(api.confirmTotp).toHaveBeenLastCalledWith('222222');
    expect(screen.getByTestId('security-totp').textContent).toContain('On since');
    expect(screen.getByRole('button', { name: 'Switch off' })).toBeTruthy();
  });

  it('lists sessions and tokens, and counts the recovery codes', async () => {
    api.getAuthStatus.mockResolvedValue(status({ login_required: true, reason: 'switch', switch_on: true, authenticated: true, recovery_codes_left: 5 }));
    api.getAuthSessions.mockResolvedValue([
      { id: 1, created_at: now, last_seen_at: now + 60, expires_at: now + 9999, user_agent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15', ip: '127.0.0.1', current: true },
      { id: 2, created_at: now, last_seen_at: null, expires_at: now + 9999, user_agent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:133.0) Gecko/20100101 Firefox/133.0', ip: '192.168.1.20', current: false },
    ]);
    api.getScriptTokens.mockResolvedValue([{ id: 7, name: 'Backup script', created_at: now, last_seen_at: null }]);
    render(<SecuritySection />);
    expect(await screen.findByText('Safari on Mac')).toBeTruthy();
    expect(screen.getByText('Firefox on Windows')).toBeTruthy();
    expect(screen.getAllByText('This session')).toHaveLength(1);
    expect(screen.getByText('5 of 8 left')).toBeTruthy();
    expect(screen.getByText('Backup script')).toBeTruthy();
    expect(screen.getByTestId('security-logout')).toBeTruthy();
    expect((screen.getByRole('switch') as HTMLButtonElement).getAttribute('aria-checked')).toBe('true');
  });

  it('asks for the password before the switch changes, and shows a wrong password in the dialog', async () => {
    api.getAuthStatus.mockResolvedValue(status());
    api.setRequireLogin.mockRejectedValueOnce({ response: { status: 401, data: { detail: 'Wrong password.' }, headers: {} } });
    api.setRequireLogin.mockResolvedValueOnce(status({ login_required: true, reason: 'switch', switch_on: true, authenticated: true }));
    render(<SecuritySection />);
    fireEvent.click(await screen.findByRole('switch'));
    expect(api.setRequireLogin).not.toHaveBeenCalled();
    const dialog = screen.getByRole('dialog');
    expect(dialog.getAttribute('aria-label')).toBe('Switch "Require login" on?');
    fireEvent.change(screen.getByTestId('confirm-password'), { target: { value: 'not it' } });
    fireEvent.click(screen.getByRole('button', { name: 'Switch on' }));
    expect((await screen.findByRole('alert')).textContent).toBe('Wrong password.');
    fireEvent.change(screen.getByTestId('confirm-password'), { target: { value: 'the right one' } });
    fireEvent.click(screen.getByRole('button', { name: 'Switch on' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(api.setRequireLogin).toHaveBeenLastCalledWith(true, 'the right one');
    expect(screen.getByRole('switch').getAttribute('aria-checked')).toBe('true');
  });

  it('shows the switch as fixed when the installation sets the mode', async () => {
    api.getAuthStatus.mockResolvedValue(status({ login_required: true, reason: 'env', switch_fixed: true, authenticated: true }));
    render(<SecuritySection />);
    const sw = (await screen.findByRole('switch')) as HTMLButtonElement;
    expect(sw.disabled).toBe(true);
    expect(sw.getAttribute('aria-checked')).toBe('true');
    expect(screen.getByTestId('security-switch-fixed')).toBeTruthy();
  });

  it('says so when the window is connected from another computer', async () => {
    api.getAuthStatus.mockResolvedValue(status({ login_required: true, reason: 'remote', authenticated: true }));
    render(<SecuritySection />);
    expect((await screen.findByTestId('security-remote-note')).textContent).toMatch(/another computer/);
  });

  it('asks before a script token is deleted', async () => {
    api.getAuthStatus.mockResolvedValue(status());
    api.getScriptTokens.mockResolvedValue([{ id: 7, name: 'Backup script', created_at: now, last_seen_at: null }]);
    api.deleteScriptToken.mockResolvedValue(undefined);
    render(<SecuritySection />);
    fireEvent.click(await screen.findByRole('button', { name: 'Delete the token Backup script' }));
    expect(api.deleteScriptToken).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Delete token' }));
    await waitFor(() => expect(api.deleteScriptToken).toHaveBeenCalledWith(7));
    await waitFor(() => expect(screen.queryByText('Backup script')).toBeNull());
  });

  it('shows a new script token once', async () => {
    api.getAuthStatus.mockResolvedValue(status());
    api.createScriptToken.mockResolvedValue({ token: 'bbx_exampleTokenValue', name: 'Report job' });
    render(<SecuritySection />);
    fireEvent.click(await screen.findByRole('button', { name: 'New token' }));
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Report job' } });
    fireEvent.change(screen.getByTestId('confirm-password'), { target: { value: 'the right one' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create token' }));
    const box = await screen.findByTestId('security-new-token');
    expect(api.createScriptToken).toHaveBeenCalledWith('Report job', 'the right one');
    expect(box.textContent).toContain('bbx_exampleTokenValue');
    expect(box.textContent).toContain('It will not be shown again.');
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    expect(screen.queryByText('bbx_exampleTokenValue')).toBeNull();
  });
});
