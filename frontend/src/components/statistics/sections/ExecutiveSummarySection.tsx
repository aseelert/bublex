import { growthSentence } from '../../../utils/statistics/trend';
import { FileText, CalendarClock, Building2, ListChecks, Lightbulb } from 'lucide-react';
import { KpiTile, DonutChart, WeeklyColumns, MEETING_COLORS } from '../components';
import type {
  StatisticsOverview,
  NotesStatistics,
  PerformanceMetrics,
  AdvancedStatistics,
  AccountStatisticsResponse,
} from '../../../types';

interface ExecutiveSummarySectionProps {
  overview: StatisticsOverview;
  notesStats: NotesStatistics | null;
  performanceMetrics: PerformanceMetrics | null;
  advancedStats: AdvancedStatistics | null;
  accountStats: AccountStatisticsResponse | null;
}

const pctChange = (current: number, previous: number): number | null =>
  previous > 0 ? ((current - previous) / previous) * 100 : null;

const SectionCard: React.FC<{ title: string; subtitle?: string; className?: string; children: React.ReactNode }> = ({
  title, subtitle, className = '', children,
}) => (
  <div className={`st-card bg-surface rounded-xl shadow-sm border border-apple-gray-200 p-6 ${className}`}>
    <h3 className="text-base font-semibold text-apple-gray-900">{title}</h3>
    {subtitle && <p className="text-xs text-apple-gray-500 mt-0.5">{subtitle}</p>}
    <div className="mt-4">{children}</div>
  </div>
);

export function ExecutiveSummarySection({
  overview, notesStats, performanceMetrics, advancedStats, accountStats,
}: ExecutiveSummarySectionProps) {
  const weekTrend = (notesStats?.by_week ?? []).map((w) => w.count);
  const mt = (notesStats?.by_meeting_type ?? {}) as Partial<NotesStatistics['by_meeting_type']>;
  const online = mt.customer ?? 0;
  const email = mt.email ?? 0;
  const onsite = mt.onsite ?? 0;
  const partner = mt.partner ?? 0;
  const internal = mt.internal ?? 0;
  const generic = mt.generic ?? 0;
  const mixTotal = online + onsite + email + partner + internal + generic;
  const customerFacing = online + onsite;
  const customerShare = mixTotal > 0 ? Math.round((customerFacing / mixTotal) * 100) : 0;

  const activeAccounts = (accountStats?.accounts ?? []).filter((a) => a.total_notes > 0).length;
  const backlog = overview.action_items_open + overview.action_items_in_progress;
  const completionRate =
    overview.total_action_items > 0 ? Math.round((overview.action_items_completed / overview.total_action_items) * 100) : 0;

  const topAccounts = (notesStats?.by_account ?? []).slice(0, 6);
  const topMax = Math.max(...topAccounts.map((a) => a.count), 1);

  const busiestDay = [...(advancedStats?.notes_by_day_of_week ?? [])].sort((a, b) => b.count - a.count)[0];
  const topAccount = topAccounts[0];
  const topShare = topAccount && overview.total_notes > 0 ? Math.round((topAccount.count / overview.total_notes) * 100) : 0;
  const growth = [...(advancedStats?.accounts_with_most_growth ?? [])].sort((a, b) => b.growth - a.growth)[0];

  // Talking points, only the ones the data supports.
  const highlights: string[] = [];
  const weekDelta = pctChange(overview.notes_current_week, overview.notes_last_week);
  if (overview.total_notes > 0) {
    highlights.push(
      `${overview.total_notes} notes captured across ${activeAccounts} account${activeAccounts === 1 ? '' : 's'} — ${
        overview.avg_notes_per_week
      } per week on average over the last 4 weeks.`
    );
  }
  if (weekDelta !== null) {
    highlights.push(
      `This week is ${weekDelta >= 0 ? 'up' : 'down'} ${Math.abs(Math.round(weekDelta))}% on last week (${overview.notes_current_week} vs ${overview.notes_last_week}).`
    );
  }
  if (mixTotal > 0) {
    highlights.push(`${customerShare}% of meetings are customer-facing (${onsite} onsite, ${online} online).`);
  }
  if (topAccount && topAccounts.length > 1) {
    highlights.push(`${topAccount.account_name} gets the most attention with ${topAccount.count} ${topAccount.count === 1 ? "note" : "notes"} (${topShare}% of the total).`);
  }
  if (growth && growth.growth > 0) {
    highlights.push(`Fastest-growing account: ${growth.account_name} (${growthSentence(growth.previous_count, growth.recent_count)}).`);
  }
  if (overview.total_action_items > 0) {
    highlights.push(`${backlog} action item${backlog === 1 ? '' : 's'} still open; ${completionRate}% of all activities completed.`);
  }
  if (busiestDay && busiestDay.count > 0) {
    highlights.push(`${busiestDay.day} is the busiest day for meetings.`);
  }

  return (
    <div className="space-y-6">
      {/* KPI tiles */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <KpiTile
          label="Notes this week"
          value={overview.notes_current_week}
          icon={FileText}
          tone="primary"
          delta={{ pct: weekDelta, label: `vs ${overview.notes_last_week} last week` }}
          spark={weekTrend}
        />
        <KpiTile
          label="Weekly pace"
          value={overview.avg_notes_per_week}
          unit="notes / week"
          icon={CalendarClock}
          tone="techsales"
          caption="Average over the last 4 weeks"
        />
        <KpiTile
          label="Accounts engaged"
          value={activeAccounts}
          unit={`of ${overview.total_accounts}`}
          icon={Building2}
          tone="success"
          caption={`${customerShare}% customer-facing meetings`}
        />
        <KpiTile
          label="Open activities"
          value={backlog}
          unit={`open of ${overview.total_action_items} not archived`}
          icon={ListChecks}
          tone="warning"
          caption={`${completionRate}% completed${overview.action_items_overdue ? ` · ${overview.action_items_overdue} overdue` : ''}${overview.action_items_archived ? ` · ${overview.action_items_archived} archived` : ''}`}
        />
      </div>

      {/* Talking points */}
      {highlights.length > 0 && (
        <div className="st-takeaways rounded-xl border border-apple-gray-200 border-l-4 border-l-primary bg-surface-sunken p-5">
          <div className="flex items-center gap-2 text-sm font-semibold text-apple-gray-900">
            <Lightbulb className="w-4 h-4 text-primary" />
            Key takeaways
          </div>
          <ul className="mt-3 grid grid-cols-1 lg:grid-cols-2 gap-x-8 gap-y-2">
            {highlights.map((h) => (
              <li key={h} className="flex gap-2 text-sm text-apple-gray-700">
                <span className="mt-2 w-1.5 h-1.5 rounded-full bg-primary flex-shrink-0" />
                {h}
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* Weekly rhythm + meeting mix */}
      <div className="grid grid-cols-1 lg:grid-cols-5 gap-6">
        {performanceMetrics && (
          <SectionCard title="Weekly rhythm" subtitle="Notes per week by meeting type — last 5 weeks" className="lg:col-span-3">
            <WeeklyColumns weeks={performanceMetrics.weekly_summary} />
          </SectionCard>
        )}
        <SectionCard title="Meeting mix" subtitle="Selected period" className="lg:col-span-2">
          <DonutChart
            centerLabel="notes"
            slices={[
              { label: 'Onsite', value: onsite, color: MEETING_COLORS.onsite },
              { label: 'Online', value: online, color: MEETING_COLORS.online },
              { label: 'Partner', value: partner, color: MEETING_COLORS.partner },
              { label: 'Internal', value: internal, color: MEETING_COLORS.internal },
              ...(email > 0 ? [{ label: 'E-mail', value: email, color: 'var(--color-warning)' }] : []),
              ...(generic > 0 ? [{ label: 'Unspecified', value: generic, color: 'var(--g-300)' }] : []),
            ]}
          />
        </SectionCard>
      </div>

      {/* Focus accounts + delivery */}
      <div className="grid grid-cols-1 lg:grid-cols-5 gap-6">
        <SectionCard title="Where the attention goes" subtitle="Top accounts by notes — selected period" className="lg:col-span-3">
          {topAccounts.length === 0 ? (
            <p className="text-sm text-apple-gray-500">No notes in this period.</p>
          ) : (
            <ul className="space-y-3">
              {topAccounts.map((a, i) => (
                <li key={a.account_name} title={`${a.account_name}: ${a.count} notes`}>
                  <div className="flex items-center justify-between text-sm mb-1">
                    <span className="text-apple-gray-800 font-medium truncate pr-3">
                      <span className="text-apple-gray-400 tabular-nums mr-2">{i + 1}</span>
                      {a.account_name}
                    </span>
                    <span className="font-semibold text-apple-gray-900 tabular-nums">{a.count}</span>
                  </div>
                  <div className="h-2 rounded-full bg-apple-gray-100">
                    <div className="h-2 rounded-full bg-primary" style={{ width: `${(a.count / topMax) * 100}%` }} />
                  </div>
                </li>
              ))}
            </ul>
          )}
        </SectionCard>

        <SectionCard title="Activity delivery" subtitle="Status of all activities in the period" className="lg:col-span-2">
          {overview.total_action_items === 0 ? (
            <p className="text-sm text-apple-gray-500">No activities in this period.</p>
          ) : (
            <>
              <div className="flex items-baseline gap-2">
                <span className="text-4xl font-bold tracking-tight text-apple-gray-900 tabular-nums">{completionRate}%</span>
                <span className="text-sm text-apple-gray-500">completed</span>
              </div>
              <div className="mt-3 flex h-3 w-full gap-[2px]">
                {[
                  { v: overview.action_items_completed, c: 'var(--color-success)' },
                  { v: overview.action_items_in_progress, c: 'var(--color-warning)' },
                  { v: overview.action_items_open, c: 'var(--color-error)' },
                ].map((s, i) =>
                  s.v > 0 ? <div key={i} className="rounded-sm" style={{ flex: s.v, background: s.c }} /> : null
                )}
              </div>
              <ul className="mt-4 space-y-2 text-sm">
                {[
                  { l: 'Completed', v: overview.action_items_completed, c: 'var(--color-success)' },
                  { l: 'In progress', v: overview.action_items_in_progress, c: 'var(--color-warning)' },
                  { l: 'Open', v: overview.action_items_open, c: 'var(--color-error)' },
                ].map((r) => (
                  <li key={r.l} className="flex items-center gap-2">
                    <span className="w-2.5 h-2.5 rounded-sm" style={{ background: r.c }} />
                    <span className="flex-1 text-apple-gray-700">{r.l}</span>
                    <span className="font-semibold text-apple-gray-900 tabular-nums">{r.v}</span>
                  </li>
                ))}
              </ul>
            </>
          )}
        </SectionCard>
      </div>
    </div>
  );
}
