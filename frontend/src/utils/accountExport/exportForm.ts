/**
 * Export form state: the transitions between check boxes, validation and the request body.
 * Pure logic, no React.
 */
import type { AccountExportRequest, ExportSection } from '../../types';
import { ALL_SECTIONS, normalizeSections } from './sections';

export const MIN_PASSPHRASE_LENGTH = 8;
export const DEFAULT_MAX_ATTACHMENT_MB = 25;
export const MAX_ATTACHMENT_MB_LIMIT = 500;

export interface ExportFormState {
  sections: ExportSection[];
  includeSensitive: boolean;
  encrypt: boolean;
  passphrase: string;
  passphraseConfirm: string;
  maxAttachmentMb: number;
}

export function initialExportForm(): ExportFormState {
  return {
    sections: [...ALL_SECTIONS],
    includeSensitive: false,
    encrypt: false,
    passphrase: '',
    passphraseConfirm: '',
    maxAttachmentMb: DEFAULT_MAX_ATTACHMENT_MB,
  };
}

/** Sensitive notes only exist when notes are exported; without notes the switch goes back off. */
function settle(state: ExportFormState): ExportFormState {
  const sections = normalizeSections(state.sections);
  const includeSensitive = state.includeSensitive && sections.includes('notes');
  const encrypt = state.encrypt || includeSensitive;
  return { ...state, sections, includeSensitive, encrypt };
}

export function setSections(state: ExportFormState, sections: readonly string[]): ExportFormState {
  return settle({ ...state, sections: normalizeSections(sections) });
}

/** Turning sensitive notes on forces encryption on. */
export function setIncludeSensitive(state: ExportFormState, on: boolean): ExportFormState {
  return settle({ ...state, includeSensitive: on });
}

/** Encryption cannot be switched off while sensitive notes are included. */
export function setEncrypt(state: ExportFormState, on: boolean): ExportFormState {
  if (!on && state.includeSensitive) return settle(state);
  return settle({ ...state, encrypt: on });
}

export function isEncryptLocked(state: ExportFormState): boolean {
  return state.includeSensitive;
}

export interface PassphraseCheck {
  ok: boolean;
  /** Short reason for the field help text, empty when fine. */
  message: string;
}

/** Length and confirmation of a new passphrase. */
export function checkPassphrase(passphrase: string, confirm: string): PassphraseCheck {
  if (!passphrase) return { ok: false, message: `Enter a passphrase of at least ${MIN_PASSPHRASE_LENGTH} characters.` };
  if (passphrase.length < MIN_PASSPHRASE_LENGTH) {
    return { ok: false, message: `The passphrase needs at least ${MIN_PASSPHRASE_LENGTH} characters (now ${passphrase.length}).` };
  }
  if (confirm !== passphrase) return { ok: false, message: 'The two passphrases are not the same.' };
  return { ok: true, message: '' };
}

export interface ExportValidation {
  ok: boolean;
  errors: string[];
}

export function validateExport(state: ExportFormState): ExportValidation {
  const errors: string[] = [];
  if (state.includeSensitive && !state.encrypt) {
    errors.push('Sensitive notes can only be exported in an encrypted file.');
  }
  if (state.encrypt) {
    const check = checkPassphrase(state.passphrase, state.passphraseConfirm);
    if (!check.ok) errors.push(check.message);
  }
  if (state.sections.includes('attachments')) {
    const mb = state.maxAttachmentMb;
    if (!Number.isInteger(mb) || mb < 1 || mb > MAX_ATTACHMENT_MB_LIMIT) {
      errors.push(`The size limit for files must be a whole number between 1 and ${MAX_ATTACHMENT_MB_LIMIT} MB.`);
    }
  }
  return { ok: errors.length === 0, errors };
}

/** The JSON body for POST /api/accounts/{id}/export. The passphrase is sent only when encrypting. */
export function buildExportRequest(state: ExportFormState): AccountExportRequest {
  const settled = settle(state);
  return {
    sections: settled.sections,
    include_sensitive: settled.includeSensitive,
    include_attachments: settled.sections.includes('attachments'),
    max_attachment_mb: settled.maxAttachmentMb,
    encrypt: settled.encrypt,
    passphrase: settled.encrypt ? settled.passphrase : null,
  };
}

/** One line for the screen: what the file will contain. */
export function describeExportChoice(state: ExportFormState): string {
  const count = state.sections.length;
  const parts = [`account details and ${count} ${count === 1 ? 'section' : 'sections'}`];
  if (state.sections.includes('notes')) parts.push(state.includeSensitive ? 'sensitive notes included' : 'sensitive notes left out');
  parts.push(state.encrypt ? 'encrypted with your passphrase' : 'not encrypted');
  return parts.join(', ');
}
