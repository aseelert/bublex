import { useEffect, useState } from 'react';
import { PackageOpen } from 'lucide-react';
import type { Account, AccountImportResult, ExportSection } from '../../types';
import { ExportPanel, ImportPanel, useAccountExportEnabled } from '../account-export';
import { Card, Segmented, isBubbleLayout } from './ui';

interface ExportImportCardProps {
  account: Account;
  accounts: Account[];
  counts: Partial<Record<ExportSection, number>>;
  /** Called after an import so the page can reload what the import changed. */
  onImported: (result: AccountImportResult) => void;
}

/** Hand an account over (export) or bring a handover file in (import). Hidden while the feature flag is off. */
export default function ExportImportCard({ account, accounts, counts, onImported }: ExportImportCardProps) {
  const enabled = useAccountExportEnabled();
  const [tab, setTab] = useState<'export' | 'import'>('export');
  // Bubble: collapsed until opened (by the header pills or the button)
  const collapsible = isBubbleLayout();
  const [open, setOpen] = useState(!collapsible);
  useEffect(() => {
    const h = (e: Event) => { setTab((e as CustomEvent<'export' | 'import'>).detail); setOpen(true); };
    window.addEventListener('bx-export-tab', h);
    return () => window.removeEventListener('bx-export-tab', h);
  }, []);
  if (!enabled) return null;

  return (
    <Card
      id="export-import"
      title="Export & import"
      icon={<PackageOpen className="w-5 h-5" />}
      className={collapsible && !open ? 'bx-collapsed' : ''}
      action={
        <>
          {open && (
            <Segmented
              value={tab}
              onChange={setTab}
              options={[
                { value: 'export', label: 'Export' },
                { value: 'import', label: 'Import' },
              ]}
            />
          )}
          {collapsible && (
            <button type="button" onClick={() => setOpen((v) => !v)} aria-expanded={open} aria-controls="export-import-body" className="bx-showall-btn">
              {open ? 'Hide' : 'Show'}
            </button>
          )}
        </>
      }
    >
      {/* Both stay mounted so a half-filled form survives a switch of the tab or collapsing the card */}
      <div id="export-import-body" className={open ? '' : 'hidden'}>
      <div className={tab === 'export' ? '' : 'hidden'}>
        <ExportPanel accountId={account.id} accountName={account.name} counts={counts} />
      </div>
      <div className={tab === 'import' ? '' : 'hidden'}>
        <ImportPanel
          accounts={accounts.map((a) => ({ id: a.id, name: a.name }))}
          fixedAccount={{ id: account.id, name: account.name }}
          onImported={onImported}
        />
      </div>
      </div>
    </Card>
  );
}
