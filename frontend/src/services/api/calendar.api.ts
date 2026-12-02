/**
 * Calendar (ICS) API
 * Feed info and the import of .ics events as meeting notes. Downloads are plain links, see utils/calendar/calendarUrls.ts.
 */
import { apiClient } from './client';
import type { CalendarImportPreview, CalendarImportResult, CalendarInfo } from '../../types';

const multipart = { headers: { 'Content-Type': 'multipart/form-data' } };

export interface IcsInput {
  file?: File | null;
  rawText?: string;
}

const toForm = (input: IcsInput): FormData => {
  const form = new FormData();
  if (input.file) form.append('file', input.file);
  else form.append('raw_text', input.rawText ?? '');
  return form;
};

export const getCalendarInfo = async (): Promise<CalendarInfo> => {
  const response = await apiClient.get('/calendar/info');
  return response.data;
};

/** Parse only: events, duplicates (by UID) and contact suggestions. Writes nothing. */
export const previewIcs = async (input: IcsInput): Promise<CalendarImportPreview> => {
  const response = await apiClient.post('/calendar/import/preview', toForm(input), multipart);
  return response.data;
};

export interface IcsImportOptions {
  uid: string;
  accountId?: number | null;
  personIds?: number[];
  customerIds?: number[];
  isSensitive?: boolean;
  allowDuplicate?: boolean;
}

/** Create a meeting note from one event. A known UID returns `duplicate: true` and the existing note. */
export const importIcsEvent = async (input: IcsInput, options: IcsImportOptions): Promise<CalendarImportResult> => {
  const form = toForm(input);
  form.append('uid', options.uid);
  if (options.accountId) form.append('account_id', String(options.accountId));
  form.append('person_ids', JSON.stringify(options.personIds ?? []));
  form.append('customer_ids', JSON.stringify(options.customerIds ?? []));
  form.append('is_sensitive', String(!!options.isSensitive));
  form.append('allow_duplicate', String(!!options.allowDuplicate));
  const response = await apiClient.post('/calendar/import', form, multipart);
  return response.data;
};
