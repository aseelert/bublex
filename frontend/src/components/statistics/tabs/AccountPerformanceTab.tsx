/**
 * Account Performance Tab - Account-specific metrics and activity
 */
import React from 'react';
import type { AccountStatisticsResponse } from '../../../types';
import { AccountActivitySection } from '../sections';

interface AccountPerformanceTabProps {
  accountStats: AccountStatisticsResponse | null;
}

export const AccountPerformanceTab: React.FC<AccountPerformanceTabProps> = ({
  accountStats,
}) => {
  return (
    <div className="space-y-6">
      <div>
        <h3 className="text-lg font-semibold text-apple-gray-900">Account Performance</h3>
        <p className="text-sm text-apple-gray-600 mt-1">
          Detailed breakdown of activities and engagement per account
        </p>
      </div>
      
      {accountStats && (
        <AccountActivitySection accountStats={accountStats} />
      )}
    </div>
  );
};