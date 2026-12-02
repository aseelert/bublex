/**
 * Per-account export and import (issue #113).
 * Mirrors backend/app/schemas/account_export.py and the REST contract of /api/accounts/{id}/export
 * and /api/accounts/import. Keep in sync with the backend.
 */

/** Sections the user can pick. Account metadata is always included and is not a section. */
export type ExportSection =
  | 'people'
  | 'customers'
  | 'notes'
  | 'attachments'
  | 'note_versions'
  | 'note_links'
  | 'activities'
  | 'recurring'
  | 'opportunities'
  | 'tags'
  | 'clusters';

export interface AccountExportRequest {
  sections: ExportSection[];
  include_sensitive: boolean;
  include_attachments: boolean;
  max_attachment_mb: number;
  encrypt: boolean;
  passphrase: string | null;
}

/** The downloaded file: the bytes plus the name the server chose. */
export interface AccountExportFile {
  blob: Blob;
  filename: string;
}

export type ImportMode = 'merge' | 'replace' | 'new';
export type PeoplePolicy = 'match_or_create' | 'match_only';
export type CustomersPolicy = 'match_or_create' | 'match_only' | 'skip';

export interface AccountImportOptions {
  mode: ImportMode;
  sections: ExportSection[];
  target_account_id: number | null;
  people: PeoplePolicy;
  customers: CustomersPolicy;
  allow_reimport: boolean;
}

export interface BundleImportRecord {
  imported_at: string;
  mode: ImportMode | string;
  account_id: number | null;
}

export interface BundleInfo {
  bundle_id: string;
  schema_version: number | string;
  exported_at: string;
  source?: string | null;
  account_name: string;
  sections: string[];
  already_imported: BundleImportRecord[];
}

export interface ImportTarget {
  mode: ImportMode;
  account_id: number | null;
  account_name: string | null;
}

export interface SectionCounts {
  total: number;
  new: number;
  existing: number;
  redacted: number;
}

export type MatchAction = 'match' | 'create' | 'skip';

export interface PersonMatchRow {
  name: string;
  role?: string | null;
  match: { id: number; name: string } | null;
  action: MatchAction;
}

export interface CustomerMatchRow {
  name: string;
  email?: string | null;
  match: { id: number; name: string } | null;
  action: MatchAction;
}

export interface AccountImportPreview {
  bundle: BundleInfo;
  target: ImportTarget;
  sections: Partial<Record<ExportSection, SectionCounts>>;
  people: PersonMatchRow[];
  customers: CustomerMatchRow[];
  warnings: string[];
  blockers: string[];
}

export interface AccountImportResult {
  import_id: number;
  account_id: number;
  account_name: string;
  mode: ImportMode;
  created: Record<string, number>;
  skipped_existing: Record<string, number>;
  archived_by_replace: Record<string, number>;
  warnings: string[];
  reindex_queued: number;
  audit_note_id: number | null;
}
