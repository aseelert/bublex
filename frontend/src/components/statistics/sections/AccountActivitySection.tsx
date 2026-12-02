import { Building2 } from 'lucide-react';
import { AccountActivityBar } from '../components';
import type { AccountStatisticsResponse } from '../../../types';

interface AccountActivitySectionProps {
  accountStats: AccountStatisticsResponse | null;
}

export function AccountActivitySection({ accountStats }: AccountActivitySectionProps) {
  if (!accountStats || accountStats.accounts.length === 0) return null;

  const accountsWithActivity = accountStats.accounts.filter((acc) => acc.total_activities > 0).slice(0, 15);
  const maxTotal = Math.max(...accountStats.accounts.map((a) => a.total_activities));

  return (
    <div className="bg-surface rounded-xl shadow-sm border border-apple-gray-200 p-6">
      <h3 className="text-lg font-semibold text-apple-gray-900 mb-4 flex items-center gap-2">
        <Building2 className="w-5 h-5" />
        Account Activity Overview
      </h3>
      <p className="text-sm text-apple-gray-600 mb-4">
        Notes (by type) + Action Items per account - scaled to maximum (100%)
      </p>
      <div className="space-y-3">
        {accountsWithActivity.map((account, index) => (
          <AccountActivityBar key={index} account={account} maxTotal={maxTotal} />
        ))}
      </div>
    </div>
  );
}
