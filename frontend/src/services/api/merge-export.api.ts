/**
 * Merge duplicates, CSV import wizard and data export (G7/G8).
 * Backend: app/api/merge.py, app/api/import_api.py, app/api/data_export.py.
 */
import { apiClient } from './client';

export type MergeKind = 'person' | 'customer' | 'account';
export type MergeOriginals = 'archive' | 'delete' | 'keep';

export interface MergeCandidateGroup {
  reason: string;
  records: Array<{ id: number; name: string; email?: string | null; title?: string | null }>;
}

export interface MergeResult {
  kind: MergeKind;
  target: { id: number; name: string };
  sources: Array<{ id: number; name: string }>;
  originals: MergeOriginals;
  /** What moved (or would move with dry_run), e.g. notes, activities, opportunities, team. */
  moved: Record<string, number>;
  dry_run: boolean;
  reversible: string | null;
}

export const getMergeCandidates = async (kind: MergeKind, includePrivate = false): Promise<MergeCandidateGroup[]> => {
  const response = await apiClient.get('/merge/candidates', { params: { kind, include_private: includePrivate } });
  return response.data.groups;
};

export const mergeRecords = async (
  kind: MergeKind,
  request: { target_id: number; source_ids: number[]; originals?: MergeOriginals; dry_run?: boolean }
): Promise<MergeResult> => {
  const response = await apiClient.post(`/merge/${kind}`, request);
  return response.data;
};

export interface CsvMapping {
  account: string | null;
  region?: string | null;
  city?: string | null;
  address?: string | null;
  /** CSV column -> role name. */
  people: Record<string, string>;
}

export interface CsvPreview {
  headers: string[];
  delimiter: string;
  row_count: number;
  sample: Array<Record<string, string>>;
  suggested: CsvMapping;
}

export interface CsvImportStats {
  rows: number;
  skipped_rows: number;
  accounts_created: number;
  accounts_updated: number;
  persons_created: number;
  persons_updated: number;
  dry_run: boolean;
}

export const previewCsvImport = async (file: File): Promise<CsvPreview> => {
  const form = new FormData();
  form.append('file', file, file.name);
  const response = await apiClient.post('/import/csv/preview', form, { headers: { 'Content-Type': 'multipart/form-data' } });
  return response.data;
};

export const importCsvMapped = async (file: File, mapping: CsvMapping, delimiter: string, dryRun: boolean): Promise<CsvImportStats> => {
  const form = new FormData();
  form.append('file', file, file.name);
  form.append('mapping', JSON.stringify(mapping));
  form.append('delimiter', delimiter);
  form.append('dry_run', String(dryRun));
  const response = await apiClient.post('/import/csv/mapped', form, { headers: { 'Content-Type': 'multipart/form-data' } });
  return response.data.statistics;
};

export type ExportKind = 'notes' | 'accounts';
export type ExportFormat = 'csv' | 'json' | 'md';

/** Downloads notes or accounts; sensitive notes arrive as placeholders only. */
export const exportData = async (
  kind: ExportKind,
  format: ExportFormat,
  options: { account_id?: number; include_archived?: boolean; include_private?: boolean } = {}
): Promise<{ blob: Blob; filename: string; count: number }> => {
  const response = await apiClient.get(`/export/${kind}`, { params: { format, ...options }, responseType: 'blob' });
  const disposition: string = response.headers?.['content-disposition'] ?? '';
  const filename = /filename="([^"]+)"/.exec(disposition)?.[1] ?? `bublex-${kind}.${format}`;
  return { blob: response.data as Blob, filename, count: Number(response.headers?.['x-export-count'] ?? 0) };
};
