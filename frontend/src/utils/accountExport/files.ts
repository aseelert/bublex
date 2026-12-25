/**
 * File names, encrypted-file detection and server error reading for the account export and import.
 * Pure logic, no React.
 */
import { toLocalDay } from '../date';

export const BUNDLE_EXTENSION = '.bublex-account';
export const ENCRYPTED_EXTENSION = '.bublex-account.enc';
/** Files exported before the rename to Bublex; import still accepts them. */
export const LEGACY_BUNDLE_EXTENSION = '.synaptik-account';
export const LEGACY_ENCRYPTED_EXTENSION = '.synaptik-account.enc';
/** First 8 bytes of an encrypted bundle (backup files use SYNBKENC). */
export const ENCRYPTED_MAGIC = 'SYNACENC';

export function isEncryptedName(name: string): boolean {
  const lower = name.toLowerCase();
  return lower.endsWith(ENCRYPTED_EXTENSION) || lower.endsWith(LEGACY_ENCRYPTED_EXTENSION);
}

export function isBundleName(name: string): boolean {
  const lower = name.toLowerCase();
  return [BUNDLE_EXTENSION, ENCRYPTED_EXTENSION, LEGACY_BUNDLE_EXTENSION, LEGACY_ENCRYPTED_EXTENSION].some((ext) => lower.endsWith(ext));
}

/** True when the first bytes of the file are the magic of an encrypted account bundle. */
export function hasEncryptedMagic(head: Uint8Array): boolean {
  if (head.length < ENCRYPTED_MAGIC.length) return false;
  for (let i = 0; i < ENCRYPTED_MAGIC.length; i += 1) {
    if (head[i] !== ENCRYPTED_MAGIC.charCodeAt(i)) return false;
  }
  return true;
}

/** Name or content says the file is encrypted. */
export function looksEncrypted(name: string, head?: Uint8Array): boolean {
  return isEncryptedName(name) || (head ? hasEncryptedMagic(head) : false);
}

/** "Acme_2026-10-14.bublex-account.enc" -> "Acme". Used as a hint for the name in the file picker. */
export function accountNameFromFile(name: string): string {
  const base = name.replace(/\.(bublex|synaptik)-account(\.enc)?$/i, '');
  return base.replace(/_\d{4}-\d{2}-\d{2}$/, '').replace(/_/g, ' ').trim();
}

function safeName(text: string): string {
  return text.replace(/[^A-Za-z0-9._-]+/g, '_').replace(/^_+|_+$/g, '') || 'account';
}

/** Local name used when the server sends no usable Content-Disposition. */
export function fallbackExportName(accountName: string, encrypted: boolean, date = new Date()): string {
  return `${safeName(accountName)}_${toLocalDay(date)}${encrypted ? ENCRYPTED_EXTENSION : BUNDLE_EXTENSION}`;
}

/** File name from a Content-Disposition header (filename*=UTF-8''... wins over filename="..."), or null. */
export function parseContentDisposition(header: string | null | undefined): string | null {
  if (!header) return null;
  const star = /filename\*\s*=\s*([^']*)'[^']*'([^;]+)/i.exec(header);
  if (star) {
    try {
      const decoded = decodeURIComponent(star[2].trim());
      if (decoded) return stripPath(decoded);
    } catch {
      // fall through to the plain filename
    }
  }
  const quoted = /filename\s*=\s*"((?:[^"\\]|\\.)*)"/i.exec(header);
  if (quoted) return stripPath(quoted[1].replace(/\\(.)/g, '$1')) || null;
  const bare = /filename\s*=\s*([^;]+)/i.exec(header);
  return bare ? stripPath(bare[1].trim()) || null : null;
}

function stripPath(name: string): string {
  return name.split(/[\\/]/).pop() ?? name;
}

/** Message out of an error body (our handler sends `message`, FastAPI's default is `detail`). */
export function messageFromErrorBody(raw: string): string | null {
  if (!raw) return null;
  try {
    const body = JSON.parse(raw) as { message?: unknown; detail?: unknown };
    if (typeof body.message === 'string' && body.message) return body.message;
    if (typeof body.detail === 'string' && body.detail) return body.detail;
    if (Array.isArray(body.detail)) {
      const first = body.detail.find((d) => d && typeof d.msg === 'string');
      if (first) return first.msg as string;
    }
  } catch {
    // not JSON: use the text if it is short
  }
  const text = raw.trim();
  return text && text.length < 300 ? text : null;
}

export type PassphraseProblem = 'required' | 'wrong';

/**
 * Does an error from the preview or import mean the file is encrypted?
 * "required": no passphrase was sent yet; "wrong": the passphrase did not open the file.
 */
export function passphraseProblem(message: string | null | undefined, passphraseSent: boolean): PassphraseProblem | null {
  if (!message) return null;
  const text = message.toLowerCase();
  if (!/passphrase|encrypt|decrypt|password/.test(text)) return null;
  return passphraseSent ? 'wrong' : 'required';
}
