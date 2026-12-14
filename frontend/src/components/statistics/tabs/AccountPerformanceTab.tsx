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
    <AccountActivitySection accountStats={accountStats} />
  );
};