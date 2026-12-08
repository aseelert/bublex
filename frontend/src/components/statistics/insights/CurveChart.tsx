import { useMemo, useState } from 'react';
import { smoothPath } from '../../../utils/statistics/insights';

export interface CurveSeries {
  key: string;
  label: string;
  color: string;
  values: Array<number | null>;
  /** Soft fill under the curve. */
  area?: boolean;
}

interface Props {
  labels: string[];
  series: CurveSeries[];
  height?: number;
  /** Format a value for the readout, e.g. days. */
  format?: (v: number) => string;
  selected?: number | null;
  onSelect?: (index: number) => void;
  ariaLabel: string;
}

const W = 1000;

/**
 * Smooth multi-series curve chart with a hover readout. Thin lines (2px), no bars, no overlapping labels:
 * the readout sits above the chart, axis labels are thinned to fit. `null` values leave a gap in the line.
 */
export function CurveChart({ labels, series, height = 220, format = (v) => String(v), selected = null, onSelect, ariaLabel }: Props) {
  const [hover, setHover] = useState<number | null>(null);
  const n = labels.length;
  const max = useMemo(() => {
    const m = Math.max(1, ...series.flatMap((s) => s.values.map((v) => v ?? 0)));
    return m <= 4 ? m : Math.ceil(m / 4) * 4; // round up so the grid reads 0 / 25% / 50% / 75% / 100%
  }, [series]);
  const x = (i: number) => (n <= 1 ? W / 2 : ((i + 0.5) / n) * W);
  const y = (v: number) => height - 6 - (v / max) * (height - 16);
  const active = hover ?? selected;
  const every = Math.max(1, Math.ceil(n / 10));

  return (
    <div className="si-curve" role="img" aria-label={ariaLabel}>
      <div className="si-readout" aria-live="polite">
        {active !== null && labels[active] !== undefined ? (
          <>
            <b>Week of {labels[active]}</b>
            {series.map((s) => (
              <span key={s.key}><i style={{ background: s.color }} />{s.label}: <b>{s.values[active] === null ? 'n/a' : format(s.values[active] as number)}</b></span>
            ))}
          </>
        ) : (
          <span className="si-hint">Point at a week to read it{onSelect ? ', click for the days' : ''}.</span>
        )}
      </div>
      <div className="si-curve-body" style={{ height }}>
        <div className="si-yaxis" aria-hidden="true">
          {[1, 0.5, 0].map((t) => <span key={t} style={{ top: `${(1 - t) * 100}%` }}>{Math.round(max * t)}</span>)}
        </div>
        <div className="si-plot">
          <svg viewBox={`0 0 ${W} ${height}`} preserveAspectRatio="none" aria-hidden="true">
            <defs>
              {series.filter((s) => s.area).map((s) => (
                <linearGradient key={s.key} id={`si-g-${s.key}`} x1="0" x2="0" y1="0" y2="1">
                  <stop offset="0" stopColor={s.color} stopOpacity="0.28" />
                  <stop offset="1" stopColor={s.color} stopOpacity="0" />
                </linearGradient>
              ))}
            </defs>
            {[0, 0.25, 0.5, 0.75, 1].map((t) => (
              <line key={t} x1="0" x2={W} y1={y(max * t)} y2={y(max * t)} className="si-grid" vectorEffect="non-scaling-stroke" />
            ))}
            {series.map((s) => {
              const pts = s.values.map((v, i) => (v === null ? null : ([x(i), y(v)] as [number, number])));
              const d = smoothPath(pts);
              const first = pts.find(Boolean);
              const last = [...pts].reverse().find(Boolean);
              return (
                <g key={s.key}>
                  {s.area && first && last && d && !d.includes('M', 1) && (
                    <path d={`${d} L${last[0].toFixed(1)},${height - 6} L${first[0].toFixed(1)},${height - 6} Z`} fill={`url(#si-g-${s.key})`} />
                  )}
                  <path d={d} fill="none" stroke={s.color} strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
                </g>
              );
            })}
          </svg>
          {active !== null && n > 0 && (
            <>
              <span className="si-guide" style={{ left: `${((active + 0.5) / n) * 100}%` }} />
              {series.map((s) => (s.values[active] === null ? null : (
                <span key={s.key} className="si-dot" style={{ left: `${((active + 0.5) / n) * 100}%`, top: `${(y(s.values[active] as number) / height) * 100}%`, borderColor: s.color }} />
              )))}
            </>
          )}
          <div className="si-hit" onMouseLeave={() => setHover(null)}>
            {labels.map((l, i) => (
              <button
                key={`${l}-${i}`}
                type="button"
                tabIndex={onSelect ? 0 : -1}
                aria-label={`Week of ${l}: ${series.map((s) => `${s.label} ${s.values[i] === null ? 'n/a' : format(s.values[i] as number)}`).join(', ')}`}
                onMouseEnter={() => setHover(i)}
                onFocus={() => setHover(i)}
                onBlur={() => setHover(null)}
                onClick={() => onSelect?.(i)}
                disabled={!onSelect}
              />
            ))}
          </div>
        </div>
      </div>
      <div className="si-xaxis" aria-hidden="true">
        {labels.map((l, i) => <span key={`${l}-${i}`} style={{ visibility: i % every === 0 ? 'visible' : 'hidden' }}>{l}</span>)}
      </div>
    </div>
  );
}
