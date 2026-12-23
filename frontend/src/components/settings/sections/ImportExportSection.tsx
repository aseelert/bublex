import { useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowUpRight, Linkedin, PackageOpen, ShieldCheck } from 'lucide-react';
import type { Account } from '../../../types';
import { useFeatureFlags } from '../../../hooks/useFeatureFlags';
import { setFeatureFlag } from '../../../services/api';
import { ImportPanel, useAccountExportEnabled } from '../../account-export';
import { ShareExportCard } from './ShareExportCard';
import { ShareImportCard } from './ShareImportCard';
import { SectionHeader } from './SectionHeader';
import BxSelect from '../../common/BxSelect';
import { CsvImportWizardCard, ExportDataCard, MergeDuplicatesCard } from './DataToolsCards';
import { MarkdownImportCard } from './MarkdownImportCard';

interface ImportExportSectionProps {
  accounts: Account[];
  onOpenAdmin: () => void;
}

/**
 * Settings > Import / Export: bring an account file in (any target) and a pointer to the account page for
 * the export. Holds the hint while the feature flag account_export_import is off.
 */
export function ImportExportSection({ accounts, onOpenAdmin }: ImportExportSectionProps) {
  const enabled = useAccountExportEnabled();
  const [exportAccountId, setExportAccountId] = useState<number | ''>('');
  const linkedInEnabled = useFeatureFlags()('linkedin_outreach');
  const [linkedInBusy, setLinkedInBusy] = useState(false);

  const toggleLinkedIn = async () => {
    setLinkedInBusy(true);
    try {
      await setFeatureFlag('linkedin_outreach', !linkedInEnabled);
      window.dispatchEvent(new CustomEvent('feature-flags-changed'));
    } catch (error) {
      console.error('Failed to change the LinkedIn setting:', error);
    } finally {
      setLinkedInBusy(false);
    }
  };

  return (
    <div className="space-y-6 bz-impexp">
      <SectionHeader
        title="Import / Export"
        description="Bring notes, accounts and people in, take them out as files, share them with a colleague, or hand over one account."
        badge={enabled !== null ? <span className={`bz-status ${enabled ? '' : 'bz-status-off'}`}>● Account export {enabled ? 'on' : 'off'}</span> : undefined}
      />

      <div className="bg-surface rounded-xl shadow-sm border border-apple-gray-200 p-5 bz-card">
        <div className="flex items-center justify-between gap-4 bz-srow">
          <div className="flex items-start gap-3">
            <Linkedin className="w-5 h-5 mt-0.5 text-apple-gray-500 flex-shrink-0" />
            <div>
              <p className="text-sm font-medium text-apple-gray-700">LinkedIn outreach</p>
              <p className="text-xs text-apple-gray-500">
                Shows the LinkedIn link in the top menu, the outreach button on accounts and the LinkedIn tab in Settings.
              </p>
            </div>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={linkedInEnabled}
            aria-label="LinkedIn outreach"
            disabled={linkedInBusy}
            onClick={toggleLinkedIn}
            className={`relative inline-flex h-6 w-11 flex-shrink-0 items-center rounded-full transition-colors disabled:opacity-50 ${linkedInEnabled ? 'bg-apple-blue-600' : 'bg-apple-gray-300'}`}
          >
            <span className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${linkedInEnabled ? 'translate-x-6' : 'translate-x-1'}`} />
          </button>
        </div>
      </div>

      <ShareExportCard fullEnabled={!!enabled} />
      <ShareImportCard />
      <ExportDataCard />
      <MarkdownImportCard accounts={accounts} />
      <CsvImportWizardCard />
      <MergeDuplicatesCard />

      {enabled === false && (
        <div className="bg-surface rounded-xl shadow-sm border border-apple-gray-200 p-5 flex flex-wrap items-center gap-3 bz-card">
          <ShieldCheck className="w-5 h-5 text-apple-gray-400 flex-shrink-0" />
          <p className="flex-1 min-w-[16rem] text-sm text-apple-gray-700">
            Account export and import is switched off. An administrator can turn it on under <strong>Settings &gt; Admin &gt; Features</strong>{' '}
            (&quot;Account export and import&quot;).
          </p>
          <button
            type="button"
            onClick={onOpenAdmin}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-apple-gray-100 text-apple-gray-700 text-sm font-medium hover:bg-apple-gray-200 transition-colors"
          >
            Open Admin
          </button>
        </div>
      )}

      {enabled && (
        <>
          <div className="bg-surface rounded-xl shadow-sm border border-apple-gray-200 p-5 bz-card">
            <h3 id="sc-import-account-file" className="text-base font-semibold text-apple-gray-900 mb-3 flex items-center gap-2 bz-h3">
              <PackageOpen className="w-4 h-4" /> Import an account file
            </h3>
            <ImportPanel accounts={accounts.map((a) => ({ id: a.id, name: a.name }))} />
          </div>

          <div className="bg-surface rounded-xl shadow-sm border border-apple-gray-200 p-5 bz-card">
            <h3 id="sc-export-account" className="text-base font-semibold text-apple-gray-900 mb-1">Export an account</h3>
            <p className="text-sm text-apple-gray-600 mb-3">
              Exporting is done on the account itself: open the account page and use the <strong>Export &amp; import</strong> card.
            </p>
            <div className="flex flex-wrap items-center gap-2">
              <BxSelect
                value={exportAccountId}
                onChange={(e) => setExportAccountId(e.target.value ? Number(e.target.value) : '')}
                aria-label="Account to export"
                className="px-3 py-2 text-sm rounded-lg border border-apple-gray-300 bg-surface min-w-[14rem]"
              >
                <option value="">Choose an account…</option>
                {accounts.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                  </option>
                ))}
              </BxSelect>
              {exportAccountId !== '' ? (
                <Link
                  to={`/accounts/${exportAccountId}`}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-primary text-white text-sm font-medium hover:bg-primary-hover transition-colors"
                >
                  Open the account page <ArrowUpRight className="w-4 h-4" />
                </Link>
              ) : (
                <span className="text-xs text-apple-gray-500">Pick an account to open its page.</span>
              )}
            </div>
          </div>
        </>
      )}
    </div>
  );
}

export default ImportExportSection;
