import { describe, expect, it } from 'vitest';
import { detectCaptureKind } from './captureKind';

describe('detectCaptureKind', () => {
  it('goes by the file extension first', () => {
    expect(detectCaptureKind('Invite.ICS')).toBe('ics');
    expect(detectCaptureKind('mail.eml')).toBe('email');
    expect(detectCaptureKind('notes.txt')).toBeNull();
  });
  it('recognises pasted calendar text', () => {
    expect(detectCaptureKind(null, 'BEGIN:VCALENDAR\nVERSION:2.0')).toBe('ics');
  });
  it('recognises pasted e-mail headers', () => {
    expect(detectCaptureKind(null, 'From: a@b.com\nSubject: Hi\n\nBody')).toBe('email');
    expect(detectCaptureKind(null, 'Just a sentence about From: nobody')).toBeNull();
  });
});
