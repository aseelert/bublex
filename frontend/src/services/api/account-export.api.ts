/**
 * Account export / import API (issue #113, feature flag account_export_import).
 * Export returns a file (Blob); preview and import upload the file as multipart form data.
 * Passphrases travel in the request only and are never stored by the client.
 */
import axios from 'axios';
import { apiClient } from './client';
import type {
  AccountExportFile,
  AccountExportRequest,
  AccountImportOptions,
  AccountImportPreview,
  AccountImportResult,
} from '../../types';
import { fallbackExportName, messageFromErrorBody, parseContentDisposition } from '../../utils/accountExport/files';

/** With responseType "blob" an error body is a Blob too: turn it back into the JSON the error handler expects. */
export async function readBlobError(error: unknown): Promise<never> {
  if (axios.isAxiosError(error) && error.response?.data instanceof Blob) {
    const text = await error.response.data.text();
    const message = messageFromErrorBody(text);
    error.response.data = message ? { message } : {};
  }
  throw error;
}

export const exportAccount = async (
  accountId: number,
  request: AccountExportRequest,
  accountName = 'account'
): Promise<AccountExportFile> => {
  try {
    const response = await apiClient.post(`/accounts/${accountId}/export`, request, {
      responseType: 'blob',
      timeout: 10 * 60 * 1000,
    });
    const filename =
      parseContentDisposition(response.headers?.['content-disposition']) ?? fallbackExportName(accountName, request.encrypt);
    return { blob: response.data as Blob, filename };
  } catch (error) {
    return readBlobError(error);
  }
};

function importForm(file: File, options: AccountImportOptions, passphrase?: string): FormData {
  const form = new FormData();
  form.append('file', file, file.name);
  form.append('options', JSON.stringify(options));
  if (passphrase) form.append('passphrase', passphrase);
  return form;
}

/** Reads the file and reports what an import would do. Writes nothing. */
export const previewAccountImport = async (
  file: File,
  options: AccountImportOptions,
  passphrase?: string,
  signal?: AbortSignal
): Promise<AccountImportPreview> => {
  const response = await apiClient.post('/accounts/import/preview', importForm(file, options, passphrase), {
    headers: { 'Content-Type': 'multipart/form-data' },
    timeout: 5 * 60 * 1000,
    signal,
  });
  return response.data;
};

export const importAccount = async (
  file: File,
  options: AccountImportOptions,
  passphrase?: string
): Promise<AccountImportResult> => {
  const response = await apiClient.post('/accounts/import', importForm(file, options, passphrase), {
    headers: { 'Content-Type': 'multipart/form-data' },
    timeout: 30 * 60 * 1000,
  });
  return response.data;
};
