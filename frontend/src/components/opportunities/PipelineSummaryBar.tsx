import { STAGES, formatTotals, type PipelineSummary } from '../../utils/opportunity/pipeline';

const isBubble = () => typeof document !== 'undefined' && document.documentElement.dataset.layout === 'bubble';
/** "€1.66M" for Bubble; the full value stays in the tooltip. */
function compactTotals(amounts: Record<string, number>): string {
  const parts = Object.entries(amounts).map(([cur, value]) => {
    try { return new Intl.NumberFormat(undefined, { style: 'currency', currency: cur.toUpperCase(), notation: 'compact', maximumFractionDigits: 2 }).format(value); }
    catch { return `${Math.round(value).toLocaleString()} ${cur}`; }
  });
  return parts.length ? parts.join(' + ') : '—';
}
const totalsText = (amounts: Record<string, number>) => (isBubble() ? compactTotals(amounts) : formatTotals(amounts));

function Tile({ label, count, total, full, tone }: { label: string; count: number; total: string; full?: string; tone?: string }) {
  return (
    <div className="rounded-xl border border-apple-gray-200 bg-surface px-4 py-3 min-w-0">
      <div className="text-xs text-apple-gray-500 truncate">{label}</div>
      <div className={`text-lg font-semibold leading-tight truncate ${tone ?? 'text-apple-gray-900'}`} title={full ?? total}>{total}</div>
      <div className="text-xs text-apple-gray-500">{count} {count === 1 ? 'opportunity' : 'opportunities'}</div>
    </div>
  );
}

/** Open pipeline, won/lost totals and a per-stage breakdown. Hidden until something has a stage. */
export function PipelineSummaryBar({ summary, staleDays }: { summary: PipelineSummary; staleDays: number }) {
  if (summary.tracked === 0) return null;
  const stages = STAGES.filter((s) => s.value !== 'closed' && summary.byStage[s.value].count > 0);
  return (
    <div className="space-y-3">
      <div className="grid gap-3 grid-cols-2 lg:grid-cols-4">
        <Tile label="Open pipeline" count={summary.open.count} total={totalsText(summary.open.amount)} full={formatTotals(summary.open.amount)} />
        <Tile label="Won" count={summary.won.count} total={totalsText(summary.won.amount)} full={formatTotals(summary.won.amount)} tone="text-green-700" />
        <Tile label="Lost" count={summary.lost.count} total={totalsText(summary.lost.amount)} full={formatTotals(summary.lost.amount)} tone="text-red-700" />
        <Tile label={`Not checked in ${staleDays}+ days`} count={summary.stale} total={String(summary.stale)} tone={summary.stale ? 'text-amber-700' : undefined} />
      </div>
      {stages.length > 0 && (
        <div className="flex flex-wrap gap-2" aria-label="Open opportunities by stage">
          {stages.map((s) => (
            <span key={s.value} className="inline-flex items-baseline gap-1.5 rounded-full border border-apple-gray-200 bg-surface px-3 py-1 text-xs text-apple-gray-700">
              <span className="font-medium">{s.label}</span>
              <span className="text-apple-gray-500">{summary.byStage[s.value].count}</span>
              <span className="text-apple-gray-900 font-medium">{formatTotals(summary.byStage[s.value].amount)}</span>
            </span>
          ))}
        </div>
      )}
    </div>
  );
}
