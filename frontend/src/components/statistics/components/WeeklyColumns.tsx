import type { WeeklyStats } from '../../../types';

export const MEETING_COLORS = {
  onsite: 'var(--color-success)',
  online: 'var(--color-primary)',
  partner: 'var(--color-techsales-badge)',
  internal: 'var(--g-400)',
} as const;

interface WeeklyColumnsProps {
  weeks: WeeklyStats[];
}

const SEGMENTS = [
  { key: 'onsite_visits', label: 'Onsite', color: MEETING_COLORS.onsite },
  { key: 'customer_calls', label: 'Online', color: MEETING_COLORS.online },
  { key: 'partner_meetings', label: 'Partner', color: MEETING_COLORS.partner },
  { key: 'internal', label: 'Internal', color: MEETING_COLORS.internal },
] as const;

const CHART_H = 150;

/** Stacked weekly columns by meeting type; thin marks, 2px surface gaps, hover tooltips. */
export const WeeklyColumns: React.FC<WeeklyColumnsProps> = ({ weeks }) => {
  const max = Math.max(...weeks.map((w) => w.total_notes || 0), 1);

  return (
    <div>
      <div className="flex items-center gap-4 flex-wrap mb-4">
        {SEGMENTS.map((s) => (
          <span key={s.key} className="inline-flex items-center gap-1.5 text-xs text-apple-gray-600">
            <span className="w-2.5 h-2.5 rounded-sm" style={{ background: s.color }} />
            {s.label}
          </span>
        ))}
      </div>
      <div className="flex items-end justify-between gap-3" style={{ height: CHART_H + 28 }}>
        {weeks.map((w) => {
          const total = w.total_notes || 0;
          const tip = [`${w.week_label}: ${total} notes`, ...SEGMENTS.map((s) => `${s.label}: ${w[s.key] || 0}`)].join('\n');
          return (
            <div key={w.week_start} className="flex-1 flex flex-col items-center justify-end h-full" title={tip}>
              <span className="text-xs font-semibold text-apple-gray-900 tabular-nums mb-1">{total}</span>
              <div className="w-full max-w-[56px] flex flex-col-reverse gap-[2px]" style={{ height: (total / max) * CHART_H }}>
                {SEGMENTS.map((s, i) => {
                  const v = (w[s.key] as number | undefined) || 0;
                  if (!v) return null;
                  return (
                    <div
                      key={s.key}
                      style={{ flex: v, background: s.color, minHeight: 3 }}
                      className={SEGMENTS.slice(i + 1).every((n) => !w[n.key]) ? 'rounded-t' : ''}
                    />
                  );
                })}
              </div>
              <span className={`mt-2 text-[11px] whitespace-nowrap ${w.is_current_week ? 'font-semibold text-primary' : 'text-apple-gray-500'}`}>
                {w.week_label.replace(/, \d{4}$/, '')}
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
};
