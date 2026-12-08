/**
 * Webhooks API
 * Outgoing webhooks (feature flag `webhooks`): URLs Bublex calls when a note is created, an activity is
 * completed or an opportunity changes stage. The signing secret is returned once, on create and rotate.
 */
import { apiClient } from './client';

export interface WebhookEventInfo {
  key: string;
  label: string;
}

export interface WebhookDelivery {
  event: string;
  at: string;
  ok: boolean;
  status: number | null;
  error: string | null;
  attempts: number;
}

export interface Webhook {
  id: string;
  name: string;
  url: string;
  events: string[];
  enabled: boolean;
  created_at?: string;
  secret_set: boolean;
  last_delivery?: WebhookDelivery | null;
  /** true when the address is on the internet (not this computer or the local network). */
  external: boolean | null;
  warning?: string | null;
}

export interface WebhookList {
  enabled: boolean;
  events: WebhookEventInfo[];
  webhooks: Webhook[];
}

export interface WebhookInput {
  name: string;
  url: string;
  events: string[];
  enabled?: boolean;
}

export const listWebhooks = async (): Promise<WebhookList> => (await apiClient.get('/webhooks')).data;

export const createWebhook = async (body: WebhookInput): Promise<{ webhook: Webhook; secret: string }> =>
  (await apiClient.post('/webhooks', body)).data;

export const updateWebhook = async (id: string, body: Partial<WebhookInput>): Promise<Webhook> =>
  (await apiClient.put(`/webhooks/${id}`, body)).data;

export const deleteWebhook = async (id: string): Promise<void> => {
  await apiClient.delete(`/webhooks/${id}`);
};

export const rotateWebhookSecret = async (id: string): Promise<{ secret: string }> =>
  (await apiClient.post(`/webhooks/${id}/rotate-secret`)).data;

/** Sends a `webhook.test` event now (one attempt) and returns what happened. */
export const testWebhook = async (id: string): Promise<WebhookDelivery> => (await apiClient.post(`/webhooks/${id}/test`)).data;

/** Text of the delivery result for the list ("200 OK", "HTTP 500 after 3 tries", ...). */
export function describeDelivery(d?: WebhookDelivery | null): string {
  if (!d) return 'Not sent yet';
  if (d.ok) return `Delivered (HTTP ${d.status})`;
  const tries = d.attempts > 1 ? ` after ${d.attempts} tries` : '';
  return `Failed${tries}: ${d.error ?? 'unknown error'}`;
}
