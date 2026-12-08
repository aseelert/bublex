import { smoothPath } from '../../../utils/statistics/insights';
import type { NotesStatistics } from '../../../types';

/** Six months of notes as one smooth curve with the value above each point. */
export function NotesTrendSection({ notesStats }: { notesStats: NotesStatistics | null }) {
  if (!notesStats) return null;
  const months = notesStats.by_month;
  if (months.every((m) => m.count === 0)) return null;
  const w = 600;
  const h = 150;
  const max = Math.max(...months.map((m) => m.count), 1);
  const pts = months.map((m, i) => [(i + 0.5) * (w / months.length), h - 24 - (m.count / max) * (h - 56)] as [number, number]);
  const d = smoothPath(pts);
  return (
    <section className="si-card" aria-label="Six month trend">
      <header className="si-card-h"><h3>Six-month trend</h3><p>Notes per month.</p></header>
      <svg className="si-trend6" viewBox={`0 0 ${w} ${h}`} role="img" aria-label="Notes per month for the last six months">
        <path d={`${d} L${pts[pts.length - 1][0]},${h - 24} L${pts[0][0]},${h - 24} Z`} className="area" />
        <path d={d} className="line" />
        {pts.map(([x, y], i) => (
          <g key={months[i].label}>
            <circle cx={x} cy={y} r="3.6" className="dot" />
            <text x={x} y={y - 10} textAnchor="middle" className="val">{months[i].count}</text>
            <text x={x} y={h - 6} textAnchor="middle" className="lab">{months[i].label.slice(0, 3)}</text>
          </g>
        ))}
      </svg>
    </section>
  );
}
