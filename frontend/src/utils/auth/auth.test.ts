// @vitest-environment node
import { describe, expect, it } from 'vitest';
import {
  cleanTotpCode,
  errorDetail,
  formatAuthTime,
  groupSecret,
  isAuthStatus,
  isAuthUrl,
  isLoginRequired,
  loginTicketEnded,
  passwordProblem,
  recoveryCodesLeftLabel,
  recoveryCodesText,
  retryAfterSeconds,
  screenFor,
  secondFactorTicket,
  userAgentLabel,
} from './auth';
import type { AuthStatus } from '../../types';

const status = (over: Partial<AuthStatus> = {}): AuthStatus => ({
  login_required: false,
  reason: null,
  password_set: false,
  setup_needed: false,
  authenticated: false,
  switch_on: false,
  switch_fixed: false,
  recovery_codes_left: null,
  min_password_length: 12,
  retry_after: 0,
  ...over,
});

describe('screenFor', () => {
  it('shows the app when no login is required', () => {
    expect(screenFor(status())).toBe('app');
    expect(screenFor(status({ password_set: true, switch_on: false }))).toBe('app');
  });

  it('shows the app when the backend did not answer, so nobody is locked out by a broken screen', () => {
    expect(screenFor(null)).toBe('app');
    expect(screenFor(undefined)).toBe('app');
  });

  it('shows the login screen when a login is required and this window is not logged in', () => {
    expect(screenFor(status({ login_required: true, reason: 'switch', password_set: true }))).toBe('login');
    expect(screenFor(status({ login_required: true, reason: 'remote', password_set: true }))).toBe('login');
  });

  it('shows the first setup when a login is required but no password exists yet', () => {
    expect(screenFor(status({ login_required: true, reason: 'remote', setup_needed: true }))).toBe('setup');
    expect(screenFor(status({ login_required: true, reason: 'env', setup_needed: true }))).toBe('setup');
  });

  it('shows the app once logged in', () => {
    expect(screenFor(status({ login_required: true, reason: 'switch', password_set: true, authenticated: true, switch_on: true }))).toBe('app');
  });
});

describe('isAuthStatus', () => {
  it('accepts a status answer and rejects anything else', () => {
    expect(isAuthStatus(status())).toBe(true);
    expect(isAuthStatus('<!doctype html><html></html>')).toBe(false);
    expect(isAuthStatus(null)).toBe(false);
    expect(isAuthStatus({ detail: 'Not Found' })).toBe(false);
  });
});

describe('isLoginRequired', () => {
  it('is true only for 401 with the code login_required', () => {
    expect(isLoginRequired(401, { detail: 'Login required.', code: 'login_required' })).toBe(true);
    expect(isLoginRequired(401, { detail: 'Wrong password.' })).toBe(false);
    expect(isLoginRequired(403, { code: 'login_required' })).toBe(false);
    expect(isLoginRequired(401, undefined)).toBe(false);
    expect(isLoginRequired(undefined, { code: 'login_required' })).toBe(false);
    expect(isLoginRequired(401, 'login_required')).toBe(false);
  });
});

describe('isAuthUrl', () => {
  it('knows the login routes, with and without the /api prefix', () => {
    expect(isAuthUrl('/auth/status')).toBe(true);
    expect(isAuthUrl('/auth/sessions/4')).toBe(true);
    expect(isAuthUrl('/api/auth/login')).toBe(true);
    expect(isAuthUrl('http://localhost:8000/api/auth/tokens?x=1')).toBe(true);
  });

  it('does not take other routes for login routes', () => {
    expect(isAuthUrl('/notes')).toBe(false);
    expect(isAuthUrl('/authors')).toBe(false);
    expect(isAuthUrl('/api/accounts/3')).toBe(false);
    expect(isAuthUrl('/calendar/info?next=/auth/login')).toBe(false);
    expect(isAuthUrl(undefined)).toBe(false);
  });
});

describe('errorDetail', () => {
  it('shows the detail text of the server', () => {
    expect(errorDetail({ response: { status: 401, data: { detail: 'Wrong password.' } } }, 'fallback')).toBe('Wrong password.');
  });

  it('reads the first message of a validation answer', () => {
    expect(errorDetail({ response: { status: 422, data: { detail: [{ msg: 'Field required', loc: ['body', 'password'] }] } } }, 'fallback')).toBe('Field required');
  });

  it('falls back when the server sent no text', () => {
    expect(errorDetail({ response: { status: 500, data: {} } }, 'Could not log in.')).toBe('Could not log in.');
    expect(errorDetail({ response: { status: 500, data: '<html>' } }, 'Could not log in.')).toBe('Could not log in.');
  });

  it('says that Bublex did not answer when there is no response', () => {
    expect(errorDetail(new Error('Network Error'), 'fallback')).toMatch(/did not answer/);
    expect(errorDetail(null, 'fallback')).toMatch(/did not answer/);
  });
});

describe('retryAfterSeconds', () => {
  it('reads the Retry-After header of a 429', () => {
    expect(retryAfterSeconds({ response: { status: 429, headers: { 'retry-after': '30' }, data: {} } })).toBe(30);
    const headers = { get: (name: string) => (name === 'retry-after' ? '7' : undefined) };
    expect(retryAfterSeconds({ response: { status: 429, headers, data: {} } })).toBe(7);
  });

  it('falls back to the number in the text', () => {
    expect(retryAfterSeconds({ response: { status: 429, headers: {}, data: { detail: 'Too many wrong tries. Try again in 45 seconds.' } } })).toBe(45);
  });

  it('is 0 for everything else', () => {
    expect(retryAfterSeconds({ response: { status: 401, headers: { 'retry-after': '30' }, data: {} } })).toBe(0);
    expect(retryAfterSeconds({ response: { status: 429, headers: {}, data: {} } })).toBe(0);
    expect(retryAfterSeconds(new Error('Network Error'))).toBe(0);
  });
});

describe('passwordProblem', () => {
  it('asks for the minimum length first, then for the same text twice', () => {
    expect(passwordProblem('short', 'short', 12)).toBe('The password needs at least 12 characters.');
    expect(passwordProblem('long enough one', 'long enough two', 12)).toBe('The two passwords are not the same.');
    expect(passwordProblem('long enough one', 'long enough one', 12)).toBeNull();
  });
});

describe('userAgentLabel', () => {
  it('names the browser and the system', () => {
    expect(userAgentLabel('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36')).toBe('Chrome on Mac');
    expect(userAgentLabel('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15')).toBe('Safari on Mac');
    expect(userAgentLabel('Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:133.0) Gecko/20100101 Firefox/133.0')).toBe('Firefox on Windows');
    expect(userAgentLabel('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0')).toBe('Edge on Windows');
    expect(userAgentLabel('Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1')).toBe('Safari on iPhone');
    expect(userAgentLabel('Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36')).toBe('Chrome on Android');
    expect(userAgentLabel('Mozilla/5.0 (X11; Linux x86_64; rv:133.0) Gecko/20100101 Firefox/133.0')).toBe('Firefox on Linux');
  });

  it('names the Mac app', () => {
    expect(userAgentLabel('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) BublexApp/2.3.0')).toBe('Bublex app on Mac');
  });

  it('names scripts and unknown callers', () => {
    expect(userAgentLabel('curl/8.7.1')).toBe('curl');
    expect(userAgentLabel('python-requests/2.32.3')).toBe('Python script');
    expect(userAgentLabel('MyTool/1.0')).toBe('MyTool');
    expect(userAgentLabel('')).toBe('Unknown browser');
    expect(userAgentLabel(null)).toBe('Unknown browser');
  });
});

describe('formatAuthTime', () => {
  it('reads Unix seconds', () => {
    const seconds = Date.UTC(2026, 11, 17, 12, 0, 0) / 1000;
    expect(formatAuthTime(seconds, 'en-GB')).toBe(new Date(seconds * 1000).toLocaleString('en-GB'));
    expect(formatAuthTime(seconds + 0.75, 'en-GB')).toContain('2026');
  });

  it('says never for an empty time', () => {
    expect(formatAuthTime(null)).toBe('never');
    expect(formatAuthTime(undefined)).toBe('never');
    expect(formatAuthTime(0)).toBe('never');
  });
});

describe('recoveryCodesText', () => {
  const codes = ['ABCDE-FGHJK', 'LMNPQ-RSTUV', 'WXYZ2-34567'];
  const text = recoveryCodesText(codes, new Date(2026, 11, 7, 9, 5));

  it('lists every code on its own numbered line', () => {
    const lines = text.split('\n');
    expect(lines).toContain(' 1. ABCDE-FGHJK');
    expect(lines).toContain(' 2. LMNPQ-RSTUV');
    expect(lines).toContain(' 3. WXYZ2-34567');
  });

  it('starts with what it is and when it was made (German day style), and ends with a line break', () => {
    expect(text.startsWith('Bublex recovery codes\nCreated 07.12.2026 09:05\n')).toBe(true);
    expect(text.endsWith('\n')).toBe(true);
    expect(text).toContain('Each code works once.');
  });

  it('holds nothing but the codes and the explanation', () => {
    expect(text).not.toMatch(/password\s*[:=]/i);
    expect(text.match(/[A-Z0-9]{5}-[A-Z0-9]{5}/g)).toEqual(codes);
  });
});

describe('recoveryCodesLeftLabel', () => {
  it('counts the codes that are left', () => {
    expect(recoveryCodesLeftLabel(8)).toBe('8 of 8 left');
    expect(recoveryCodesLeftLabel(0)).toBe('0 of 8 left');
    expect(recoveryCodesLeftLabel(null)).toBe('No recovery codes yet');
  });
});

describe('secondFactorTicket', () => {
  it('reads the ticket of a "now the code" answer', () => {
    const err = { response: { status: 401, data: { code: 'second_factor_required', login_ticket: 't-1', detail: 'Enter the code' } } };
    expect(secondFactorTicket(err)).toBe('t-1');
  });

  it('is null for a wrong password, other answers and no answer', () => {
    expect(secondFactorTicket({ response: { status: 401, data: { detail: 'Wrong password.' } } })).toBeNull();
    expect(secondFactorTicket({ response: { status: 429, data: { code: 'second_factor_required', login_ticket: 't' } } })).toBeNull();
    expect(secondFactorTicket({ response: { status: 401, data: { code: 'second_factor_required', login_ticket: '' } } })).toBeNull();
    expect(secondFactorTicket(new Error('network'))).toBeNull();
    expect(secondFactorTicket(null)).toBeNull();
  });
});

describe('cleanTotpCode', () => {
  it('keeps only six digits', () => {
    expect(cleanTotpCode('123 456')).toBe('123456');
    expect(cleanTotpCode(' 12-34-56-78')).toBe('123456');
    expect(cleanTotpCode('abc')).toBe('');
  });
});

describe('groupSecret', () => {
  it('splits the key into groups of four', () => {
    expect(groupSecret('ABCDEFGHIJKLMNOP')).toBe('ABCD EFGH IJKL MNOP');
    expect(groupSecret('ABCDEF')).toBe('ABCD EF');
  });
});

describe('loginTicketEnded', () => {
  it('is true only for the "enter the password again" answer of the code step', () => {
    expect(loginTicketEnded({ response: { status: 401, data: { code: 'login_ticket_expired', detail: 'Enter the password again.' } } })).toBe(true);
    expect(loginTicketEnded({ response: { status: 401, data: { detail: 'Wrong code.' } } })).toBe(false);
    expect(loginTicketEnded({ response: { status: 429, data: { code: 'login_ticket_expired' } } })).toBe(false);
    expect(loginTicketEnded(new Error('network'))).toBe(false);
  });
});
