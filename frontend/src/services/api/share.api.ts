/**
 * Share files: groups, accounts, people and customer contacts for a colleague, or everything of the chosen accounts.
 * Export returns a file; preview and import upload it. Passphrases travel in the request only.
 */
import { apiClient } from './client';
import { readBlobError } from './account-export.api';
import type { ShareExportRequest, ShareExportSummary, ShareImportOptions, ShareImportPreview, ShareImportResult } from '../../types';
import { parseContentDisposition } from '../../utils/accountExport/files';

export const previewShareExport = async (request: ShareExportRequest, signal?: AbortSignal): Promise<ShareExportSummary> =>
  (await apiClient.post('/share/export/preview', request, { signal })).data;

export const exportShare = async (request: ShareExportRequest): Promise<{ blob: Blob; filename: string }> => {
  try {
    const response = await apiClient.post('/share/export', request, { responseType: 'blob', timeout: 10 * 60 * 1000 });
    const fallback = `bublex-share.bublex-share${request.passphrase ? '.enc' : ''}`;
    return { blob: response.data as Blob, filename: parseContentDisposition(response.headers?.['content-disposition']) ?? fallback };
  } catch (error) {
    return readBlobError(error);
  }
};

function upload<T>(path: string, file: File, options: ShareImportOptions, passphrase: string, minutes: number): Promise<T> {
  const form = new FormData();
  form.append('file', file, file.name);
  form.append('options', JSON.stringify(options));
  if (passphrase) form.append('passphrase', passphrase);
  return apiClient
    .post(path, form, { headers: { 'Content-Type': 'multipart/form-data' }, timeout: minutes * 60 * 1000 })
    .then((response) => response.data);
}

/** What an import would do with every record. Writes nothing. */
export const previewShareImport = (file: File, options: ShareImportOptions, passphrase = ''): Promise<ShareImportPreview> =>
  upload('/share/import/preview', file, options, passphrase, 5);

export const importShare = (file: File, options: ShareImportOptions, passphrase = ''): Promise<ShareImportResult> =>
  upload('/share/import', file, options, passphrase, 30);
