import { Calendar, TrendingUp, Users, BarChart3, CheckCircle, Clock, Circle, Phone, MapPin, MessageSquare, Handshake } from 'lucide-react';
import { MetricCard, ActionItemStatus, ActivityMetric } from '../components';
import type { StatisticsOverview, ActivitiesStatistics } from '../../../types';

interface OverviewSectionProps {
  overview: StatisticsOverview | null;
  activitiesStats: ActivitiesStatistics | null;
}

export function OverviewSection({ overview, activitiesStats }: OverviewSectionProps) {
  if (!overview && !activitiesStats) return null;

  return (
    <>
      {overview && (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
          <MetricCard title="Total Notes" value={overview.total_notes} icon={Calendar} color="blue" />
          <MetricCard
            title="This Week"
            value={overview.notes_current_week}
            subtitle={`Last week: ${overview.notes_last_week}`}
            icon={TrendingUp}
            color="green"
            trend={overview.notes_current_week >= overview.notes_last_week ? 'up' : 'down'}
          />
          <MetricCard
            title="Weekly Average"
            value={overview.avg_notes_per_week}
            subtitle="Last 4 weeks"
            icon={BarChart3}
            color="purple"
            isDecimal
          />
          <MetricCard title="Action Items" value={overview.total_action_items} subtitle="not archived" icon={Users} color="orange" />
        </div>
      )}

      {overview && overview.total_action_items > 0 && (
        <div className="bg-surface rounded-xl shadow-sm border border-apple-gray-200 p-6">
          <h3 className="text-lg font-semibold text-apple-gray-900 mb-4">Action Items Status</h3>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <ActionItemStatus
              icon={Circle}
              label="Open"
              value={overview.action_items_open}
              total={overview.total_action_items}
              color="red"
            />
            <ActionItemStatus
              icon={Clock}
              label="In Progress"
              value={overview.action_items_in_progress}
              total={overview.total_action_items}
              color="yellow"
            />
            <ActionItemStatus
              icon={CheckCircle}
              label="Completed"
              value={overview.action_items_completed}
              total={overview.total_action_items}
              color="green"
            />
          </div>
        </div>
      )}

      {activitiesStats && (
        <div className="bg-surface rounded-xl shadow-sm border border-apple-gray-200 p-6">
          <h3 className="text-lg font-semibold text-apple-gray-900 mb-4">Meeting Distribution</h3>
          <p className="text-sm text-apple-gray-600 mb-4">Based on note meeting types</p>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
            <ActivityMetric
              icon={Phone}
              label="Customer Calls"
              value={activitiesStats.customer_calls}
              total={activitiesStats.total_activities}
              color="blue"
            />
            <ActivityMetric
              icon={MapPin}
              label="Onsite Visits"
              value={activitiesStats.onsite_visits}
              total={activitiesStats.total_activities}
              color="green"
            />
            <ActivityMetric
              icon={Handshake}
              label="Partner Meetings"
              value={activitiesStats.partner_meetings}
              total={activitiesStats.total_activities}
              color="purple"
            />
            <ActivityMetric
              icon={MessageSquare}
              label="Internal Discussions"
              value={activitiesStats.internal_discussions}
              total={activitiesStats.total_activities}
              color="gray"
            />
          </div>
        </div>
      )}
    </>
  );
}
