import { useState } from 'react';
import { ArrowUpRight, Check, Copy, PenLine } from 'lucide-react';
import type { WikiPage } from '../../services/api';
import { copyText } from '../../utils/clipboard';

/** Opens Obsidian's own window for choosing and adding vaults. */
const CHOOSE_VAULT_URL = 'obsidian://choose-vault';

/**
 * "Open in Obsidian" for a page inside a vault. Obsidian only opens notes of vaults in its own list and answers
 * "Vault not found" for any other, so for a vault it does not know this offers the way to add it instead.
 */
export default function ObsidianLink({ page }: { page: WikiPage }) {
  const [copied, setCopied] = useState(false);
  if (!page.obsidian_url) return null;

  if (page.obsidian_vault_known !== false) {
    return (
      <a href={page.obsidian_url} className="bx-wiki-acct bx-wiki-open" title="Open this page in Obsidian to edit it. Bublex itself only reads the file.">
        <PenLine className="w-4 h-4" /> Open in Obsidian <ArrowUpRight className="w-3.5 h-3.5" />
      </a>
    );
  }

  const copy = async () => {
    if (!page.obsidian_vault || !(await copyText(page.obsidian_vault))) return;
    setCopied(true);
    window.setTimeout(() => setCopied(false), 2000);
  };

  return (
    <>
      <a href={CHOOSE_VAULT_URL} className="bx-wiki-acct bx-wiki-open" title="Obsidian does not know this vault yet. This opens Obsidian's list of vaults, where you add it once.">
        <PenLine className="w-4 h-4" /> Add vault to Obsidian <ArrowUpRight className="w-3.5 h-3.5" />
      </a>
      <div className="bx-wiki-hint" role="note">
        <p>Obsidian does not know this vault yet. Add it once, then this page opens in Obsidian:</p>
        <ol>
          <li>Click <b>Add vault to Obsidian</b>. Obsidian shows its list of vaults.</li>
          <li>Next to <b>Open folder as vault</b>, click <b>Open</b>.</li>
          <li>
            Choose this folder:{' '}
            <span className="bx-wiki-vault">
              <code>{page.obsidian_vault}</code>
              <button type="button" onClick={copy} aria-label="Copy the folder path">
                {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />} {copied ? 'Copied' : 'Copy'}
              </button>
            </span>
          </li>
        </ol>
      </div>
    </>
  );
}
