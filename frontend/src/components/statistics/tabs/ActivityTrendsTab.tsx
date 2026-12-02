/**
 * Activity Trends Tab - Notes vs Action Items comparison and analysis
 * Shows comparative trends, patterns, and insights
 * Note: "Activities" here refers to Action Items (tasks), not meeting activities
 */
import React, { useState } from 'react';
import { FileText, CheckSquare, TrendingUp, TrendingDown, Calendar, BarChart3 } from 'lucide-react';
import type {
  StatisticsOverview,
  NotesStatistics,
  ActivitiesStatistics,
  PerformanceMetrics,
} from '../../../types';

interface ActivityTrendsTabProps {
  overview: StatisticsOverview | null;
  notesStats: NotesStatistics | null;
  activitiesStats: ActivitiesStatistics | null;
  performanceMetrics: PerformanceMetrics | null;
}

export const ActivityTrendsTab: React.FC<ActivityTrendsTabProps> = ({
  overview,
  notesStats,
  activitiesStats,
  performanceMetrics,
}) => {
  const [comparisonView, setComparisonView] = useState<'absolute' | 'percentage'>('absolute');

  if (!overview || !notesStats || !activitiesStats) {
    return (
      <div className="flex items-center justify-center h-64">
        <div className="text-center">
          <p className="text-apple-gray-600">No data available</p>
        </div>
      </div>
    );
  }

  const totalNotes = overview.total_notes || 0;
  const totalActionItems = overview.total_action_items || 0;
  const totalItems = totalNotes + totalActionItems;
  const notesPercentage = totalItems > 0 ? (totalNotes / totalItems) * 100 : 0;
  const actionItemsPercentage = totalItems > 0 ? (totalActionItems / totalItems) * 100 : 0;

  // Calculate trends (simplified - using week-over-week comparison)
  const notesThisWeek = overview.notes_current_week || 0;
  const notesLastWeek = overview.notes_last_week || 0;
  const notesGrowth = notesLastWeek > 0 ? ((notesThisWeek - notesLastWeek) / notesLastWeek) * 100 : 0;
  
  // Action items growth would need historical data
  const actionItemsGrowth = 0;

  return (
    <div className="space-y-6">
      {/* Header */}
      <div>
        <h3 className="text-lg font-semibold text-apple-gray-900">Notes vs Action Items Analysis</h3>
        <p className="text-sm text-apple-gray-600 mt-1">
          Compare notes and action items (tasks) patterns, trends, and performance
        </p>
      </div>

      {/* Comparison View Toggle */}
      <div className="flex items-center gap-2">
        <span className="text-sm font-medium text-apple-gray-700">View:</span>
        <div className="inline-flex rounded-lg border border-apple-gray-300 p-1">
          <button
            onClick={() => setComparisonView('absolute')}
            className={`px-3 py-1 text-sm font-medium rounded transition-colors ${
              comparisonView === 'absolute'
                ? 'bg-apple-blue-600 text-white'
                : 'text-apple-gray-700 hover:bg-apple-gray-100'
            }`}
          >
            Absolute Numbers
          </button>
          <button
            onClick={() => setComparisonView('percentage')}
            className={`px-3 py-1 text-sm font-medium rounded transition-colors ${
              comparisonView === 'percentage'
                ? 'bg-apple-blue-600 text-white'
                : 'text-apple-gray-700 hover:bg-apple-gray-100'
            }`}
          >
            Percentages
          </button>
        </div>
      </div>

      {/* Main Comparison Cards */}
      <div className="grid grid-cols-2 gap-6">
        {/* Notes Card */}
        <div className="bg-gradient-to-br from-blue-50 to-blue-100 rounded-xl shadow-sm border border-info p-6">
          <div className="flex items-center justify-between mb-4">
            <div className="flex items-center gap-3">
              <div className="p-3 bg-apple-blue-600 rounded-lg">
                <FileText className="w-6 h-6 text-white" />
              </div>
              <div>
                <h4 className="text-lg font-semibold text-apple-gray-900">Notes</h4>
                <p className="text-sm text-apple-gray-600">Documentation & Records</p>
              </div>
            </div>
          </div>
          <div className="space-y-3">
            <div>
              <p className="text-3xl font-bold text-apple-gray-900">
                {comparisonView === 'absolute' ? totalNotes : `${notesPercentage.toFixed(1)}%`}
              </p>
              <p className="text-sm text-apple-gray-600 mt-1">
                {comparisonView === 'absolute' ? 'Total notes created' : 'Of all activities'}
              </p>
            </div>
            {notesGrowth !== 0 && (
              <div className={`flex items-center gap-1 text-sm font-medium ${
                notesGrowth > 0 ? 'text-success' : 'text-error'
              }`}>
                {notesGrowth > 0 ? <TrendingUp className="w-4 h-4" /> : <TrendingDown className="w-4 h-4" />}
                {Math.abs(notesGrowth).toFixed(1)}% vs previous period
              </div>
            )}
          </div>
        </div>

        {/* Action Items Card */}
        <div className="bg-gradient-to-br from-green-50 to-green-100 rounded-xl shadow-sm border border-success p-6">
          <div className="flex items-center justify-between mb-4">
            <div className="flex items-center gap-3">
              <div className="p-3 bg-success rounded-lg">
                <CheckSquare className="w-6 h-6 text-white" />
              </div>
              <div>
                <h4 className="text-lg font-semibold text-apple-gray-900">Action Items</h4>
                <p className="text-sm text-apple-gray-600">Tasks & To-Dos</p>
              </div>
            </div>
          </div>
          <div className="space-y-3">
            <div>
              <p className="text-3xl font-bold text-apple-gray-900">
                {comparisonView === 'absolute' ? totalActionItems : `${actionItemsPercentage.toFixed(1)}%`}
              </p>
              <p className="text-sm text-apple-gray-600 mt-1">
                {comparisonView === 'absolute' ? 'Total action items created' : 'Of all items'}
              </p>
            </div>
            {actionItemsGrowth !== 0 && (
              <div className={`flex items-center gap-1 text-sm font-medium ${
                actionItemsGrowth > 0 ? 'text-success' : 'text-error'
              }`}>
                {actionItemsGrowth > 0 ? <TrendingUp className="w-4 h-4" /> : <TrendingDown className="w-4 h-4" />}
                {Math.abs(actionItemsGrowth).toFixed(1)}% vs previous period
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Visual Comparison Bar */}
      <div className="bg-surface rounded-xl shadow-sm border border-apple-gray-200 p-6">
        <h4 className="text-sm font-semibold text-apple-gray-900 mb-4">Distribution</h4>
        <div className="relative h-12 bg-apple-gray-100 rounded-lg overflow-hidden">
          <div
            className="absolute left-0 top-0 h-full bg-apple-blue-500 transition-all duration-500"
            style={{ width: `${notesPercentage}%` }}
          />
          <div
            className="absolute right-0 top-0 h-full bg-success-light0 transition-all duration-500"
            style={{ width: `${actionItemsPercentage}%` }}
          />
          <div className="absolute inset-0 flex items-center justify-between px-4">
            <span className="text-sm font-semibold text-white drop-shadow">
              {notesPercentage.toFixed(1)}% Notes
            </span>
            <span className="text-sm font-semibold text-white drop-shadow">
              {actionItemsPercentage.toFixed(1)}% Action Items
            </span>
          </div>
        </div>
      </div>

      {/* Detailed Metrics Grid */}
      <div className="grid grid-cols-3 gap-4">
        <div className="bg-surface rounded-xl shadow-sm border border-apple-gray-200 p-4">
          <div className="flex items-center gap-2 mb-2">
            <Calendar className="w-4 h-4 text-apple-gray-600" />
            <span className="text-sm font-medium text-apple-gray-600">Notes This Week</span>
          </div>
          <p className="text-2xl font-bold text-apple-blue-600">
            {overview.notes_current_week || 0}
          </p>
        </div>

        <div className="bg-surface rounded-xl shadow-sm border border-apple-gray-200 p-4">
          <div className="flex items-center gap-2 mb-2">
            <Calendar className="w-4 h-4 text-apple-gray-600" />
            <span className="text-sm font-medium text-apple-gray-600">Action Items Total</span>
          </div>
          <p className="text-2xl font-bold text-success">
            {totalActionItems}
          </p>
        </div>

        <div className="bg-surface rounded-xl shadow-sm border border-apple-gray-200 p-4">
          <div className="flex items-center gap-2 mb-2">
            <BarChart3 className="w-4 h-4 text-apple-gray-600" />
            <span className="text-sm font-medium text-apple-gray-600">Ratio (Notes:Action Items)</span>
          </div>
          <p className="text-2xl font-bold text-techsales">
            {totalActionItems > 0 ? (totalNotes / totalActionItems).toFixed(1) : '∞'}:1
          </p>
        </div>
      </div>

      {/* Notes by Meeting Type */}
      <div className="bg-surface rounded-xl shadow-sm border border-apple-gray-200 p-6">
        <h4 className="text-sm font-semibold text-apple-gray-900 mb-4">Notes by Meeting Type</h4>
        <p className="text-xs text-apple-gray-500 mb-3">Distribution of notes across meeting types</p>
        <div className="grid grid-cols-3 gap-4">
          <div className="text-center">
            <p className="text-2xl font-bold text-apple-gray-900">{notesStats.by_meeting_type.internal || 0}</p>
            <p className="text-sm text-apple-gray-600 mt-1">Internal</p>
          </div>
          <div className="text-center">
            <p className="text-2xl font-bold text-apple-gray-900">{notesStats.by_meeting_type.online || 0}</p>
            <p className="text-sm text-apple-gray-600 mt-1">Online</p>
          </div>
          <div className="text-center">
            <p className="text-2xl font-bold text-apple-gray-900">{notesStats.by_meeting_type.onsite || 0}</p>
            <p className="text-sm text-apple-gray-600 mt-1">Onsite</p>
          </div>
        </div>
      </div>

      {/* Performance Insights */}
      {performanceMetrics && performanceMetrics.weekly_summary && performanceMetrics.weekly_summary.length > 0 && (
        <div className="bg-gradient-to-br from-purple-50 to-purple-100 rounded-xl shadow-sm border border-techsales p-6">
          <h4 className="text-sm font-semibold text-apple-gray-900 mb-4">Performance Insights</h4>
          <div className="grid grid-cols-2 gap-4">
            <div>
              <p className="text-sm text-apple-gray-600 mb-1">Avg. Notes per Week</p>
              <p className="text-xl font-bold text-apple-gray-900">
                {overview.avg_notes_per_week?.toFixed(1) || '0'}
              </p>
            </div>
            <div>
              <p className="text-sm text-apple-gray-600 mb-1">Internal Discussions</p>
              <p className="text-xl font-bold text-apple-gray-900">
                {performanceMetrics.activity_distribution.internal_percentage?.toFixed(0) || '0'}%
              </p>
            </div>
            <div>
              <p className="text-sm text-apple-gray-600 mb-1">Customer Calls</p>
              <p className="text-xl font-bold text-apple-gray-900">
                {performanceMetrics.activity_distribution.customer_calls_percentage?.toFixed(0) || '0'}%
              </p>
            </div>
            <div>
              <p className="text-sm text-apple-gray-600 mb-1">Onsite Visits</p>
              <p className="text-xl font-bold text-apple-gray-900">
                {performanceMetrics.activity_distribution.onsite_visits_percentage?.toFixed(0) || '0'}%
              </p>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};