// @vitest-environment node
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

const failed = (data: unknown) => ({ isAxiosError: true, response: { status: 400, statusText: 'Bad Request', data } });

describe('getErrorMessage', () => {
  it('shows the reason the server gives, whichever shape it has', () => {
    expect(getErrorMessage(failed({ message: 'Name is taken' }))).toBe('Name is taken');
    expect(getErrorMessage(failed({ detail: 'This file is encrypted' }))).toBe('This file is encrypted');
    expect(getErrorMessage(failed({ detail: { message: 'The import is blocked', blockers: [] } }))).toBe('The import is blocked');
  });

  it('falls back to the status when there is no text', () => {
    expect(getErrorMessage(failed({ detail: [{ msg: 'x' }] }))).toBe('Bad Request');
    expect(getErrorMessage(failed(undefined))).toBe('Bad Request');
  });
});
