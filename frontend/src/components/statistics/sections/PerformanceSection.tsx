import { BarChart3, PieChart, Phone, MapPin, MessageSquare, Handshake } from 'lucide-react';
import { StackedWeekBar, DistributionBar } from '../components';
import type { PerformanceMetrics } from '../../../types';

interface PerformanceSectionProps {
  performanceMetrics: PerformanceMetrics | null;
}

export function PerformanceSection({ performanceMetrics }: PerformanceSectionProps) {
  if (!performanceMetrics) return null;

  // Check if there's any data in weekly summary
  const hasWeeklyData = performanceMetrics.weekly_summary.some(
    week => (week.total || 0) > 0 || (week.count || 0) > 0
  );

  return (
    <>
      {hasWeeklyData && (
        <div className="bg-surface rounded-xl shadow-sm border border-apple-gray-200 p-6">
          <h3 className="text-lg font-semibold text-apple-gray-900 mb-4 flex items-center gap-2">
            <BarChart3 className="w-5 h-5" />
            Weekly Performance Breakdown
          </h3>
          <div className="space-y-3">
            {performanceMetrics.weekly_summary.map((week, index) => (
              <StackedWeekBar key={index} week={week} />
            ))}
          </div>
        </div>
      )}

      <div className="bg-surface rounded-xl shadow-sm border border-apple-gray-200 p-6">
        <h3 className="text-lg font-semibold text-apple-gray-900 mb-4 flex items-center gap-2">
          <PieChart className="w-5 h-5" />
          Overall Note Distribution
        </h3>
        <p className="text-sm text-apple-gray-600 mb-4">Distribution by meeting type</p>
        <div className="space-y-3">
          <DistributionBar
            label="Customer Calls (Online)"
            percentage={performanceMetrics.activity_distribution.customer_calls_percentage}
            color="blue"
            icon={Phone}
          />
          <DistributionBar
            label="Onsite Visits"
            percentage={performanceMetrics.activity_distribution.onsite_visits_percentage}
            color="green"
            icon={MapPin}
          />
          <DistributionBar
            label="Partner Meetings"
            percentage={performanceMetrics.activity_distribution.partner_meetings_percentage}
            color="purple"
            icon={Handshake}
          />
          <DistributionBar
            label="Internal Discussions"
            percentage={performanceMetrics.activity_distribution.internal_percentage}
            color="gray"
            icon={MessageSquare}
          />
        </div>
      </div>
    </>
  );
}
