/** Review deck (feature flag `review_deck`): the lines of a customer review and the PowerPoint file made from them. */
import { apiClient } from './client';
import { parseContentDisposition } from '../../utils/accountExport/files';
import { readBlobError } from './account-export.api';

export type DeckInclude = 'internal_notes' | 'goals' | 'stages' | 'amounts';

export interface DeckLine { id: string; text: string }
export interface DeckSection { key: string; title: string; lines: DeckLine[]; left_out: number }
export interface DeckContent {
  account: { id: number; name: string };
  title: string;
  subtitle: string;
  since: string;
  until: string;
  sections: DeckSection[];
  filename: string;
}
export interface DeckOptions { since: string; until: string; include: DeckInclude[] }

export const getReviewDeck = async (accountId: number, options: DeckOptions, signal?: AbortSignal): Promise<DeckContent> => {
  const params = new URLSearchParams({ since: options.since, until: options.until });
  options.include.forEach((key) => params.append('include', key));
  return (await apiClient.get(`/accounts/${accountId}/review-deck`, { params, signal })).data;
};

export const createReviewDeck = async (
  accountId: number,
  body: DeckOptions & { keep: string[]; title: string },
): Promise<{ blob: Blob; filename: string }> => {
  try {
    const response = await apiClient.post(`/accounts/${accountId}/review-deck`, body, { responseType: 'blob' });
    return { blob: response.data as Blob, filename: parseContentDisposition(response.headers?.['content-disposition']) ?? 'review.pptx' };
  } catch (error) {
    return readBlobError(error);
  }
};
