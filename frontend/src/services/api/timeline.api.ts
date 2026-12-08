/** Timeline of an account, customer or person: GET /{accounts|customers|persons}/{id}/timeline. Read-only. */
import { apiClient } from './client';

export type TimelineType = 'note' | 'email' | 'activity' | 'opportunity' | 'file' | 'linkedin';

export interface TimelineItem {
  key: string;
  type: TimelineType;
  event: string;
  ref_id: number;
  /** Notes, e-mails and files: the note to open. */
  note_id?: number;
  title: string;
  date: string | null;
  detail: string | null;
}

export interface TimelinePage {
  subject: { kind: 'account' | 'customer' | 'person'; id: number };
  items: TimelineItem[];
  total: number;
  has_more: boolean;
  next_cursor: string | null;
}

export const getTimeline = async (
  kind: 'accounts' | 'customers' | 'persons',
  id: number,
  params: { types?: TimelineType[]; since?: string; limit?: number; cursor?: string | null } = {},
): Promise<TimelinePage> => {
  const response = await apiClient.get(`/${kind}/${id}/timeline`, {
    params: {
      types: params.types?.length ? params.types.join(',') : undefined,
      since: params.since,
      limit: params.limit ?? 30,
      cursor: params.cursor ?? undefined,
    },
  });
  return response.data;
};
