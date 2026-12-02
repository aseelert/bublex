/**
 * FilterPanel Component
 * Filter controls for manager report (date range, accounts, options)
 */
import { useState, useEffect } from 'react';
import { Calendar, Building2, Plus, Check, Sparkles, Database, Archive, Target, ListChecks } from 'lucide-react';
import { getAccounts } from '../../services/api/accounts.api';
import IncludePrivateChip, { PersonalLock } from '../common/IncludePrivateChip';
import { useIncludePrivate } from '../../hooks/useIncludePrivate';
import AccountPickerModal from '../common/AccountPickerModal';
import { DateRangePicker, formatDateRangeDisplay, type DateRangePreset, type CustomDateRange } from '../common/DateRangePicker';
import type { ManagerReportFilters, Account, ActionItemStatus } from '../../types';

interface FilterPanelProps {
  filters: ManagerReportFilters;
  onFiltersChange: (filters: ManagerReportFilters) => void;
  onGenerate: () => void;
  loading?: boolean;
}

export default function FilterPanel({
  filters,
  onFiltersChange,
  onGenerate,
  loading = false,
}: FilterPanelProps) {
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [includePrivate, setIncludePrivate] = useIncludePrivate('manager-report');
  const [showAccountSelector, setShowAccountSelector] = useState(false);
  const [showDateRangePicker, setShowDateRangePicker] = useState(false);
  const [dateRangePreset, setDateRangePreset] = useState<DateRangePreset>('custom');
  const [customDateRange, setCustomDateRange] = useState<CustomDateRange>({
    start: filters.dateRange.start,
    end: filters.dateRange.end,
  });

  useEffect(() => {
    loadAccounts();
  }, []);

  const loadAccounts = async () => {
    try {
      const data = await getAccounts();
      setAccounts(data);
    } catch (error) {
      console.error('Failed to load accounts:', error);
    }
  };

  const handleDateRangeApply = (preset: DateRangePreset, customRange: CustomDateRange) => {
    setDateRangePreset(preset);
    
    // Calculate actual dates based on preset or use custom range
    let start: string;
    let end: string;
    
    if (preset === 'custom' && customRange.start && customRange.end) {
      start = customRange.start;
      end = customRange.end;
      setCustomDateRange(customRange);
    } else {
      const today = new Date();
      let startDate: Date;
      let endDate: Date;
      
      switch (preset) {
        case 'this_week':
          // ISO 8601: Week starts on Monday (German standard)
          // getDay() returns 0 for Sunday, 1 for Monday, etc.
          const dayOfWeek = today.getDay();
          const daysFromMonday = dayOfWeek === 0 ? 6 : dayOfWeek - 1; // If Sunday, go back 6 days
          startDate = new Date(today);
          startDate.setDate(startDate.getDate() - daysFromMonday);
          startDate.setHours(0, 0, 0, 0);
          endDate = new Date(startDate);
          endDate.setDate(endDate.getDate() + 6);
          endDate.setHours(23, 59, 59, 999);
          break;
        case 'last_week':
          // ISO 8601: Last week Monday to Sunday
          // First, find this week's Monday
          const todayDayOfWeek = today.getDay();
          const daysFromThisMonday = todayDayOfWeek === 0 ? 6 : todayDayOfWeek - 1;
          const thisWeekMonday = new Date(today);
          thisWeekMonday.setDate(thisWeekMonday.getDate() - daysFromThisMonday);
          // Then go back 7 days to get last week's Monday
          startDate = new Date(thisWeekMonday);
          startDate.setDate(startDate.getDate() - 7);
          startDate.setHours(0, 0, 0, 0);
          // Last week's Sunday is 6 days after last week's Monday
          endDate = new Date(startDate);
          endDate.setDate(endDate.getDate() + 6);
          endDate.setHours(23, 59, 59, 999);
          break;
        case 'this_month':
          startDate = new Date(today.getFullYear(), today.getMonth(), 1);
          startDate.setHours(0, 0, 0, 0);
          endDate = new Date(today.getFullYear(), today.getMonth() + 1, 0);
          endDate.setHours(23, 59, 59, 999);
          break;
        case 'this_year':
          startDate = new Date(today.getFullYear(), 0, 1);
          startDate.setHours(0, 0, 0, 0);
          endDate = new Date(today.getFullYear(), 11, 31);
          endDate.setHours(23, 59, 59, 999);
          break;
        case 'all':
        default:
          // For "all", use a very wide range
          startDate = new Date(2020, 0, 1);
          startDate.setHours(0, 0, 0, 0);
          endDate = new Date(today);
          endDate.setHours(23, 59, 59, 999);
          break;
      }
      
      // Use local date formatting to avoid timezone conversion issues
      // Format as YYYY-MM-DD without timezone conversion
      const formatLocalDate = (date: Date): string => {
        const year = date.getFullYear();
        const month = String(date.getMonth() + 1).padStart(2, '0');
        const day = String(date.getDate()).padStart(2, '0');
        return `${year}-${month}-${day}`;
      };
      
      start = formatLocalDate(startDate);
      end = formatLocalDate(endDate);
      
      // Update customDateRange with calculated dates so they show in the calendar
      setCustomDateRange({ start, end });
    }
    
    onFiltersChange({
      ...filters,
      dateRange: { start, end },
    });
  };

  const toggleAccount = (accountId: number) => {
    const newAccountIds = filters.accountIds.includes(accountId)
      ? filters.accountIds.filter((id) => id !== accountId)
      : [...filters.accountIds, accountId];
    
    onFiltersChange({
      ...filters,
      accountIds: newAccountIds,
    });
  };

  const selectAllAccounts = () => {
    // Only select accounts with at least one note or one opportunity/activity
    const accountsWithActivity = accounts.filter(
      (a) => (a.notes_count && a.notes_count > 0) || (a.opportunities_count && a.opportunities_count > 0)
    );
    onFiltersChange({
      ...filters,
      accountIds: accountsWithActivity.map((a) => a.id),
    });
  };

  const clearAccounts = () => {
    onFiltersChange({
      ...filters,
      accountIds: [],
    });
  };

  const toggleStatus = (status: ActionItemStatus) => {
    const next: ActionItemStatus[] = filters.actionItemStatuses.includes(status)
      ? filters.actionItemStatuses.filter((s) => s !== status)
      : [...filters.actionItemStatuses, status];
    onFiltersChange({ ...filters, actionItemStatuses: next });
  };

  // Full class names so Tailwind can see them.
  const statusOptions: { id: ActionItemStatus; label: string; on: string }[] = [
    { id: 'open', label: 'Open', on: 'bg-blue-100 text-blue-700 ring-1 ring-blue-300' },
    { id: 'in_progress', label: 'In progress', on: 'bg-orange-100 text-orange-700 ring-1 ring-orange-300' },
    { id: 'completed', label: 'Completed', on: 'bg-green-100 text-green-700 ring-1 ring-green-300' },
  ];

  const sectionTitle = 'flex items-center gap-1.5 text-[11px] font-semibold tracking-wide text-apple-gray-500 uppercase mb-2.5';

  const Switch = ({ on }: { on: boolean }) => (
    <span className={`relative w-9 h-5 rounded-full transition-colors flex-shrink-0 ${on ? 'bg-primary' : 'bg-apple-gray-300'}`}>
      <span className={`absolute top-0.5 left-0.5 w-4 h-4 rounded-full bg-white shadow transition-transform ${on ? 'translate-x-4' : ''}`} />
    </span>
  );

  const toggleRows = [
    {
      key: 'milvus',
      icon: Database,
      label: 'Full note content',
      hint: filters.useMilvus ? 'Milvus — richer insights, slower' : 'SQLite only — fast',
      on: filters.useMilvus,
      toggle: () => onFiltersChange({ ...filters, useMilvus: !filters.useMilvus }),
    },
    {
      key: 'archived',
      icon: Archive,
      label: 'Include archived notes',
      hint: filters.includeArchived ? 'Archived notes are in the report' : 'Archived notes are excluded',
      on: filters.includeArchived,
      toggle: () => onFiltersChange({ ...filters, includeArchived: !filters.includeArchived }),
    },
    {
      key: 'opps',
      icon: Target,
      label: 'Opportunities',
      hint: 'Pipeline and deal status',
      on: filters.includeOpportunities,
      toggle: () => onFiltersChange({ ...filters, includeOpportunities: !filters.includeOpportunities }),
    },
    {
      key: 'actions',
      icon: ListChecks,
      label: 'Action items',
      hint: 'Tasks and follow-ups',
      on: filters.includeActionItems,
      toggle: () => onFiltersChange({ ...filters, includeActionItems: !filters.includeActionItems }),
    },
  ];

  return (
    <aside className="mr-filters w-80 flex-shrink-0 bg-surface border-r border-apple-gray-200 flex flex-col h-full">
      <div className="px-5 py-4 border-b border-apple-gray-200">
        <h2 className="text-sm font-semibold text-apple-gray-900">Report scope</h2>
        <p className="text-xs text-apple-gray-500 mt-0.5">Choose what goes into the report.</p>
      </div>

      <div className="flex-1 overflow-y-auto p-5 space-y-6">
        {/* Time period */}
        <section>
          <h3 className={sectionTitle}>
            <Calendar className="w-3.5 h-3.5" /> Time period
          </h3>
          <div className="mr-chips" role="radiogroup" aria-label="Period">
            {([
              ['this_week', 'This week'], ['last_week', 'Last week'], ['this_month', 'This month'],
              ['this_year', 'This year'], ['all', 'All'],
            ] as [DateRangePreset, string][]).map(([id, label]) => (
              <button
                key={id}
                type="button"
                role="radio"
                aria-checked={dateRangePreset === id}
                className={`mr-chip ${dateRangePreset === id ? 'on' : ''}`}
                onClick={() => handleDateRangeApply(id, customDateRange)}
              >
                {label}
              </button>
            ))}
            <button
              type="button"
              role="radio"
              aria-checked={dateRangePreset === 'custom'}
              className={`mr-chip ${dateRangePreset === 'custom' ? 'on' : ''}`}
              onClick={() => setShowDateRangePicker(true)}
            >
              Custom
            </button>
          </div>
          <button
            type="button"
            onClick={() => setShowDateRangePicker(true)}
            className="mr-range"
          >
            {formatDateRangeDisplay(dateRangePreset, customDateRange)}
          </button>
        </section>

        {showDateRangePicker && (
          <DateRangePicker
            selectedPreset={dateRangePreset}
            customRange={customDateRange}
            onApply={handleDateRangeApply}
            onClose={() => setShowDateRangePicker(false)}
          />
        )}

        {/* Accounts */}
        <section>
          <div className="flex items-center justify-between">
            <h3 className={sectionTitle}>
              <Building2 className="w-3.5 h-3.5" /> Accounts
              {filters.accountIds.length > 0 && (
                <span className="px-1.5 py-0.5 rounded-full bg-primary text-white text-[11px] font-semibold leading-none normal-case tracking-normal">
                  {filters.accountIds.length}
                </span>
              )}
            </h3>
            {filters.accountIds.length === 0 ? (
              <button
                onClick={selectAllAccounts}
                className="mb-2.5 text-xs text-primary hover:text-primary-hover font-medium transition-colors"
              >
                Select all
              </button>
            ) : (
              <button
                onClick={clearAccounts}
                className="mb-2.5 text-xs text-apple-gray-500 hover:text-error-dark font-medium transition-colors"
              >
                Clear
              </button>
            )}
          </div>

          <div className="mb-2"><IncludePrivateChip value={includePrivate} onChange={setIncludePrivate} title="Personal accounts are in the report only when you pick them or switch this on" /></div>
          <div className="mr-acclist" role="group" aria-label="Accounts">
            {accounts
              .filter((a) => (!a.is_personal || includePrivate || filters.accountIds.includes(a.id)) && (filters.accountIds.includes(a.id) || (a.notes_count && a.notes_count > 0) || (a.opportunities_count && a.opportunities_count > 0)))
              .sort((x, y) => x.name.localeCompare(y.name))
              .map((account) => {
                const on = filters.accountIds.includes(account.id);
                return (
                  <button
                    key={account.id}
                    type="button"
                    role="checkbox"
                    aria-checked={on}
                    onClick={() => toggleAccount(account.id)}
                    className="mr-opt"
                  >
                    <span className={`mr-cb ${on ? 'on' : ''}`}>{on && <Check className="w-3 h-3" />}</span>
                    <span className="mr-opt-name">{account.name}{account.is_personal && <PersonalLock />}</span>
                  </button>
                );
              })}
          </div>
          <button
            onClick={() => setShowAccountSelector(true)}
            className="mr-find inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-medium border border-dashed border-apple-gray-300 text-apple-gray-600 hover:border-primary hover:text-primary transition-colors"
          >
            <Plus className="w-3 h-3" />
            Search all accounts
          </button>
          {filters.accountIds.length === 0 && (
            <p className="text-xs text-apple-gray-500 mt-2">No selection includes all accounts.</p>
          )}
        </section>

        {showAccountSelector && (
          <AccountPickerModal
            accounts={accounts}
            selectedIds={filters.accountIds}
            onToggle={toggleAccount}
            onClear={clearAccounts}
            onClose={() => setShowAccountSelector(false)}
          />
        )}

        {/* Content toggles */}
        <section>
          <h3 className={sectionTitle}>
            <Sparkles className="w-3.5 h-3.5" /> Content
          </h3>
          <div className="rounded-xl border border-apple-gray-200 divide-y divide-apple-gray-100 overflow-hidden">
            {toggleRows.map(({ key, icon: Icon, label, hint, on, toggle }) => (
              <button
                key={key}
                type="button"
                role="switch"
                aria-checked={on}
                onClick={toggle}
                className="w-full flex items-center gap-3 px-3 py-2.5 text-left hover:bg-apple-gray-50 transition-colors"
              >
                <Icon className={`w-4 h-4 flex-shrink-0 ${on ? 'text-primary' : 'text-apple-gray-400'}`} />
                <span className="flex-1 min-w-0">
                  <span className="block text-sm font-medium text-apple-gray-800">{label}</span>
                  <span className="block text-xs text-apple-gray-500 truncate">{hint}</span>
                </span>
                <Switch on={on} />
              </button>
            ))}
          </div>
        </section>

        {/* Action item statuses */}
        {filters.includeActionItems && (
          <section>
            <h3 className={sectionTitle}>Action item status</h3>
            <div className="flex flex-wrap gap-1.5">
              {statusOptions.map(({ id, label, on }) => {
                const active = filters.actionItemStatuses.includes(id);
                return (
                  <button
                    key={id}
                    onClick={() => toggleStatus(id)}
                    aria-pressed={active}
                    className={`px-3 py-1.5 rounded-full text-xs font-medium transition-colors ${
                      active ? on : 'bg-apple-gray-100 text-apple-gray-600 hover:bg-apple-gray-200'
                    }`}
                  >
                    {label}
                  </button>
                );
              })}
            </div>
          </section>
        )}
      </div>

      <div className="p-4 border-t border-apple-gray-200 bg-surface">
        <button
          onClick={onGenerate}
          disabled={loading}
          className="w-full inline-flex items-center justify-center gap-2 py-2.5 rounded-xl bg-primary text-white text-sm font-medium hover:bg-primary-hover transition-colors shadow-sm disabled:opacity-50 disabled:cursor-not-allowed"
        >
          {loading ? (
            <>
              <span className="w-4 h-4 border-2 border-white/40 border-t-white rounded-full animate-spin" />
              Generating…
            </>
          ) : (
            <>
              <Sparkles className="w-4 h-4" />
              Generate report
            </>
          )}
        </button>
      </div>
    </aside>
  );
}
