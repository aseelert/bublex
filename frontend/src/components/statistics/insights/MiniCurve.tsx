import { smoothPath } from '../../../utils/statistics/insights';

/** Tiny trend curve for a list row (last weeks). Colour comes from `currentColor`. */
export function MiniCurve({ values, className = '' }: { values: number[]; className?: string }) {
  const w = 72;
  const h = 22;
  const max = Math.max(1, ...values);
  const pts = values.map((v, i) => [3 + (i * (w - 6)) / Math.max(1, values.length - 1), h - 3 - (v / max) * (h - 6)] as [number, number]);
  const d = smoothPath(pts);
  const last = pts[pts.length - 1];
  return (
    <svg className={`si-mini ${className}`} viewBox={`0 0 ${w} ${h}`} width={w} height={h} aria-hidden="true">
      <path d={d} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
      {last && <circle cx={last[0]} cy={last[1]} r="2.4" fill="currentColor" />}
    </svg>
  );
}
