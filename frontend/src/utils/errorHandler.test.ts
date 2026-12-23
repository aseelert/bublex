// @vitest-environment node
import { AxiosError, type AxiosResponse } from 'axios';
import { describe, expect, it } from 'vitest';
import { buildErrorReport, getErrorDetails, getErrorMessage } from './errorHandler';

describe('buildErrorReport', () => {
  const now = new Date('2026-10-08T10:00:00Z');

  it('contains message, route, build and stacks but no extra data', () => {
    const error = new TypeError('x is undefined');
    const report = buildErrorReport(error, {
      componentStack: '\n    at NotesList',
      route: '/accounts/3',
      version: '1.0.0',
      commit: 'abc1234',
      userAgent: 'TestBrowser',
      now,
    });
    expect(report).toContain('Error: TypeError');
    expect(report).toContain('Message: x is undefined');
    expect(report).toContain('Route: /accounts/3');
    expect(report).toContain('App version: 1.0.0 (abc1234)');
    expect(report).toContain('Timestamp: 2026-10-08T10:00:00.000Z');
    expect(report).toContain('Component stack:\n    at NotesList');
    expect(report).toContain('Stack:');
  });

  it('copes with thrown strings and omits empty fields', () => {
    const report = buildErrorReport('boom', { now });
    expect(report).toContain('Message: boom');
    expect(report).not.toContain('Route:');
    expect(report).not.toContain('Stack:');
  });
});

describe('getErrorDetails for plain errors', () => {
  it('exposes the stack as details for bug reports', () => {
    const details = getErrorDetails(new Error('render failed'));
    expect(details.message).toBe('render failed');
    expect(details.details).toContain('render failed');
  });
});

describe('getErrorMessage for server answers', () => {
  const failure = (data: unknown) => new AxiosError('Request failed', 'ERR_BAD_REQUEST', undefined, undefined, { status: 400, statusText: 'Bad Request', data } as AxiosResponse);

  it('shows the reason the server gives', () => {
    expect(getErrorMessage(failure({ detail: 'the passphrase must have at least 10 characters' }))).toBe('the passphrase must have at least 10 characters');
    expect(getErrorMessage(failure({ detail: [{ loc: ['body', 'role_name'], msg: 'too long' }, { msg: 'not a colour' }] }))).toBe('Role name: too long, not a colour');
    expect(getErrorMessage(failure({ detail: { message: 'The import is blocked', blockers: [] } }))).toBe('The import is blocked');
  });

  it('falls back to the status text without a reason', () => {
    expect(getErrorMessage(failure({}))).toBe('Bad Request');
  });
});
