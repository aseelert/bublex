/**
 * Weekly Analysis Tab - Stacked horizontal bars with drill-down
 * Shows notes and activities per week, with ability to drill down to daily view
 */
import { useIncludePrivate } from '../../../hooks/useIncludePrivate';
import React, { useState, useEffect } from 'react';
import { ChevronRight, TrendingUp, FileText, CheckSquare } from 'lucide-react';
import { getWeeklyBreakdown, type WeeklyBreakdownWeek, type WeeklyBreakdownDay } from '../../../services/api/statistics.api';
import type { Account } from '../../../types';
// import { getAccountBrand } from '../../../utils/account';

interface WeeklyAnalysisTabProps {
  filterAccountIds: number[];
  dateRangePreset: string;
  customDateRange: { start: string | null; end: string | null };
  accounts: Account[];
}

export const WeeklyAnalysisTab: React.FC<WeeklyAnalysisTabProps> = ({
  filterAccountIds,
  dateRangePreset,
  customDateRange,
  accounts: _accounts,
}) => {
  const [weeklyData, setWeeklyData] = useState<WeeklyBreakdownWeek[]>([]);
  const [selectedWeek, setSelectedWeek] = useState<WeeklyBreakdownWeek | null>(null);
  const [dailyData, setDailyData] = useState<WeeklyBreakdownDay[]>([]);
  const [loading, setLoading] = useState(true);
  const [includePrivate] = useIncludePrivate('statistics');
  const [viewMode, setViewMode] = useState<'notes' | 'activities' | 'both'>('both');

  useEffect(() => {
    loadWeeklyData();
  }, [filterAccountIds, dateRangePreset, customDateRange, includePrivate]);

  const loadWeeklyData = async () => {
    setLoading(true);
    try {
      const accountFilter = filterAccountIds.length > 0 ? filterAccountIds : undefined;
      const dateRangeParam = dateRangePreset === 'custom' ? undefined : dateRangePreset;
      const startDate = dateRangePreset === 'custom' ? customDateRange.start : null;
      const endDate = dateRangePreset === 'custom' ? customDateRange.end : null;

      const data = await getWeeklyBreakdown(accountFilter, dateRangeParam, startDate, endDate, includePrivate);
      setWeeklyData(data.weeks);
    } catch (error) {
      console.error('Failed to load weekly data:', error);
    } finally {
      setLoading(false);
    }
  };

  const handleWeekClick = (week: WeeklyBreakdownWeek) => {
    setSelectedWeek(week);
    setDailyData(week.daily_breakdown);
  };

  const getMaxCount = () => {
    const data = selectedWeek ? dailyData : weeklyData;
    return Math.max(
      ...data.map(d =>
        viewMode === 'notes' ? d.notes_count :
        viewMode === 'activities' ? d.activities_count :
        d.notes_count + d.activities_count
      ),
      1
    );
  };

  const renderBar = (item: WeeklyBreakdownWeek | WeeklyBreakdownDay, maxCount: number) => {
    // const total = viewMode === 'both' ? item.notes_count + item.activities_count :
    //               viewMode === 'notes' ? item.notes_count : item.activities_count;
    const notesPercent = (item.notes_count / maxCount) * 100;
    const activitiesPercent = (item.activities_count / maxCount) * 100;
    const label = 'week_label' in item ? item.week_label : item.day_label;

    return (
      <div
        key={'week_label' in item ? item.week_start : item.date}
        className="group"
      >
        <div className="flex items-center gap-3 mb-2">
          <span className="text-sm font-medium text-apple-gray-700 w-32">{label}</span>
          <div className="flex-1 relative h-10 bg-apple-gray-100 rounded-lg overflow-hidden">
            {viewMode !== 'activities' && (
              <div
                className="absolute left-0 top-0 h-full bg-apple-blue-500 transition-all duration-300"
                style={{ width: `${notesPercent}%` }}
              />
            )}
            {viewMode !== 'notes' && (
              <div
                className="absolute h-full bg-success transition-all duration-300"
                style={{
                  left: viewMode === 'both' ? `${notesPercent}%` : '0',
                  width: `${activitiesPercent}%`
                }}
              />
            )}
          </div>
          <div className="flex items-center gap-3 w-32">
            {viewMode !== 'activities' && (
              <span className="text-sm font-semibold text-apple-blue-600 flex items-center gap-1">
                <FileText className="w-3.5 h-3.5" />
                {item.notes_count}
              </span>
            )}
            {viewMode !== 'notes' && (
              <span className="text-sm font-semibold text-success flex items-center gap-1">
                <CheckSquare className="w-3.5 h-3.5" />
                {item.activities_count}
              </span>
            )}
          </div>
          {'week_label' in item && !selectedWeek && (
            <button
              onClick={() => handleWeekClick(item as WeeklyBreakdownWeek)}
              className="opacity-0 group-hover:opacity-100 transition-opacity p-1 hover:bg-apple-gray-200 rounded"
            >
              <ChevronRight className="w-4 h-4 text-apple-gray-600" />
            </button>
          )}
        </div>
      </div>
    );
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center h-64">
        <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-apple-blue-600" />
      </div>
    );
  }

  const maxCount = getMaxCount();
  const displayData = selectedWeek ? dailyData : weeklyData;

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div>
          <h3 className="text-lg font-semibold text-apple-gray-900">
            {selectedWeek ? `Daily Breakdown - ${selectedWeek.week_label}` : 'Weekly Overview'}
          </h3>
          <p className="text-sm text-apple-gray-600 mt-1">
            {selectedWeek 
              ? 'Click on a day to see detailed breakdown'
              : 'Click on a week to drill down to daily view'}
          </p>
        </div>
        {selectedWeek && (
          <button
            onClick={() => {
              setSelectedWeek(null);
              setDailyData([]);
            }}
            className="px-4 py-2 text-sm font-medium text-apple-blue-600 hover:bg-apple-blue-50 rounded-lg transition-colors"
          >
            ← Back to Weeks
          </button>
        )}
      </div>

      {/* View Mode Toggle */}
      <div className="flex items-center gap-2">
        <span className="text-sm font-medium text-apple-gray-700">Show:</span>
        <div className="inline-flex rounded-lg border border-apple-gray-300 p-1">
          <button
            onClick={() => setViewMode('both')}
            className={`px-3 py-1 text-sm font-medium rounded transition-colors ${
              viewMode === 'both'
                ? 'bg-apple-blue-600 text-white'
                : 'text-apple-gray-700 hover:bg-apple-gray-100'
            }`}
          >
            Both
          </button>
          <button
            onClick={() => setViewMode('notes')}
            className={`px-3 py-1 text-sm font-medium rounded transition-colors ${
              viewMode === 'notes'
                ? 'bg-apple-blue-600 text-white'
                : 'text-apple-gray-700 hover:bg-apple-gray-100'
            }`}
          >
            Notes Only
          </button>
          <button
            onClick={() => setViewMode('activities')}
            className={`px-3 py-1 text-sm font-medium rounded transition-colors ${
              viewMode === 'activities'
                ? 'bg-apple-blue-600 text-white'
                : 'text-apple-gray-700 hover:bg-apple-gray-100'
            }`}
          >
            Activities Only
          </button>
        </div>
      </div>

      {/* Legend */}
      <div className="flex items-center gap-6 text-sm">
        {viewMode !== 'activities' && (
          <div className="flex items-center gap-2">
            <div className="w-4 h-4 bg-apple-blue-500 rounded" />
            <span className="text-apple-gray-700">Notes</span>
          </div>
        )}
        {viewMode !== 'notes' && (
          <div className="flex items-center gap-2">
            <div className="w-4 h-4 bg-success rounded" />
            <span className="text-apple-gray-700">Activities</span>
          </div>
        )}
      </div>

      {/* Stacked Bars */}
      <div className="bg-surface rounded-xl shadow-sm border border-apple-gray-200 p-6">
        <div className="space-y-3">
          {displayData.map(item => renderBar(item, maxCount))}
        </div>
      </div>

      {/* Summary Stats */}
      <div className="grid grid-cols-3 gap-4">
        <div className="bg-surface rounded-xl shadow-sm border border-apple-gray-200 p-4">
          <div className="flex items-center gap-2 mb-2">
            <FileText className="w-4 h-4 text-apple-blue-600" />
            <span className="text-sm font-medium text-apple-gray-600">Total Notes</span>
          </div>
          <p className="text-2xl font-bold text-apple-gray-900">
            {displayData.reduce((sum, item) => sum + item.notes_count, 0)}
          </p>
        </div>
        <div className="bg-surface rounded-xl shadow-sm border border-apple-gray-200 p-4">
          <div className="flex items-center gap-2 mb-2">
            <CheckSquare className="w-4 h-4 text-success" />
            <span className="text-sm font-medium text-apple-gray-600">Total Activities</span>
          </div>
          <p className="text-2xl font-bold text-apple-gray-900">
            {displayData.reduce((sum, item) => sum + item.activities_count, 0)}
          </p>
        </div>
        <div className="bg-surface rounded-xl shadow-sm border border-apple-gray-200 p-4">
          <div className="flex items-center gap-2 mb-2">
            <TrendingUp className="w-4 h-4 text-techsales" />
            <span className="text-sm font-medium text-apple-gray-600">Average per {selectedWeek ? 'Day' : 'Week'}</span>
          </div>
          <p className="text-2xl font-bold text-apple-gray-900">
            {Math.round((displayData.reduce((sum, item) => sum + item.notes_count + item.activities_count, 0)) / displayData.length)}
          </p>
        </div>
      </div>
    </div>
  );
};