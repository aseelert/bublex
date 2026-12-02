interface SparklineProps {
  values: number[];
  className?: string;
}

/** Tiny area+line trend glyph; inherits colour from `text-*` via currentColor. */
export const Sparkline: React.FC<SparklineProps> = ({ values, className = 'text-primary' }) => {
  if (values.length < 2) return null;
  const w = 100;
  const h = 32;
  const pad = 3;
  const max = Math.max(...values, 1);
  const step = (w - pad * 2) / (values.length - 1);
  const pts = values.map((v, i) => [pad + i * step, h - pad - (v / max) * (h - pad * 2)] as const);
  const line = pts.map(([x, y], i) => `${i === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`).join(' ');
  const area = `${line} L${pts[pts.length - 1][0].toFixed(1)},${h} L${pts[0][0].toFixed(1)},${h} Z`;
  const [lx, ly] = pts[pts.length - 1];

  return (
    <svg viewBox={`0 0 ${w} ${h}`} className={`w-full h-8 ${className}`} preserveAspectRatio="none" aria-hidden="true">
      <path d={area} fill="currentColor" opacity="0.12" />
      <path d={line} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
      <circle cx={lx} cy={ly} r="2.5" fill="currentColor" />
    </svg>
  );
};
