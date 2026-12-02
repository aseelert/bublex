import { useState, type ReactNode } from 'react';
import { Folder, FolderPlus, X } from 'lucide-react';
import { DirectoryPicker } from '../common/DirectoryPicker';

export interface FolderEntry {
  path: string;
  /** Only for fields that map a folder to an account (document folders). */
  account?: string;
}

/** "~/Box/Customers/Acme" -> "Acme" (the chip text); the full path is the tooltip. */
export const folderLabel = (path: string): string => {
  const parts = path.replace(/[\\/]+$/, '').split(/[\\/]/).filter(Boolean);
  return parts[parts.length - 1] ?? path;
};

/** Adds a folder once: the same path (ignoring a trailing slash) is not added twice. */
export function addFolder(entries: FolderEntry[], path: string, single = false): FolderEntry[] {
  const clean = path.trim().replace(/(.)[\\/]+$/, '$1');
  if (!clean) return entries;
  if (single) return [{ path: clean }];
  if (entries.some((e) => e.path.replace(/(.)[\\/]+$/, '$1') === clean)) return entries;
  return [...entries, { path: clean }];
}

/**
 * Folders as chips (tags) instead of a text box: each chip is one folder with an x to remove it, "Choose folder…" opens a
 * folder browser, and a small field takes a typed or pasted path (Enter adds it). With `withAccount` every chip also has a
 * small account field (document folders: "path | account"). `missing` marks chips whose folder was not found on this computer.
 */
export default function FolderChips({ label, hint, entries, onChange, withAccount = false, single = false, missing = [], accountListId, pickerTitle }: {
  label: string;
  hint?: ReactNode;
  entries: FolderEntry[];
  onChange: (entries: FolderEntry[]) => void;
  withAccount?: boolean;
  /** One folder at most (the main wiki folder): choosing another replaces it. */
  single?: boolean;
  missing?: string[];
  accountListId?: string;
  pickerTitle?: string;
}) {
  const [picking, setPicking] = useState(false);
  const [typed, setTyped] = useState('');
  const add = (path: string) => onChange(addFolder(entries, path, single));
  const remove = (path: string) => onChange(entries.filter((e) => e.path !== path));
  const setAccount = (path: string, account: string) =>
    onChange(entries.map((e) => (e.path === path ? (account ? { path, account } : { path }) : e)));
  const commitTyped = () => {
    if (typed.trim()) add(typed);
    setTyped('');
  };
  return (
    <div>
      <span className="block text-sm font-medium text-apple-gray-700 mb-1">{label}</span>
      <div className="flex flex-wrap items-center gap-2 rounded-lg border border-apple-gray-300 bg-surface p-2 min-h-[44px]">
        {entries.map((e) => {
          const gone = missing.includes(e.path);
          return (
            <span key={e.path} data-testid="folder-chip"
              className={`inline-flex items-center gap-1.5 rounded-full border pl-2.5 pr-1 py-1 text-sm ${gone ? 'border-amber-300 bg-amber-50 text-amber-800' : 'border-apple-gray-200 bg-apple-gray-50 text-apple-gray-800'}`}>
              <Folder className="w-3.5 h-3.5 flex-shrink-0 text-apple-gray-400" />
              <span title={e.path} className="max-w-[16rem] truncate">{folderLabel(e.path)}</span>
              {gone && <span className="text-xs">not found</span>}
              {withAccount && (
                <input aria-label={`Account for ${folderLabel(e.path)}`} list={accountListId} placeholder="account (optional)" value={e.account ?? ''}
                  onChange={(ev) => setAccount(e.path, ev.target.value)}
                  className="w-36 rounded border border-apple-gray-200 bg-surface px-1.5 py-0.5 text-xs" />
              )}
              <button type="button" onClick={() => remove(e.path)} aria-label={`Remove ${e.path}`}
                className="rounded-full p-0.5 text-apple-gray-400 hover:bg-apple-gray-200 hover:text-apple-gray-700"><X className="w-3.5 h-3.5" /></button>
            </span>
          );
        })}
        <input aria-label={`${label}: type or paste a path`} value={typed} onChange={(e) => setTyped(e.target.value)} spellCheck={false}
          placeholder={entries.length ? 'add a path…' : 'type or paste a path, or choose a folder'}
          onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); commitTyped(); } }} onBlur={commitTyped}
          className="min-w-[10rem] flex-1 bg-transparent px-1 py-1 text-sm outline-none font-mono" />
        <button type="button" onClick={() => setPicking(true)}
          className="inline-flex items-center gap-1.5 rounded-lg bg-apple-gray-100 px-2.5 py-1.5 text-sm font-medium text-apple-gray-800 hover:bg-apple-gray-200">
          <FolderPlus className="w-4 h-4" /> {single && entries.length ? 'Change folder…' : 'Choose folder…'}
        </button>
      </div>
      {missing.map((p) => <span key={p} className="block mt-1 text-xs text-amber-700">Folder not found on this computer: {p}</span>)}
      {hint && <span className="block mt-1 text-xs text-apple-gray-500">{hint}</span>}
      {picking && (
        <DirectoryPicker currentPath={entries[entries.length - 1]?.path.startsWith('/') ? entries[entries.length - 1].path : ''} title={pickerTitle ?? 'Choose a folder'}
          showFiles={false} onSelect={add} onClose={() => setPicking(false)} />
      )}
    </div>
  );
}
