/** Account brief ("before I meet them"): POST /accounts/{id}/brief. Facts come from the data, text from the model. */
import { apiClient } from './client';
import { stoppable } from './ai-stop.api';

export interface BriefNote { id: number; title: string; date: string | null; meeting_type: string | null; excerpt: string }
export interface BriefActivity { id: number; title: string; due: string | null; overdue: boolean; who: string[] }
export interface BriefOpportunity {
  id: number; title: string; stage: string; amount: number | null; currency: string; last_checked: string | null; stale: boolean;
}
export interface AccountBriefFacts {
  last_notes: BriefNote[];
  activities: { we_owe: BriefActivity[]; they_owe: BriefActivity[]; overdue: number };
  pipeline: { open: BriefOpportunity[]; open_total: Record<string, number>; stale: BriefOpportunity[]; stale_days: number };
  people: { team: { name: string; role: string | null }[]; customers: { name: string; title: string | null }[] };
  plays: { play: string | null; raised: boolean; mentions: number; next_step?: string | null }[];
  language: string;
}
export interface AccountBriefText { situation: string; questions: string[]; risks: string[] }
export interface AccountBrief {
  account_id: number;
  account_name: string;
  facts: AccountBriefFacts;
  text: AccountBriefText | null;
  error: string | null;
  model: string | null;
  generated_at: string;
  cached: boolean;
}

/** The model call can take a while on the local model: no short timeout. */
export const getAccountBrief = async (accountId: number, refresh = false, signal?: AbortSignal): Promise<AccountBrief> => {
  const response = await apiClient.post(`/accounts/${accountId}/brief`, null, stoppable(signal, { params: refresh ? { refresh: 1 } : undefined, timeout: 600000 }));
  return response.data;
};
