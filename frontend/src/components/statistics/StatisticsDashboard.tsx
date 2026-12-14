/**
 * Statistics Dashboard - Comprehensive Analytics with Tabs
 * ========================================================
 * Main shell: header, filters, tab navigation, and tab content.
 * Data and logic live in useStatisticsDashboard and tab components.
 */
import React, { lazy, Suspense, useState } from 'react';
import { RefreshCw, AlertCircle, Filter, X, Search, Calendar, Plus, Building2, BarChart3, TrendingUp, Calendar as CalendarIcon, Users, LineChart, Grid3x3, Flame, Timer } from 'lucide-react';
import { useSearchParams } from 'react-router-dom';

const ProductHeatmapPage = lazy(() => import('../products/ProductHeatmapPage'));
import IncludePrivateChip from '../common/IncludePrivateChip';
import AiBubbles from '../common/AiBubbles';
import { useStatisticsDashboard } from './useStatisticsDashboard';
import { getAccountBrand } from '../../utils/account';
import { DateRangePicker, formatDateRangeDisplay } from '../common/DateRangePicker';
import { OverviewTab, WeeklyAnalysisTab, TrendingTab, RuntimeTab, ActivityTrendsTab, AccountPerformanceTab, AdvancedAnalyticsTab } from './tabs';
import { useStatisticsInsights } from './insights/useStatisticsInsights';
import { useEscapeClose } from '../../hooks/useDialogClose';

type TabType = 'overview' | 'weekly' | 'trending' | 'runtime' | 'trends' | 'accounts' | 'products' | 'advanced';
const TAB_IDS: TabType[] = ['overview', 'weekly', 'trending', 'runtime', 'trends', 'accounts', 'products', 'advanced'];

/** The Statistics & Analytics dashboard (also in Settings). Products is one of its tabs (?tab=products). */
export const StatisticsDashboard: React.FC = () => {
  const {
    overview,
    notesStats,
    activitiesStats,
    performanceMetrics,
    accountStats,
    advancedStats,
    thisWeekNotes,
    thisWeekActivities,
    restNotes,
    restActivities,
    accounts,
    loading,
    error,
    filterAccountIds,
    dateRangePreset,
    customDateRange,
    showFilters,
    setShowFilters,
    loadStatistics,
    includePrivate,
    setIncludePrivate,
    toggleAccountFilter,
    clearFilters,
    applyDateRange,
  } = useStatisticsDashboard();

  // the tab is in the address (?tab=products), so links and Back work and Products is a tab, not another page
  const [params, setParams] = useSearchParams();
  const fromUrl = params.get('tab') as TabType | null;
  const activeTab: TabType = fromUrl && TAB_IDS.includes(fromUrl) ? fromUrl : 'overview';
  const setActiveTab = (tab: TabType) => {
    const next = new URLSearchParams(params);
    if (tab === 'overview') next.delete('tab'); else next.set('tab', tab);
    setParams(next, { replace: true });
  };
  const [windowDays, setWindowDays] = useState(30);
  const [reloadKey, setReloadKey] = useState(0);
  const [weeks, setWeeks] = useState(26);
  const insights = useStatisticsInsights({ filterAccountIds, dateRangePreset, customDateRange, includePrivate, windowDays, weeks });
  const [showAccountPopup, setShowAccountPopup] = useState(false);
  const [showDateRangePicker, setShowDateRangePicker] = useState(false);
  const [accountSearchQuery, setAccountSearchQuery] = useState('');

  useEscapeClose(() => { setShowAccountPopup(false); setAccountSearchQuery(''); }, showAccountPopup);

  // only the first load replaces the page; Refresh keeps it and turns the button's icon
  if (loading && !overview) {
    return (
      <div className="flex items-center justify-center h-64">
        <AiBubbles variant="field" label="Loading statistics" />
      </div>
    );
  }

  if (error) {
    return (
      <div className="bg-error-light border border-error rounded-xl p-4">
        <div className="flex items-center gap-2 text-error-dark mb-2">
          <AlertCircle className="w-5 h-5" />
          <span className="font-medium">{error}</span>
        </div>
        <button
          onClick={loadStatistics}
          className="mt-2 px-4 py-2 bg-error text-white rounded-lg hover:bg-error-hover transition-colors text-sm font-medium"
        >
          Retry
        </button>
      </div>
    );
  }

  return (
    <div className="st-page space-y-6">
      {/* Header with Filters */}
      <div className="st-head flex items-start justify-between gap-4">
        <div>
          <h2 className="text-xl font-semibold text-apple-gray-900">Statistics & Analytics</h2>
          <p className="text-sm text-apple-gray-500 mt-1">Counts and trends across your notes, accounts and activities.</p>
          {(filterAccountIds.length > 0 || dateRangePreset !== 'all') && (
            <div className="mt-2 flex items-center gap-2">
              <span className="text-xs text-apple-blue-600 font-medium">
                {filterAccountIds.length > 0 && `${filterAccountIds.length} account${filterAccountIds.length > 1 ? 's' : ''}`}
                {filterAccountIds.length > 0 && dateRangePreset !== 'all' && ' • '}
                {dateRangePreset !== 'all' && `Period: ${formatDateRangeDisplay(dateRangePreset, customDateRange)}`}
              </span>
              <button
                onClick={clearFilters}
                className="text-xs text-apple-blue-600 hover:text-apple-blue-700 underline"
              >
                Clear filters
              </button>
            </div>
          )}
        </div>
        <div className="flex items-center gap-2">
          <IncludePrivateChip value={includePrivate} onChange={setIncludePrivate} />
          <button
            onClick={() => setShowFilters(!showFilters)}
            className={`flex items-center gap-2 px-4 py-2 rounded-lg transition-colors text-sm font-medium ${
              showFilters
                ? 'bg-apple-blue-600 text-white'
                : 'bg-surface border border-apple-gray-300 text-apple-gray-700 hover:bg-apple-gray-50'
            }`}
          >
            <Filter className="w-4 h-4" />
            Filters
          </button>
          <button
            onClick={() => { void loadStatistics(); void insights.reload(); setReloadKey((k) => k + 1); }}
            className="flex items-center gap-2 px-4 py-2 bg-apple-blue-600 text-white rounded-lg hover:bg-apple-blue-700 transition-colors text-sm font-medium"
          >
            <RefreshCw className={`w-4 h-4${loading ? ' animate-spin' : ''}`} />
            {loading ? 'Refreshing…' : 'Refresh'}
          </button>
        </div>
      </div>

      {/* Filter Panel */}
      {showFilters && (
        <div className="bg-surface rounded-xl shadow-sm border border-apple-gray-200 p-6">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            {/* Account Filter - Multi-select with popup */}
            <div className="relative">
              <div className="flex items-center gap-2 mb-3">
                <Building2 className="w-4 h-4 text-apple-gray-500" />
                <label className="text-sm font-semibold text-apple-gray-900">
                  Accounts {filterAccountIds.length > 0 && `(${filterAccountIds.length})`}
                </label>
              </div>
              <div className="flex flex-wrap gap-2">
                {filterAccountIds.length === 0 ? (
                  <button
                    onClick={() => setShowAccountPopup(!showAccountPopup)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-sm font-medium bg-apple-gray-100 text-apple-gray-700 hover:bg-apple-gray-200 transition-colors"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    Select Accounts
                  </button>
                ) : (
                  <>
                    {filterAccountIds.map(id => {
                      const account = accounts.find(a => a.id === id);
                      if (!account) return null;
                      const brand = getAccountBrand(account);
                      return (
                        <button
                          key={id}
                          onClick={() => toggleAccountFilter(id)}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-sm font-medium bg-primary text-white hover:bg-primary-hover transition-colors"
                        >
                          <div className="p-0.5 rounded flex-shrink-0 bg-white/20">
                            <brand.Icon className="w-3 h-3 text-white" />
                          </div>
                          {account.name}
                          <X className="w-3 h-3" />
                        </button>
                      );
                    })}
                    <button
                      onClick={() => setShowAccountPopup(!showAccountPopup)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-sm font-medium bg-apple-gray-100 text-apple-gray-700 hover:bg-apple-gray-200 transition-colors"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      Add More
                    </button>
                  </>
                )}
              </div>
              
              {/* Account Selection Popup */}
              {showAccountPopup && (
                <>
                  {/* Backdrop */}
                  <div role="presentation"
                    className="fixed inset-0 bg-black bg-opacity-25 z-40"
                    onClick={() => {
                      setShowAccountPopup(false);
                      setAccountSearchQuery('');
                    }}
                  />
                  {/* Popup */}
                  <div className="fixed left-1/2 top-1/2 transform -translate-x-1/2 -translate-y-1/2 z-50 w-[500px] bg-surface rounded-lg shadow-xl border border-apple-gray-200 max-h-[600px] flex flex-col">
                    <div className="p-4 border-b border-apple-gray-200">
                      <div className="flex items-center justify-between mb-3">
                        <h4 className="text-sm font-semibold text-apple-gray-900">Select Accounts</h4>
                        <button
                          onClick={() => {
                            setShowAccountPopup(false);
                            setAccountSearchQuery('');
                          }}
                          className="text-apple-gray-500 hover:text-apple-gray-700"
                        >
                          <X className="w-4 h-4" />
                        </button>
                      </div>
                      {/* Search */}
                      <div className="relative">
                        <Search className="absolute left-3 top-1/2 transform -translate-y-1/2 w-4 h-4 text-apple-gray-400" />
                        <input
                          type="text"
                          className="w-full pl-10 pr-4 py-2 rounded-lg border border-apple-gray-300 focus:outline-none focus:ring-2 focus:ring-primary focus:border-transparent transition-all text-sm"
                          value={accountSearchQuery}
                          onChange={(e) => setAccountSearchQuery(e.target.value)}
                          placeholder="Search accounts..."
                          autoFocus
                        />
                      </div>
                    </div>
                    <div className="flex-1 overflow-y-auto p-2">
                      {accounts
                        .filter(account =>
                          account.name.toLowerCase().includes(accountSearchQuery.toLowerCase())
                        )
                        .sort((a, b) => a.name.localeCompare(b.name))
                        .map(account => {
                          const brand = getAccountBrand(account);
                          const isSelected = filterAccountIds.includes(account.id);
                          return (
                            <button
                              key={account.id}
                              onClick={() => toggleAccountFilter(account.id)}
                              className={`w-full text-left px-3 py-2 rounded-lg text-sm transition-colors flex items-center gap-3 ${
                                isSelected
                                  ? 'bg-primary text-white'
                                  : 'hover:bg-apple-gray-100 text-apple-gray-700'
                              }`}
                            >
                              <div
                                className={`p-1.5 rounded flex-shrink-0 ${isSelected ? 'bg-white/20' : ''}`}
                                style={{
                                  backgroundColor: !isSelected && brand.bgColor ? `${brand.bgColor}20` : undefined
                                }}
                              >
                                <brand.Icon
                                  className={`w-4 h-4 ${isSelected ? 'text-white' : ''}`}
                                  style={{
                                    color: !isSelected ? (brand.iconColor || brand.bgColor || undefined) : undefined
                                  }}
                                />
                              </div>
                              <span className="flex-1">{account.name}</span>
                            </button>
                          );
                        })}
                    </div>
                    <div className="p-3 border-t border-apple-gray-200 flex justify-end">
                      <button
                        onClick={() => {
                          setShowAccountPopup(false);
                          setAccountSearchQuery('');
                        }}
                        className="px-4 py-2 bg-primary text-white rounded-lg hover:bg-primary-hover transition-colors text-sm font-medium"
                      >
                        Done
                      </button>
                    </div>
                  </div>
                </>
              )}
            </div>

            {/* Date Range Filter */}
            <div>
              <h3 className="text-sm font-semibold text-apple-gray-900 mb-3 flex items-center gap-2">
                <Calendar className="w-4 h-4" />
                Time Period
              </h3>
              <button
                onClick={() => setShowDateRangePicker(true)}
                className="w-full px-4 py-3 rounded-lg bg-apple-gray-100 hover:bg-apple-gray-200 transition-colors text-left flex items-center justify-between group"
              >
                <div className="flex items-center gap-2">
                  <Calendar className="w-4 h-4 text-apple-gray-600" />
                  <span className="text-sm font-medium text-apple-gray-900">
                    {formatDateRangeDisplay(dateRangePreset, customDateRange)}
                  </span>
                </div>
                <div className="text-xs text-apple-gray-500 group-hover:text-apple-gray-700">
                  Click to change
                </div>
              </button>
            </div>

            {/* Date Range Picker Popup */}
            {showDateRangePicker && (
              <DateRangePicker
                selectedPreset={dateRangePreset}
                customRange={customDateRange}
                onApply={(preset, customRange) => {
                  applyDateRange(preset, customRange);
                  setShowDateRangePicker(false);
                }}
                onClose={() => setShowDateRangePicker(false)}
              />
            )}
          </div>
        </div>
      )}

      {/* Tab Navigation */}
      <div className="st-shell bg-surface rounded-xl shadow-sm border border-apple-gray-200">
        <div className="st-tabs flex border-b border-apple-gray-200">
          <button
            onClick={() => setActiveTab('overview')}
            className={`flex items-center gap-2 px-6 py-4 text-sm font-medium transition-colors relative ${
              activeTab === 'overview'
                ? 'text-apple-blue-600 border-b-2 border-apple-blue-600'
                : 'text-apple-gray-600 hover:text-apple-gray-900'
            }`}
          >
            <BarChart3 className="w-4 h-4" />
            Executive Summary
          </button>
          <button
            onClick={() => setActiveTab('weekly')}
            className={`flex items-center gap-2 px-6 py-4 text-sm font-medium transition-colors relative ${
              activeTab === 'weekly'
                ? 'text-apple-blue-600 border-b-2 border-apple-blue-600'
                : 'text-apple-gray-600 hover:text-apple-gray-900'
            }`}
          >
            <CalendarIcon className="w-4 h-4" />
            Weekly Analysis
          </button>
          <button
            onClick={() => setActiveTab('trending')}
            className={`flex items-center gap-2 px-6 py-4 text-sm font-medium transition-colors relative ${
              activeTab === 'trending'
                ? 'text-apple-blue-600 border-b-2 border-apple-blue-600'
                : 'text-apple-gray-600 hover:text-apple-gray-900'
            }`}
          >
            <Flame className="w-4 h-4" />
            Trending
          </button>
          <button
            onClick={() => setActiveTab('runtime')}
            className={`flex items-center gap-2 px-6 py-4 text-sm font-medium transition-colors relative ${
              activeTab === 'runtime'
                ? 'text-apple-blue-600 border-b-2 border-apple-blue-600'
                : 'text-apple-gray-600 hover:text-apple-gray-900'
            }`}
          >
            <Timer className="w-4 h-4" />
            Runtime
          </button>
          <button
            onClick={() => setActiveTab('trends')}
            className={`flex items-center gap-2 px-6 py-4 text-sm font-medium transition-colors relative ${
              activeTab === 'trends'
                ? 'text-apple-blue-600 border-b-2 border-apple-blue-600'
                : 'text-apple-gray-600 hover:text-apple-gray-900'
            }`}
          >
            <TrendingUp className="w-4 h-4" />
            Activity Trends
          </button>
          <button
            onClick={() => setActiveTab('accounts')}
            className={`flex items-center gap-2 px-6 py-4 text-sm font-medium transition-colors relative ${
              activeTab === 'accounts'
                ? 'text-apple-blue-600 border-b-2 border-apple-blue-600'
                : 'text-apple-gray-600 hover:text-apple-gray-900'
            }`}
          >
            <Users className="w-4 h-4" />
            Account Performance
          </button>
          <button
            onClick={() => setActiveTab('products')}
            className={`flex items-center gap-2 px-6 py-4 text-sm font-medium transition-colors relative ${
              activeTab === 'products'
                ? 'text-apple-blue-600 border-b-2 border-apple-blue-600'
                : 'text-apple-gray-600 hover:text-apple-gray-900'
            }`}
            title="Which account talks about which product"
          >
            <Grid3x3 className="w-4 h-4" />
            Products
          </button>
          <button
            onClick={() => setActiveTab('advanced')}
            className={`flex items-center gap-2 px-6 py-4 text-sm font-medium transition-colors relative ${
              activeTab === 'advanced'
                ? 'text-apple-blue-600 border-b-2 border-apple-blue-600'
                : 'text-apple-gray-600 hover:text-apple-gray-900'
            }`}
          >
            <LineChart className="w-4 h-4" />
            Advanced Analytics
          </button>
        </div>

        {/* Tab Content */}
        <div className="st-body p-6">
          {activeTab === 'overview' && (
            <OverviewTab
              overview={overview}
              notesStats={notesStats}
              advancedStats={advancedStats}
              accountStats={accountStats}
              performanceMetrics={performanceMetrics}
              thisWeekNotes={thisWeekNotes}
              thisWeekActivities={thisWeekActivities}
              restNotes={restNotes}
              restActivities={restActivities}
            />
          )}

          {activeTab === 'weekly' && (
            <WeeklyAnalysisTab insights={insights.data} loading={insights.loading} error={insights.error} weeks={weeks} onWeeks={setWeeks} />
          )}

          {activeTab === 'trending' && (
            <TrendingTab insights={insights.data} loading={insights.loading} error={insights.error} windowDays={windowDays} onWindow={setWindowDays} />
          )}

          {activeTab === 'runtime' && (
            <RuntimeTab insights={insights.data} loading={insights.loading} error={insights.error} />
          )}

          {activeTab === 'trends' && (
            <ActivityTrendsTab
              overview={overview}
              notesStats={notesStats}
              activitiesStats={activitiesStats}
              performanceMetrics={performanceMetrics}
            />
          )}

          {activeTab === 'accounts' && (
            <AccountPerformanceTab
              accountStats={accountStats}
            />
          )}

          {activeTab === 'products' && (
            <Suspense fallback={<div className="flex items-center justify-center h-64"><AiBubbles variant="field" label="Loading products" /></div>}>
              <ProductHeatmapPage embedded includePrivate={includePrivate} reloadKey={reloadKey} />
            </Suspense>
          )}

          {activeTab === 'advanced' && (
            <AdvancedAnalyticsTab
              advancedStats={advancedStats}
              notesStats={notesStats}
            />
          )}
        </div>
      </div>
    </div>
  );
};
