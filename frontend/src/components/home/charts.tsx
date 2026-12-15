/**
 * Small charts for the Home dashboard cards: donut, horizontal bars, vertical bars, line/area. SVG and CSS only,
 * animated on mount and on change (bars grow, the donut and the line draw in), still with prefers-reduced-motion.
 * Colours come from a soft palette that works in light and dark.
 */
import { useEffect, useId, useState } from 'react';

export const PALETTE = ['#6D5DF6', '#F59E0B', '#22A06B', '#E5536B', '#2B9BD8', '#A26BE0', '#7A8699', '#D97757'];

export interface Datum { label: string; value: number; color?: string; sub?: string; onClick?: () => void }

/** True one frame after mount, so CSS transitions run from 0 to the value. */
function useMounted() {
  const [on, setOn] = useState(false);
  useEffect(() => { const t = requestAnimationFrame(() => setOn(true)); return () => cancelAnimationFrame(t); }, []);
  return on;
}

export function Donut({ data, center, centerSub }: { data: Datum[]; center?: string | number; centerSub?: string }) {
  const on = useMounted();
  const total = data.reduce((s, d) => s + d.value, 0);
  const r = 42; const c = 2 * Math.PI * r;
  let acc = 0;
  return (
    <div className="dc-donut">
      <svg viewBox="0 0 110 110" role="img" aria-label={data.map((d) => `${d.label} ${d.value}`).join(', ')}>
        <circle cx="55" cy="55" r={r} className="dc-donut-track" />
        {total > 0 && data.map((d, i) => {
          const len = (d.value / total) * c;
          const seg = (
            <circle key={d.label} cx="55" cy="55" r={r} className="dc-donut-seg"
              stroke={d.color ?? PALETTE[i % PALETTE.length]}
              strokeDasharray={`${on ? Math.max(0, len - 1.5) : 0} ${c}`}
              strokeDashoffset={-acc} transform="rotate(-90 55 55)" onClick={d.onClick}>
              <title>{`${d.label}: ${d.value}`}</title>
            </circle>
          );
          acc += len;
          return seg;
        })}
        <text x="55" y="53" className="dc-donut-num">{center ?? total}</text>
        {centerSub && <text x="55" y="68" className="dc-donut-sub">{centerSub}</text>}
      </svg>
      <ul className="dc-legend">
        {data.map((d, i) => (
          <li key={d.label}>
            <button type="button" onClick={d.onClick} disabled={!d.onClick}>
              <i style={{ background: d.color ?? PALETTE[i % PALETTE.length] }} />
              <span>{d.label}</span>
              <b>{d.value}</b>
              <small>{total ? `${Math.round((d.value / total) * 100)}%` : ''}</small>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Ranked horizontal bars: label and number on one line, the bar below. */
export function Bars({ data, format = (v) => String(v) }: { data: Datum[]; format?: (v: number) => string }) {
  const on = useMounted();
  const max = Math.max(1, ...data.map((d) => d.value));
  return (
    <ul className="dc-bars">
      {data.map((d, i) => (
        <li key={d.label}>
          <button type="button" onClick={d.onClick} disabled={!d.onClick}>
            <span className="dc-bars-h"><span className="dc-bars-l">{d.label}{d.sub && <small>{d.sub}</small>}</span><b>{format(d.value)}</b></span>
            <span className="dc-bars-t"><i style={{ width: on ? `${(d.value / max) * 100}%` : 0, background: d.color ?? PALETTE[i % PALETTE.length] }} /></span>
          </button>
        </li>
      ))}
    </ul>
  );
}

export interface Series { key: string; label: string; color: string; values: number[] }

/** Vertical grouped bars over time (one group per label). */
export function Columns({ labels, series }: { labels: string[]; series: Series[] }) {
  const on = useMounted();
  const max = Math.max(1, ...series.flatMap((s) => s.values));
  return (
    <div className="dc-cols" role="img" aria-label={series.map((s) => s.label).join(', ')}>
      {labels.map((l, i) => (
        <div key={l + i} className="dc-col" title={`${l}: ${series.map((s) => `${s.label} ${s.values[i] ?? 0}`).join(', ')}`}>
          <div className="dc-col-bars">
            {series.map((s) => <i key={s.key} style={{ height: on ? `${((s.values[i] ?? 0) / max) * 100}%` : 0, background: s.color }} />)}
          </div>
        </div>
      ))}
    </div>
  );
}

/** Smooth lines (monotone curve) with a soft area under the first series; draws itself in. */
export function Lines({ labels, series, area = true }: { labels: string[]; series: Series[]; area?: boolean }) {
  const id = useId().replace(/:/g, '');
  const W = 300; const H = 110; const pad = 6;
  const max = Math.max(1, ...series.flatMap((s) => s.values));
  const x = (i: number) => pad + (labels.length <= 1 ? 0 : (i / (labels.length - 1)) * (W - 2 * pad));
  const y = (v: number) => H - pad - (v / max) * (H - 2 * pad);
  const path = (vals: number[]) => smoothPath(vals.map((v, i) => [x(i), y(v)]));
  return (
    <svg className="dc-lines" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" role="img" aria-label={series.map((s) => s.label).join(', ')}>
      <defs>
        {series.map((s) => (
          <linearGradient key={s.key} id={`${id}-${s.key}`} x1="0" x2="0" y1="0" y2="1">
            <stop offset="0%" stopColor={s.color} stopOpacity="0.28" /><stop offset="100%" stopColor={s.color} stopOpacity="0" />
          </linearGradient>
        ))}
      </defs>
      {[0.25, 0.5, 0.75].map((f) => <line key={f} x1={pad} x2={W - pad} y1={pad + f * (H - 2 * pad)} y2={pad + f * (H - 2 * pad)} className="dc-grid" />)}
      {series.map((s, si) => (
        <g key={s.key}>
          {area && si === 0 && s.values.length > 1 && (
            <path d={`${path(s.values)} L ${x(s.values.length - 1)} ${H - pad} L ${x(0)} ${H - pad} Z`} fill={`url(#${id}-${s.key})`} className="dc-area" />
          )}
          <path d={path(s.values)} stroke={s.color} className="dc-line" />
        </g>
      ))}
    </svg>
  );
}

/** A monotone cubic path through the points (no overshoot, unlike a plain spline). */
export function smoothPath(pts: [number, number][]): string {
  if (pts.length === 0) return '';
  if (pts.length === 1) return `M ${pts[0][0]} ${pts[0][1]}`;
  const n = pts.length;
  const dx = (i: number) => pts[i + 1][0] - pts[i][0];
  const slope = (i: number) => (pts[i + 1][1] - pts[i][1]) / (dx(i) || 1);
  const m: number[] = new Array(n);
  m[0] = slope(0); m[n - 1] = slope(n - 2);
  for (let i = 1; i < n - 1; i += 1) {
    const a = slope(i - 1); const b = slope(i);
    m[i] = a * b <= 0 ? 0 : (a + b) / 2;
  }
  let d = `M ${pts[0][0]} ${pts[0][1]}`;
  for (let i = 0; i < n - 1; i += 1) {
    const h = dx(i) / 3;
    d += ` C ${pts[i][0] + h} ${pts[i][1] + m[i] * h}, ${pts[i + 1][0] - h} ${pts[i + 1][1] - m[i + 1] * h}, ${pts[i + 1][0]} ${pts[i + 1][1]}`;
  }
  return d;
}

/**
 * A half-circle gauge like Salesforce's: the arc fills from left to `value` of `max`, coloured bands behind it
 * (red / amber / green by default), a needle, the value in the middle and min / max at the ends.
 */
export function Gauge({ value, max, label, format = (v) => String(v), bands = [0.5, 0.8], lowIsGood = false, showShare = true }: {
  value: number; max: number; label?: string; format?: (v: number) => string; bands?: [number, number] | number[];
  /** Adds the share in percent after the label; off when the value itself is a percentage. */
  showShare?: boolean;
  /** For numbers where less is better (overdue): the bands run green, amber, red. */
  lowIsGood?: boolean;
}) {
  const on = useMounted();
  const share = max > 0 ? Math.max(0, Math.min(1, value / max)) : 0;
  const R = 70; const cx = 90; const cy = 86;
  const pt = (f: number, r = R) => [cx - r * Math.cos(Math.PI * f), cy - r * Math.sin(Math.PI * f)] as const;
  const arc = (a: number, b: number) => { const [x1, y1] = pt(a); const [x2, y2] = pt(b); return `M ${x1} ${y1} A ${R} ${R} 0 0 1 ${x2} ${y2}`; };
  const [b1, b2] = [bands[0] ?? 0.5, bands[1] ?? 0.8];
  const f = on ? share : 0;
  const [nx, ny] = pt(f, R - 16);
  return (
    <div className="dc-gauge">
      <svg viewBox="0 0 180 104" role="img" aria-label={`${label ?? 'Value'}: ${format(value)} of ${format(max)}`}>
        <path d={arc(0, 1)} className="dc-gauge-track" />
        <path d={arc(0, b1)} className="dc-gauge-band" stroke={lowIsGood ? '#22A06B' : '#E5536B'} />
        <path d={arc(b1, b2)} className="dc-gauge-band" stroke="#E3A21A" />
        <path d={arc(b2, 1)} className="dc-gauge-band" stroke={lowIsGood ? '#E5536B' : '#22A06B'} />
        <path d={arc(0, Math.max(0.001, f))} className="dc-gauge-fill" />
        <line x1={cx} y1={cy} x2={nx} y2={ny} className="dc-gauge-needle" />
        <circle cx={cx} cy={cy} r="5" className="dc-gauge-hub" />
        <text x={cx} y={cy - 22} className="dc-gauge-num">{format(value)}</text>
        <text x={cx - R} y={cy + 14} className="dc-gauge-end">0</text>
        <text x={cx + R} y={cy + 14} className="dc-gauge-end">{format(max)}</text>
      </svg>
      {label && <p className="dc-gauge-l">{label}{showShare && <> <b>{Math.round(share * 100)}%</b></>}</p>}
    </div>
  );
}

/** A funnel: one centred bar per step, width by value, label and value inside. */
export function Funnel({ data, format = (v) => String(v), minShare = 38 }: { data: Datum[]; format?: (v: number) => string; minShare?: number }) {
  const on = useMounted();
  const max = Math.max(1, ...data.map((d) => d.value));
  return (
    <ol className="dc-funnel">
      {data.map((d, i) => (
        <li key={d.label}>
          <button type="button" onClick={d.onClick} disabled={!d.onClick} style={{ width: on ? `${Math.max(minShare, (d.value / max) * 100)}%` : `${minShare}%`, background: d.color ?? PALETTE[i % PALETTE.length] }}>
            <span>{d.label}</span><b>{format(d.value)}</b>
          </button>
        </li>
      ))}
    </ol>
  );
}

/** Big number tiles in a responsive grid (a tinted block per value). */
export function Tiles({ data, format = (v) => String(v) }: { data: Datum[]; format?: (v: number) => string }) {
  return (
    <div className="dc-tiles">
      {data.map((d, i) => (
        <button key={d.label} type="button" onClick={d.onClick} disabled={!d.onClick} style={{ ['--t' as string]: d.color ?? PALETTE[i % PALETTE.length] }}>
          <b>{format(d.value)}</b><span>{d.label}</span>{d.sub && <small>{d.sub}</small>}
        </button>
      ))}
    </div>
  );
}

/** A tiny line for a row: the trend of a few values. */
export function Sparkline({ values, color = PALETTE[0] }: { values: number[]; color?: string }) {
  if (values.length < 2) return null;
  const W = 64; const H = 20; const max = Math.max(1, ...values);
  const pts: [number, number][] = values.map((v, i) => [(i / (values.length - 1)) * W, H - 2 - (v / max) * (H - 4)]);
  return <svg className="dc-spark" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" aria-hidden="true"><path d={smoothPath(pts)} stroke={color} fill="none" strokeWidth="2" strokeLinecap="round" vectorEffect="non-scaling-stroke" /></svg>;
}

/* ---- cards-a: columns with labels and tiles with a sparkline ---- */

export interface ColumnDatum {
  label: string;
  /** One segment per part, stacked bottom to top; one part is a plain column. */
  parts: Array<{ value: number; color: string; name?: string }>;
  onClick?: () => void;
  /** Dimmed (an "everything beyond" edge column). */
  muted?: boolean;
}

/** Vertical (stacked) columns with the value on top and a label below; grows in; every column can be clicked. */
export function StackedColumns({ data, tall = false, rotate = false }: { data: ColumnDatum[]; tall?: boolean; rotate?: boolean }) {
  const on = useMounted();
  const totals = data.map((d) => d.parts.reduce((s, p) => s + p.value, 0));
  const max = Math.max(1, ...totals);
  return (
    <div className={`dc-stack${tall ? ' is-tall' : ''}${rotate ? ' is-rot' : ''}`} role="img"
      aria-label={data.map((d, i) => `${d.label} ${totals[i]}`).join(', ')}>
      {data.map((d, i) => (
        <button key={d.label + i} type="button" className={d.muted ? 'is-muted' : undefined} onClick={d.onClick} disabled={!d.onClick}
          title={`${d.label}: ${d.parts.map((p) => `${p.name ? `${p.name} ` : ''}${p.value}`).join(', ')}`}>
          <b>{totals[i] || ''}</b>
          <span className="dc-stack-bar">
            {d.parts.map((p, k) => <i key={k} style={{ height: on ? `${(p.value / max) * 100}%` : 0, background: p.color }} />)}
          </span>
          <em>{d.label}</em>
        </button>
      ))}
    </div>
  );
}

export interface SparkTile { label: string; value: number | string; sub?: string; color?: string; spark?: number[]; onClick?: () => void }

/** Big number tiles that carry a small curve of the last values (trend, per week). */
export function SparkTiles({ data }: { data: SparkTile[] }) {
  return (
    <div className="dc-tiles dc-sparktiles">
      {data.map((d, i) => {
        const color = d.color ?? PALETTE[i % PALETTE.length];
        return (
          <button key={d.label} type="button" onClick={d.onClick} disabled={!d.onClick} style={{ ['--t' as string]: color }}>
            <span>{d.label}</span>
            <b>{d.value}</b>
            {d.sub && <small>{d.sub}</small>}
            {d.spark && d.spark.length > 1 && <Sparkline values={d.spark} color={color} />}
          </button>
        );
      })}
    </div>
  );
}

/** A donut like `Donut`, but the legend shows each value through `format` (amounts as money) and a count line. */
export function DonutFmt({ data, center, centerSub, format = (v) => String(v) }: { data: Datum[]; center?: string | number; centerSub?: string; format?: (v: number) => string }) {
  const on = useMounted();
  const total = data.reduce((s, d) => s + d.value, 0);
  const r = 42; const c = 2 * Math.PI * r;
  let acc = 0;
  return (
    <div className="dc-donut dc-donut-fmt">
      <svg viewBox="0 0 110 110" role="img" aria-label={data.map((d) => `${d.label} ${format(d.value)}`).join(', ')}>
        <circle cx="55" cy="55" r={r} className="dc-donut-track" />
        {total > 0 && data.map((d, i) => {
          const len = (d.value / total) * c;
          const seg = (
            <circle key={d.label} cx="55" cy="55" r={r} className="dc-donut-seg" stroke={d.color ?? PALETTE[i % PALETTE.length]}
              strokeDasharray={`${on ? Math.max(0, len - 1.5) : 0} ${c}`} strokeDashoffset={-acc} transform="rotate(-90 55 55)" onClick={d.onClick}>
              <title>{`${d.label}: ${format(d.value)}`}</title>
            </circle>
          );
          acc += len;
          return seg;
        })}
        <text x="55" y="53" className={`dc-donut-num${String(center ?? format(total)).length > 4 ? ' is-long' : ''}`}>{center ?? format(total)}</text>
        {centerSub && <text x="55" y="68" className="dc-donut-sub">{centerSub}</text>}
      </svg>
      <ul className="dc-legend dc-legend-fmt">
        {data.map((d, i) => (
          <li key={d.label}>
            <button type="button" onClick={d.onClick} disabled={!d.onClick}>
              <i style={{ background: d.color ?? PALETTE[i % PALETTE.length] }} />
              <span>{d.label}</span>
              <b>{format(d.value)}</b>
              <small>{total ? `${Math.round((d.value / total) * 100)}%` : ''}</small>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
