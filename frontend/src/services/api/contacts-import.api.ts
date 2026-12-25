/** Contacts import (feature flag `contacts_import`): vCards from a file, or handed over by the Mac app. */
import { apiClient } from './client';

export type ContactField = 'title' | 'email' | 'phone' | 'address';
export type ContactStatus = 'new' | 'update' | 'same' | 'unclear' | 'archived';

export interface ContactRow {
  key: string;
  name: string;
  title: string;
  email: string;
  phone: string;
  address: string;
  company: string;
  status: ContactStatus;
  match: 'email' | 'name' | null;
  /** false: the name fits but the e-mail address is another one, so it may be another person. */
  sure: boolean;
  customer: { id: number; name: string } | null;
  account: { id: number; name: string } | null;
  fill: Partial<Record<ContactField, string>>;
  differs: Partial<Record<ContactField, { from: string; to: string }>>;
}

export interface ContactsPreview {
  contacts: ContactRow[];
  counts: Record<ContactStatus, number>;
}

export interface ContactChoice extends Partial<Record<ContactField, string>> {
  name: string;
  customer_id?: number;
  account_ids: number[];
  overwrite: ContactField[];
}

export interface ContactsResult {
  created: { id: number; name: string }[];
  updated: { id: number; name: string; fields: ContactField[] }[];
  skipped: { name: string; reason: string }[];
}

export const previewContacts = async (file: File): Promise<ContactsPreview> => {
  const form = new FormData();
  form.append('file', file, file.name);
  return (await apiClient.post('/contacts-import/preview', form, { headers: { 'Content-Type': 'multipart/form-data' }, timeout: 120_000 })).data;
};

/** The contacts the Mac app handed over, or null when none are waiting. */
export const getContactsInbox = async (): Promise<ContactsPreview | null> => {
  const response = await apiClient.get('/contacts-import/inbox', { validateStatus: (s) => s === 200 || s === 404 });
  return response.status === 200 ? response.data : null;
};

export const clearContactsInbox = async (): Promise<void> => { await apiClient.delete('/contacts-import/inbox'); };

export const applyContacts = async (contacts: ContactChoice[]): Promise<ContactsResult> =>
  (await apiClient.post('/contacts-import/apply', { contacts }, { timeout: 120_000 })).data;
