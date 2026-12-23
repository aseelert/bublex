/** Share files: groups, accounts, people and customer contacts (POST /api/share/...). Mirrors backend/app/services/share_service.py. */

export type ShareKind = 'groups' | 'accounts' | 'people' | 'customers';
export type ShareAction = 'use' | 'create' | 'skip';
/** A link end: "a1" is a record of the file, a number a record that already exists here. */
export type ShareLinkTarget = string | number;

export interface ShareExportRequest extends Partial<Record<ShareKind, 'all' | number[]>> {
  include_linked: boolean;
  include_personal: boolean;
  full: boolean;
  include_sensitive: boolean;
  include_attachments: boolean;
  passphrase?: string;
}

export interface ShareExportSummary {
  counts: Record<ShareKind, number>;
  content: { notes: number; sensitive_notes: number; activities: number; size_mb: number } | null;
  warnings: string[];
}

export interface ShareCandidate {
  id: number;
  name: string;
  detail: string | null;
  reason: string;
  archived: boolean;
}

export interface ShareRecord {
  ref: string;
  kind: ShareKind;
  name: string;
  detail: string | null;
  action: ShareAction;
  proposed_action: ShareAction;
  target: { id: number; name: string } | null;
  new_name: string | null;
  fills: string[];
  candidates: ShareCandidate[];
  links: Array<{ ref?: string; id?: number; name: string }>;
}

export type ShareActionCounts = Record<ShareKind, Record<ShareAction, number>>;

export interface ShareImportPreview {
  file: { exported_at: string | null; full: boolean; contains_sensitive: boolean; export_warnings: string[] };
  records: ShareRecord[];
  summary: ShareActionCounts;
  new_roles: string[];
  content: Record<string, { new: number; existing: number }> | null;
  warnings: string[];
  blockers: string[];
}

export interface ShareImportOptions {
  decisions: Record<string, { action: ShareAction; id?: number }>;
  links: Record<string, ShareLinkTarget[]>;
  fill_empty: boolean;
  content: boolean;
}

export interface ShareImportResult {
  summary: ShareActionCounts;
  links_added: Record<'accounts' | 'people' | 'customers', number>;
  new_roles: string[];
  content: Array<{ account_id: number; account_name: string; created: Record<string, number>; linkedin: number }> | null;
  warnings: string[];
}
