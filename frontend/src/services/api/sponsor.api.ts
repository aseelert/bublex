/**
 * Sponsorship API
 * The sponsor token of this installation and the free note limit. The token itself is never returned.
 */
import { apiClient } from './client';

export type SponsorState = 'none' | 'active' | 'grace' | 'expired' | 'invalid';

export interface SponsorStatus {
  state: SponsorState;
  /** True with a valid token (or in the grace period): no note limit. */
  unlimited: boolean;
  plan: string | null;
  plan_label: string | null;
  /** The GitHub user name the token was made for. */
  licensed_to: string | null;
  /** Unix seconds; null for a lifetime token. */
  expires_at: number | null;
  days_left: number | null;
  /** The token is renewed by the token page (monthly sponsors, friends, contributors). */
  renews: boolean;
  /** A token that is not renewed ends within 30 days. */
  ends_soon: boolean;
  grace_days: number;
  problem: string | null;
  token_source: 'file' | 'env' | null;
  note_count: number;
  /** null when unlimited. */
  note_limit: number | null;
  /** The limit of this database on the free plan (also shown to sponsors, for information). */
  free_limit: number;
  base_free_limit: number;
  grandfathered_notes: number;
  starter_notes: number;
  remaining: number | null;
  limit_reached: boolean;
  sponsor_page: string;
  token_page: string | null;
  auto_refresh: boolean;
  last_refresh: { at: number | null; result: 'ok' | 'denied' | 'unreachable' | null } | null;
}

/** Window event a 402 `note_limit` answer raises; the dialog in App listens to it. */
export const NOTE_LIMIT_EVENT = 'bublex:note-limit';
export interface NoteLimitDetail {
  detail: string;
  count: number;
  limit: number;
}

/** True for the answer of a request that would add a note beyond the free limit (402 `note_limit`). */
export function isNoteLimitError(error: unknown): boolean {
  const response = (error as { response?: { status?: number; data?: { error?: unknown } } })?.response;
  return response?.status === 402 && response.data?.error === 'note_limit';
}

export const getSponsorStatus = async (): Promise<SponsorStatus> => (await apiClient.get('/sponsor')).data;

export const saveSponsorToken = async (token: string): Promise<SponsorStatus> =>
  (await apiClient.put('/sponsor/token', { token })).data;

export const removeSponsorToken = async (): Promise<SponsorStatus> => (await apiClient.delete('/sponsor/token')).data;

export const setSponsorAutoRefresh = async (enabled: boolean): Promise<SponsorStatus> =>
  (await apiClient.put('/sponsor/settings', { auto_refresh: enabled })).data;

export const refreshSponsorToken = async (): Promise<SponsorStatus & { refresh: { attempted: boolean; result?: string; reason?: string } }> =>
  (await apiClient.post('/sponsor/refresh')).data;
