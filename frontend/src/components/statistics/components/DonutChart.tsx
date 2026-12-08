export interface DonutSlice {
  label: string;
  value: number;
  /** CSS colour (theme variable) used for the arc and legend swatch. */
  color: string;
}

interface DonutChartProps {
  slices: DonutSlice[];
  centerLabel: string;
}

const R = 52;
const C = 2 * Math.PI * R;
const GAP = 2; // px of surface between arcs

export const DonutChart: React.FC<DonutChartProps> = ({ slices, centerLabel }) => {
  const total = slices.reduce((s, x) => s + x.value, 0);
  const visible = slices.filter((s) => s.value > 0);
  let offset = 0;

  return (
    <div className="flex items-center gap-6 flex-wrap">
      <div className="relative w-36 h-36 flex-shrink-0">
        <svg viewBox="0 0 128 128" className="w-full h-full -rotate-90" role="img" aria-label={`${centerLabel}: ${total}`}>
          <circle cx="64" cy="64" r={R} fill="none" stroke="var(--g-100)" strokeWidth="14" />
          {total > 0 &&
            visible.map((s) => {
              const len = (s.value / total) * C;
              const dash = Math.max(len - (visible.length > 1 ? GAP : 0), 0);
              const el = (
                <circle
                  key={s.label}
                  cx="64" cy="64" r={R}
                  fill="none" stroke={s.color} strokeWidth="14"
                  strokeDasharray={`${dash} ${C - dash}`}
                  strokeDashoffset={-offset}
                >
                  <title>{`${s.label}: ${s.value} (${Math.round((s.value / total) * 100)}%)`}</title>
                </circle>
              );
              offset += len;
              return el;
            })}
        </svg>
        <div className="absolute inset-0 flex flex-col items-center justify-center pointer-events-none">
          <span className="text-3xl font-bold text-apple-gray-900 tabular-nums">{total}</span>
          <span className="text-xs text-apple-gray-500">{centerLabel}</span>
        </div>
      </div>
      <ul className="flex-1 min-w-[160px] space-y-2">
        {/* empty categories are left out of the legend */}
        {(visible.length > 0 ? visible : slices).map((s) => (
          <li key={s.label} className="flex items-center gap-2 text-sm">
            <span className="w-2.5 h-2.5 rounded-sm flex-shrink-0" style={{ background: s.color }} />
            <span className="text-apple-gray-700 flex-1">{s.label}</span>
            <span className="font-semibold text-apple-gray-900 tabular-nums">{s.value}</span>
            <span className="w-10 text-right text-xs text-apple-gray-500 tabular-nums">
              {total > 0 ? `${Math.round((s.value / total) * 100)}%` : '–'}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
};
