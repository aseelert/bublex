/**
 * Decides whether a dropped file or pasted text is an e-mail (.eml / RFC 822) or a
 * calendar invitation (.ics). Used by the Home board's Capture card.
 */
export type CaptureKind = 'email' | 'ics';

export function detectCaptureKind(fileName?: string | null, text?: string | null): CaptureKind | null {
  const name = (fileName ?? '').toLowerCase();
  if (name.endsWith('.ics')) return 'ics';
  if (name.endsWith('.eml')) return 'email';
  const head = (text ?? '').trimStart().slice(0, 4000);
  if (/^BEGIN:VCALENDAR/i.test(head)) return 'ics';
  if (/^(From|Subject|Message-ID|Received|Return-Path|MIME-Version|Date|To):\s?.+/im.test(head)
    && /^(From|Subject|To|Message-ID|MIME-Version|Date):/im.test(head)) return 'email';
  return null;
}
