/** Pages of Confluence and SharePoint for a search (feature flag `company_search`). */
import { apiClient } from './client';

export interface CompanyPage {
  source: 'Confluence' | 'SharePoint';
  title: string;
  url: string;
  excerpt: string;
  changed: string | null;
  place: string | null;
}
export interface CompanySearchResult {
  query: string;
  pages: CompanyPage[];
  sources: { name: string; connected: boolean; count: number; error: string | null }[];
}
export interface CompanySearchState {
  confluence: { address: string; email: string; connected: boolean };
  sharepoint: boolean;
}

const SLOW = { timeout: 120_000 };
export const getCompanySearch = async (): Promise<CompanySearchState> => (await apiClient.get('/company-search')).data;
export const connectConfluence = async (body: { address: string; email: string; token: string }): Promise<CompanySearchState> =>
  (await apiClient.put('/company-search/confluence', body, SLOW)).data;
export const disconnectConfluence = async (): Promise<void> => { await apiClient.delete('/company-search/confluence'); };
export const searchCompanyPages = async (query: string): Promise<CompanySearchResult> => (await apiClient.post('/company-search/search', { query }, SLOW)).data;
