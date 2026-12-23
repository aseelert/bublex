/**
 * LinkedIn Outreach API
 * Generate outreach messages and track the contacts they were sent to
 */
import { apiClient } from './client';
import { stoppable } from './ai-stop.api';

export type LinkedInContactStatus = 'sent' | 'accepted' | 'responded' | 'ghosted';

export interface LinkedInOutreachSummary {
  id: number;
  message: string;
  prompt_name?: string | null;
  created_at?: string;
}

/** Why it is the user's turn to write: they replied, they accepted and got no message yet, or they did not answer. */
export interface LinkedInFollowUp {
  reason: 'reply' | 'first_message' | 'nudge';
  since: string;
  days: number;
}

export interface LinkedInContact {
  id: number;
  account_id: number;
  name: string;
  title?: string | null;
  linkedin_url?: string | null;
  customer_id?: number | null;
  /** null = not contacted yet (set to 'sent' when the first outreach is saved). */
  status: LinkedInContactStatus | null;
  notes?: string | null;
  status_changed_at?: string;
  created_at?: string;
  outreaches: LinkedInOutreachSummary[];
  /** Set while it is the user's turn to write (computed by the backend). */
  follow_up?: LinkedInFollowUp | null;
  /** Text pasted via "Add info" (profile, posts, CV, …). */
  info?: string | null;
  /** AI summary of `info`, used to tailor outreaches to this contact. */
  info_tldr?: string | null;
  info_updated_at?: string | null;
}

export interface LinkedInOutreach {
  id: number;
  account_id: number;
  contact_id?: number | null;
  /** Name the outreach was sent to — fixed when saved. */
  recipient_name?: string | null;
  message: string;
  prompt_name?: string | null;
  template_names?: string | null;
  product_names?: string | null;
  llm_model_used?: string | null;
  created_at?: string;
  updated_at?: string;
}

export interface GenerateLinkedInOutreachRequest {
  account_id: number;
  prompt_id: string;
  template_ids: string[];
  /** Products to tailor the message to; [] = address no product. */
  product_ids: string[];
  include_account_details: boolean;
  /** Omit for the most recent notes; [] for none. */
  note_ids?: number[];
  /** Existing contact — earlier outreaches to them are used as follow-up context. */
  contact_id?: number;
  recipient_name?: string;
  recipient_title?: string;
  additional_context?: string;
  language: 'de' | 'en';
}

export interface GenerateLinkedInOutreachResponse {
  message: string;
  prompt_name: string;
  template_names: string[];
  product_names: string[];
  llm_model_used?: string;
}

export const generateLinkedInOutreach = async (
  request: GenerateLinkedInOutreachRequest,
  signal?: AbortSignal
): Promise<GenerateLinkedInOutreachResponse> => {
  // Local LLMs can be slow on long prompts.
  const response = await apiClient.post('/linkedin/generate', request, stoppable(signal, { timeout: 300000 }));
  return response.data;
};

export const getLinkedInContacts = async (accountId: number): Promise<LinkedInContact[]> => {
  const response = await apiClient.get('/linkedin/contacts', { params: { account_id: accountId } });
  return response.data;
};

export const createLinkedInContact = async (
  contact: Omit<Partial<LinkedInContact>, 'id' | 'outreaches'> & { account_id: number; name: string }
): Promise<LinkedInContact> => {
  const response = await apiClient.post('/linkedin/contacts', contact);
  return response.data;
};

export const updateLinkedInContact = async (
  id: number,
  contact: Omit<Partial<LinkedInContact>, 'id' | 'account_id' | 'outreaches'>
): Promise<LinkedInContact> => {
  const response = await apiClient.put(`/linkedin/contacts/${id}`, contact);
  return response.data;
};

export const deleteLinkedInContact = async (id: number): Promise<void> => {
  await apiClient.delete(`/linkedin/contacts/${id}`);
};

/** Save pasted info about a contact; the backend summarizes it into a TL;DR (empty clears both). */
export const updateLinkedInContactInfo = async (id: number, info: string): Promise<LinkedInContact> => {
  // Local LLMs can be slow on long pasted profiles.
  const response = await apiClient.put(`/linkedin/contacts/${id}/info`, { info }, { timeout: 300000 });
  return response.data;
};

export const getLinkedInOutreaches = async (accountId: number): Promise<LinkedInOutreach[]> => {
  const response = await apiClient.get('/linkedin/outreaches', { params: { account_id: accountId } });
  return response.data;
};

export const createLinkedInOutreach = async (
  outreach: Omit<Partial<LinkedInOutreach>, 'id' | 'recipient_name'> & {
    account_id: number;
    message: string;
    /** YYYY-MM-DD, for a message sent on an earlier day. */
    sent_on?: string;
  }
): Promise<LinkedInOutreach> => {
  const response = await apiClient.post('/linkedin/outreaches', outreach);
  return response.data;
};

export const updateLinkedInOutreach = async (
  id: number,
  outreach: { message?: string }
): Promise<LinkedInOutreach> => {
  const response = await apiClient.put(`/linkedin/outreaches/${id}`, outreach);
  return response.data;
};

export const deleteLinkedInOutreach = async (id: number): Promise<void> => {
  await apiClient.delete(`/linkedin/outreaches/${id}`);
};
