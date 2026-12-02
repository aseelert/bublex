import type { DocumentFolder, DocumentsSyncReport, PersonalSourcesStatus } from '../../services/api';

/** Document folders as editable text: "path | account" per line, the account optional, and back. */
export const foldersToText = (folders: DocumentFolder[]) =>
  folders.map((f) => (f.account ? `${f.path} | ${f.account}` : f.path)).join('\n');

export const textToFolders = (text: string): DocumentFolder[] =>
  text.split('\n').map((l) => l.split('|').map((x) => x.trim())).filter((p) => p[0])
    .map(([path, account]) => (account ? { path, account } : { path }));

/** "12 files indexed · all searchable by meaning · updated 2026-10-16 08:30", or what is missing. */
export function documentsStatusText(st?: PersonalSourcesStatus['documents']): string {
  if (!st || st.folders === 0) return 'no folders';
  if (!st.updated_at) return 'not indexed yet: run Sync now';
  const search = st.embedded === undefined ? '' : st.embedded === st.indexed ? ' · all searchable by meaning' : ` · ${st.embedded} searchable by meaning`;
  return `${st.indexed} files indexed${search} · updated ${st.updated_at.slice(0, 16).replace('T', ' ')}`;
}

/** The configured folders that do not exist on this computer (status.documents.found[i] is false). */
export function missingFolders(folders: DocumentFolder[], found: boolean[] = []): string[] {
  return folders.filter((_, i) => found[i] === false).map((f) => f.path);
}

/** Lines for the sync report: counts first, then the folders and subfolders that need attention. */
export function documentsReportLines(r: DocumentsSyncReport): { text: string; warn: boolean }[] {
  const counts = [
    `${r.files} files`, `${r.read} read`, `${r.unchanged} unchanged`,
    r.cloud_only ? `${r.cloud_only} online-only (skipped)` : '',
    r.too_large ? `${r.too_large} too large` : '',
    r.unreadable ? `${r.unreadable} unreadable` : '',
    r.embedded ? `${r.embedded} added to the search index (${r.passages ?? 0} passages)` : '',
    r.removed ? `${r.removed} removed from the search index` : '',
  ].filter(Boolean).join(' · ');
  const lines = [{ text: `Documents: ${counts}`, warn: false }];
  if (r.missing_folders.length) lines.push({ text: `Folder not found: ${r.missing_folders.join('; ')}`, warn: true });
  if (r.no_account.length) lines.push({ text: `No matching account for: ${r.no_account.join('; ')}`, warn: true });
  if (r.embed_errors) {
    lines.push({ text: `${r.embed_errors} not yet searchable by meaning (is Ollama running?); tried again next sync`, warn: true });
  }
  return lines;
}
