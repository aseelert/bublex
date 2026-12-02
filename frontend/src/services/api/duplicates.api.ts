/**
 * Duplicates API (BL-019)
 * Read-only check before creating a note, person, customer contact or opportunity.
 */
import { apiClient } from './client';

export type DuplicateKind = 'note' | 'person' | 'customer' | 'opportunity';

export interface DuplicateMatch {
  id: number;
  /** Person / customer name. */
  name?: string;
  /** Note / opportunity title. */
  title?: string;
  email?: string | null;
  link?: string;
  account_id?: number;
  account_name?: string | null;
  is_sensitive?: boolean;
  /** Why it matched, e.g. "same name", "same link", "very similar text". */
  reason: string;
  /** Note similarity (0..1). */
  score?: number | null;
}

export interface DuplicateCheckRequest {
  kind: DuplicateKind;
  account_id?: number;
  name?: string;
  email?: string;
  title?: string;
  content?: string;
  link?: string;
  /** Record being edited; never reported as its own duplicate. */
  exclude_id?: number;
}

export interface DuplicateCheckResponse {
  kind: DuplicateKind;
  /** false when the "Duplicate warnings" feature flag is off. */
  enabled: boolean;
  matches: DuplicateMatch[];
  /** Notes only: false means the embedding model was unreachable and only exact matches were checked. */
  semantic?: boolean | null;
}

export const checkDuplicates = async (request: DuplicateCheckRequest): Promise<DuplicateCheckResponse> => {
  const response = await apiClient.post('/duplicates/check', request);
  return response.data;
};
