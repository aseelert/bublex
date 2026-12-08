import { growthLabel } from '../../../utils/statistics/trend';
import {
  Calendar,
  TrendingUp,
  TrendingDown,
  Activity,
  Tag,
  BarChart3,
  Award,
  FileText,
  CheckCircle,
} from 'lucide-react';
import { rowButtonProps } from '../../../utils/a11y';
import type { AdvancedStatistics } from '../../../types';

interface AdvancedChartsSectionProps {
  advancedStats: AdvancedStatistics | null;
}

export function AdvancedChartsSection({ advancedStats }: AdvancedChartsSectionProps) {
  if (!advancedStats) return null;

  return (
    <>
      {/* Day of Week Pattern */}
      <div className="bg-surface rounded-xl shadow-sm border border-apple-gray-200 p-6">
        <h3 className="text-lg font-semibold text-apple-gray-900 mb-4 flex items-center gap-2">
          <Calendar className="w-5 h-5" />
          Activity by Day of Week
        </h3>
        <p className="text-sm text-apple-gray-600 mb-4">Identify your most productive days</p>
        <div className="space-y-2">
          {advancedStats.notes_by_day_of_week
            .filter((day) => day.count > 0)
            .map((day, index) => {
              const maxCount = Math.max(...advancedStats.notes_by_day_of_week.filter(d => d.count > 0).map((d) => d.count));
              const percentage = maxCount > 0 ? (day.count / maxCount) * 100 : 0;
              return (
                <div key={index} className="space-y-1">
                  <div className="flex items-center justify-between text-sm">
                    <span className="text-apple-gray-700 font-medium w-24">{day.day}</span>
                    <span className="font-semibold text-apple-gray-900">{day.count}</span>
                  </div>
                  <div className="w-full bg-apple-gray-100 rounded-full h-2">
                    <div
                      className="bg-apple-blue-600 h-2 rounded-full transition-all duration-300"
                      style={{ width: `${percentage}%` }}
                    />
                  </div>
                </div>
              );
            })}
        </div>
      </div>

      {/* Account Growth Trends */}
      {advancedStats.accounts_with_most_growth.length > 0 && (
        <div className="bg-surface rounded-xl shadow-sm border border-apple-gray-200 p-6">
          <h3 className="text-lg font-semibold text-apple-gray-900 mb-4 flex items-center gap-2">
            <TrendingUp className="w-5 h-5" />
            Account Growth Trends
          </h3>
          <p className="text-sm text-apple-gray-600 mb-4">Last 30 days vs previous 30 days</p>
          <div className="space-y-3">
            {advancedStats.accounts_with_most_growth.map((account, index) => (
              <div key={index} className="flex items-center justify-between p-3 rounded-lg hover:bg-apple-gray-50">
                <div className="flex-1">
                  <div className="text-sm font-medium text-apple-gray-900">{account.account_name}</div>
                  <div className="text-xs text-apple-gray-600">
                    Recent: {account.recent_count} | Previous: {account.previous_count}
                  </div>
                </div>
                <div
                  className={`flex items-center gap-1 text-sm font-semibold ${
                    account.previous_count === 0 && account.recent_count > 0 ? 'text-primary' : 'text-apple-gray-600'
                  }`}
                >
                  {account.growth > 0 ? (
                    <TrendingUp className="w-4 h-4" />
                  ) : account.growth < 0 ? (
                    <TrendingDown className="w-4 h-4" />
                  ) : null}
                  {growthLabel(account.previous_count, account.recent_count, account.growth)}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* 12-Month Activity Heatmap */}
      <div className="bg-surface rounded-xl shadow-sm border border-apple-gray-200 p-6">
        <h3 className="text-lg font-semibold text-apple-gray-900 mb-4 flex items-center gap-2">
          <Activity className="w-5 h-5" />
          12-Month Activity Heatmap
        </h3>
        <div className="space-y-2">
          {advancedStats.activity_heatmap
            .filter((m) => m.total > 0)
            .map((month, index) => (
              <div key={index} className="space-y-1">
                <div className="flex items-center justify-between text-sm">
                  <span className="text-apple-gray-700 font-medium">{month.month}</span>
                  <span className="text-apple-gray-900 font-semibold">{month.total}</span>
                </div>
                <div className="flex w-full h-6 rounded-lg overflow-hidden bg-apple-gray-200">
                  {month.onsite > 0 && (
                    <div
                      className="bg-success-light flex items-center justify-center text-white text-xs"
                      style={{ width: `${(month.onsite / month.total) * 100}%` }}
                      title={`Onsite: ${month.onsite}`}
                    >
                      {(month.onsite / month.total) * 100 > 15 && month.onsite}
                    </div>
                  )}
                  {month.online > 0 && (
                    <div
                      className="bg-apple-blue-500 flex items-center justify-center text-white text-xs"
                      style={{ width: `${(month.online / month.total) * 100}%` }}
                      title={`Calls: ${month.online}`}
                    >
                      {(month.online / month.total) * 100 > 15 && month.online}
                    </div>
                  )}
                  {month.internal > 0 && (
                    <div
                      className="bg-apple-gray-500 flex items-center justify-center text-white text-xs"
                      style={{ width: `${(month.internal / month.total) * 100}%` }}
                      title={`Internal: ${month.internal}`}
                    >
                      {(month.internal / month.total) * 100 > 15 && month.internal}
                    </div>
                  )}
                </div>
              </div>
            ))}
        </div>
      </div>

      {/* Top Tags */}
      {advancedStats.tags_frequency.length > 0 && (
        <div className="bg-surface rounded-xl shadow-sm border border-apple-gray-200 p-6">
          <h3 className="text-lg font-semibold text-apple-gray-900 mb-4 flex items-center gap-2">
            <Tag className="w-5 h-5" />
            Most Used Tags
          </h3>
          <div className="flex flex-wrap gap-2">
            {advancedStats.tags_frequency.map((tag, index) => (
              <div
                key={index}
                className="px-3 py-2 bg-apple-blue-50 text-apple-blue-700 rounded-lg border border-apple-blue-200"
              >
                <span className="text-sm font-medium">{tag.tag}</span>
                <span className="ml-2 text-xs font-semibold">{tag.count}</span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Quarterly Performance */}
      <div className="bg-surface rounded-xl shadow-sm border border-apple-gray-200 p-6">
        <h3 className="text-lg font-semibold text-apple-gray-900 mb-4 flex items-center gap-2">
          <BarChart3 className="w-5 h-5" />
          Quarterly Performance (Calendar Quarters)
        </h3>
        <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
          {advancedStats.quarterly_comparison.map((quarter, index) => (
            <div key={index} className="text-center p-4 bg-apple-gray-50 rounded-lg">
              <div className="text-3xl font-bold text-apple-gray-900 mb-1">{quarter.count}</div>
              <div className="text-sm font-semibold text-apple-gray-700">{quarter.quarter}</div>
              <div className="text-xs text-apple-gray-500 mt-1">
                {quarter.quarter_num === 1 && 'Jan-Mar'}
                {quarter.quarter_num === 2 && 'Apr-Jun'}
                {quarter.quarter_num === 3 && 'Jul-Sep'}
                {quarter.quarter_num === 4 && 'Oct-Dec'}
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Account Engagement Score */}
      {advancedStats.engagement_scores.length > 0 && (
        <div className="bg-surface rounded-xl shadow-sm border border-apple-gray-200 p-6">
          <h3 className="text-lg font-semibold text-apple-gray-900 mb-4 flex items-center gap-2">
            <Award className="w-5 h-5" />
            Account Engagement Score
          </h3>
          <p className="text-sm text-apple-gray-600 mb-4">
            Combined score: Notes + Action Items (absolute values)
          </p>
          <div className="space-y-3">
            {advancedStats.engagement_scores.map((account, index) => {
              const maxScore = Math.max(...advancedStats.engagement_scores.map((a) => a.engagement_score));
              const percentage = maxScore > 0 ? (account.engagement_score / maxScore) * 100 : 0;
              return (
                <div key={index} className="space-y-1">
                  <div className="flex items-center justify-between text-sm">
                    <span className="text-apple-gray-900 font-medium">{account.account_name}</span>
                    <div className="flex items-center gap-3 text-xs text-apple-gray-600">
                      <span className="flex items-center gap-1">
                        <FileText className="w-3 h-3" /> {account.notes_count}
                      </span>
                      <span className="flex items-center gap-1">
                        <CheckCircle className="w-3 h-3" /> {account.action_items_count}
                      </span>
                      <span className="font-semibold text-apple-gray-900">{account.engagement_score}</span>
                    </div>
                  </div>
                  <div className="w-full bg-apple-gray-100 rounded-full h-2">
                    <div
                      className="bg-techsales h-2 rounded-full transition-all duration-300"
                      style={{ width: `${percentage}%` }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Account Heatmap Treemap */}
      {advancedStats.account_heatmap && advancedStats.account_heatmap.length > 0 && (
        <div className="bg-surface rounded-xl shadow-sm border border-apple-gray-200 p-6">
          <h3 className="text-lg font-semibold text-apple-gray-900 mb-4 flex items-center gap-2">
            <Activity className="w-5 h-5" />
            Account Activity Heatmap (Treemap)
          </h3>
          <p className="text-sm text-apple-gray-600 mb-4">
            Tile size represents activity volume, color represents intensity
          </p>
          <div className="grid grid-cols-2 md:grid-cols-4 lg:grid-cols-6 gap-2 auto-rows-fr">
            {advancedStats.account_heatmap.map((account, index) => {
              const maxActivity = Math.max(...advancedStats.account_heatmap!.map((a) => a.total_activity));
              const totalActivity = advancedStats.account_heatmap!.reduce((sum, a) => sum + a.total_activity, 0);
              const intensity = maxActivity > 0 ? account.total_activity / maxActivity : 0;
              const sizePercent = totalActivity > 0 ? (account.total_activity / totalActivity) * 100 : 0;
              let colSpan = 1;
              let rowSpan = 1;
              if (sizePercent > 25) {
                colSpan = 2;
                rowSpan = 2;
              } else if (sizePercent > 15) {
                colSpan = 2;
                rowSpan = 1;
              } else if (sizePercent > 8) {
                colSpan = 1;
                rowSpan = 1;
              }
              const getColor = (i: number) => {
                if (i > 0.8) return 'bg-error text-white border-red-700';
                if (i > 0.6) return 'bg-warning text-white border-orange-600';
                if (i > 0.4) return 'bg-warning text-white border-warning';
                if (i > 0.2) return 'bg-success text-white border-green-600';
                return 'bg-info text-white border-primary';
              };
              const getFontSize = () => {
                if (colSpan === 2 && rowSpan === 2) return 'text-4xl';
                if (colSpan === 2) return 'text-2xl';
                return 'text-xl';
              };
              return (
                <div
                  key={index}
                  className={`p-3 rounded-lg border-2 ${getColor(intensity)} transition-all hover:scale-105 hover:shadow-lg cursor-pointer flex flex-col justify-center items-center min-h-[100px]`}
                  style={{ gridColumn: `span ${colSpan}`, gridRow: `span ${rowSpan}` }}
                  title={`${account.account_name}: ${account.total_activity} total (${account.notes_count} notes, ${account.action_items_count} action items)`}
                  {...rowButtonProps(() => { window.location.href = `/?account=${account.account_id}`; })}
                >
                  <div className={`${getFontSize()} font-bold mb-1`}>{account.total_activity}</div>
                  <div
                    className={`text-xs font-semibold text-center ${colSpan > 1 ? 'line-clamp-2' : 'line-clamp-1'} px-1`}
                  >
                    {account.account_name}
                  </div>
                  {colSpan > 1 && (
                    <div className="text-xs opacity-90 mt-1 flex items-center justify-center gap-2">
                      <span className="flex items-center gap-0.5">
                        <FileText className="w-3 h-3" /> {account.notes_count}
                      </span>
                      <span>|</span>
                      <span className="flex items-center gap-0.5">
                        <CheckCircle className="w-3 h-3" /> {account.action_items_count}
                      </span>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
          <div className="mt-4 flex items-center justify-center gap-4 text-xs text-apple-gray-600">
            <div className="flex items-center gap-1">
              <div className="w-4 h-4 bg-info rounded" />
              <span>Low</span>
            </div>
            <div className="flex items-center gap-1">
              <div className="w-4 h-4 bg-success rounded" />
              <span>Medium-Low</span>
            </div>
            <div className="flex items-center gap-1">
              <div className="w-4 h-4 bg-warning rounded" />
              <span>Medium</span>
            </div>
            <div className="flex items-center gap-1">
              <div className="w-4 h-4 bg-warning rounded" />
              <span>Medium-High</span>
            </div>
            <div className="flex items-center gap-1">
              <div className="w-4 h-4 bg-error rounded" />
              <span>High</span>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
