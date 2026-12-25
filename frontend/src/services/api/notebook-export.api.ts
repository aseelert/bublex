/** Notes and accounts to NotebookLM (feature flag `notebook_export`). */
import { apiClient } from './client';
import { parseContentDisposition } from '../../utils/accountExport/files';
import { readBlobError } from './account-export.api';

export interface NotebookState { client_id: string; signed_in: boolean; waiting: boolean; problem: string; last_notebook: string | null }
export interface Notebook { id: string; name: string }
export interface NotebookWhat { account_id?: number; note_id?: number; exclude?: number[]; notebook?: string; again?: boolean }
export interface NotebookPreview {
  name: string;
  confirm: string;
  sensitive_left_out: number;
  archived_left_out: number;
  notes: { id: number; title: string; sent: boolean }[];
  sources: { title: string; bytes: number; text: string }[];
}

const SLOW = { timeout: 300_000 };
export const getNotebookState = async (): Promise<NotebookState> => (await apiClient.get('/notebook')).data;
export const startGoogleSignIn = async (client_id: string, client_secret: string): Promise<{ url: string }> => (await apiClient.post('/notebook/sign-in', { client_id, client_secret })).data;
export const signOutGoogle = async (): Promise<void> => { await apiClient.delete('/notebook/sign-in'); };
export const getNotebooks = async (): Promise<Notebook[]> => (await apiClient.get('/notebook/notebooks', SLOW)).data;
export const createNotebook = async (name: string): Promise<Notebook> => (await apiClient.post('/notebook/notebooks', { name }, SLOW)).data;
export const previewNotebook = async (what: NotebookWhat, signal?: AbortSignal): Promise<NotebookPreview> => (await apiClient.post('/notebook/preview', what, { signal })).data;
export const sendToNotebook = async (what: NotebookWhat & { confirm: string }): Promise<{ sent: string[]; notes: number }> => (await apiClient.post('/notebook/send', what, SLOW)).data;
export const getNotebookFile = async (what: NotebookWhat): Promise<{ blob: Blob; filename: string }> => {
  try {
    const response = await apiClient.post('/notebook/file', what, { responseType: 'blob' });
    return { blob: response.data as Blob, filename: parseContentDisposition(response.headers?.['content-disposition']) ?? 'notes.md' };
  } catch (error) {
    return readBlobError(error);
  }
};
