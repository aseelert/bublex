/**
 * Email Capture API
 * Create email notes from an .eml file or pasted e-mail text, and the optional folder watcher.
 */
import { apiClient } from './client';
import type { EmailCaptureStatus, EmailImportResult, EmailPreview, EmailWatcherRunResult } from '../../types';

export interface EmailInput {
  file?: File | null;
  rawText?: string;
}

export interface EmailImportOptions {
  accountId?: number | null;
  personIds?: number[];
  customerIds?: number[];
  isSensitive?: boolean;
  includeAttachments?: boolean;
  allowDuplicate?: boolean;
}

const multipart = { headers: { 'Content-Type': 'multipart/form-data' } };

const toForm = (input: EmailInput): FormData => {
  const form = new FormData();
  if (input.file) form.append('file', input.file);
  else form.append('raw_text', input.rawText ?? '');
  return form;
};

/** Parse only: headers, body preview, attachments, duplicate and contact suggestions. Writes nothing. */
export const previewEmail = async (input: EmailInput): Promise<EmailPreview> => {
  const response = await apiClient.post('/email-capture/preview', toForm(input), multipart);
  return response.data;
};

/** Create the note. A known Message-ID returns `duplicate: true` and the existing note. */
export const importEmail = async (input: EmailInput, options: EmailImportOptions = {}): Promise<EmailImportResult> => {
  const form = toForm(input);
  if (options.accountId) form.append('account_id', String(options.accountId));
  form.append('person_ids', JSON.stringify(options.personIds ?? []));
  form.append('customer_ids', JSON.stringify(options.customerIds ?? []));
  form.append('is_sensitive', String(!!options.isSensitive));
  form.append('include_attachments', String(options.includeAttachments ?? true));
  form.append('allow_duplicate', String(!!options.allowDuplicate));
  const response = await apiClient.post('/email-capture/import', form, multipart);
  return response.data;
};

export const getEmailCaptureStatus = async (): Promise<EmailCaptureStatus> => {
  const response = await apiClient.get('/email-capture/settings');
  return response.data;
};

/** `watch_folder: ''` clears the folder, `default_account_id: 0` clears the account. */
export const updateEmailCaptureSettings = async (update: { watch_folder?: string; default_account_id?: number }): Promise<EmailCaptureStatus> => {
  const response = await apiClient.put('/email-capture/settings', update);
  return response.data;
};

/** Process the watch folder now (works while the automatic watcher is off). */
export const runEmailWatcherNow = async (): Promise<EmailWatcherRunResult> => {
  const response = await apiClient.post('/email-capture/watcher/run');
  return response.data;
};
