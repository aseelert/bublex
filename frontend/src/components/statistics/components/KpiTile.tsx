import { ArrowUpRight, ArrowDownRight, Minus } from 'lucide-react';
import { Sparkline } from './Sparkline';
import { deltaColorClass } from '../../../utils/statistics/trend';

export interface KpiDelta {
  /** Signed change vs. the comparison period, in percent. null = nothing to compare. */
  pct: number | null;
  /** Text after the chip, e.g. "vs last week". */
  label: string;
  /** Set only when more or less is clearly good or bad; counts stay neutral (grey). */
  goodWhen?: 'up' | 'down';
}

interface KpiTileProps {
  label: string;
  value: string | number;
  unit?: string;
  caption?: string;
  icon: React.ElementType;
  tone: 'primary' | 'success' | 'techsales' | 'warning';
  delta?: KpiDelta;
  spark?: number[];
}

const TONES = {
  primary: { chip: 'bg-primary-light text-primary', spark: 'text-primary' },
  success: { chip: 'bg-success-light text-success', spark: 'text-success' },
  techsales: { chip: 'bg-techsales-light text-techsales', spark: 'text-techsales' },
  warning: { chip: 'bg-warning-light text-warning', spark: 'text-warning' },
};

export const KpiTile: React.FC<KpiTileProps> = ({ label, value, unit, caption, icon: Icon, tone, delta, spark }) => {
  const t = TONES[tone];
  const pct = delta?.pct ?? null;
  const DeltaIcon = pct === null || pct === 0 ? Minus : pct > 0 ? ArrowUpRight : ArrowDownRight;
  const deltaColor = deltaColorClass(pct, delta?.goodWhen);

  return (
    <div data-tone={tone} className="st-kpi bg-surface rounded-xl shadow-sm border border-apple-gray-200 p-5 flex flex-col">
      <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-apple-gray-500">
        <span className={`p-1.5 rounded-lg ${t.chip}`}><Icon className="w-3.5 h-3.5" /></span>
        {label}
      </div>
      <div className="mt-3 flex items-baseline gap-1.5">
        <span className="text-4xl font-bold tracking-tight text-apple-gray-900 tabular-nums">{value}</span>
        {unit && <span className="text-sm font-medium text-apple-gray-500">{unit}</span>}
      </div>
      {delta && (
        <div className="mt-1.5 flex items-center gap-1.5 text-xs">
          <span className={`inline-flex items-center gap-0.5 font-semibold ${deltaColor}`}>
            <DeltaIcon className="w-3.5 h-3.5" />
            {pct === null ? 'n/a' : `${pct > 0 ? '+' : ''}${Math.round(pct)}%`}
          </span>
          <span className="text-apple-gray-500">{delta.label}</span>
        </div>
      )}
      {caption && !delta && <div className="mt-1.5 text-xs text-apple-gray-500">{caption}</div>}
      {spark && spark.length > 1 && (
        <div className="mt-auto pt-3">
          <Sparkline values={spark} className={t.spark} />
        </div>
      )}
    </div>
  );
};
