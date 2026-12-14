import { useCallback, useEffect, useRef, useState } from 'react';
import { ChevronDown, ChevronRight, Target } from 'lucide-react';
import EnhancedMarkdown from '../common/EnhancedMarkdown';
import { getPresalesLoop, type PresalesLoopSummary, type PresalesReview, type Ratio } from '../../services/api';
import PresalesLoopBubble from './PresalesLoopBubble';
import { usePresalesLoopEnabled } from './usePersonalSourcesEnabled';
import { card } from './shared';

type Metrics = NonNullable<PresalesReview['metrics']>;
const PAGE_KINDS: Record<string, string> = { goals: 'Goals', signals: 'Signals', lessons: 'Lessons', analyses: 'Metrics' };

/** Rows for a bar list: largest first, share of the largest value in percent. */
export function barRows(counts: Record<string, number>, limit = 8): { label: string; value: number; pct: number }[] {
  const rows = Object.entries(counts).sort((a, b) => b[1] - a[1]).slice(0, limit);
  const max = rows.length ? rows[0][1] : 0;
  return rows.map(([label, value]) => ({ label, value, pct: max ? Math.round((value / max) * 100) : 0 }));
}

function Bars({ title, counts, limit }: { title: string; counts: Record<string, number>; limit?: number }) {
  const rows = barRows(counts, limit);
  return (
    <div className={`${card} p-5`}>
      <h3 className="text-sm font-semibold text-apple-gray-900 mb-3">{title}</h3>
      <div className="space-y-2">
        {rows.map((r) => (
          <div key={r.label} className="flex items-center gap-3 text-sm">
            <span className="w-32 truncate text-apple-gray-700" title={r.label}>{r.label}</span>
            <span className="flex-1 h-2 rounded-full bg-apple-gray-100 overflow-hidden">
              <span className="block h-full rounded-full bg-primary" style={{ width: `${r.pct}%` }} />
            </span>
            <span className="w-8 text-right tabular-nums text-apple-gray-600">{r.value}</span>
          </div>
        ))}
        {rows.length === 0 && <p className="text-sm text-apple-gray-500">No entries.</p>}
      </div>
    </div>
  );
}

/** "71% (12 of 17)", or "12 of 17" for small samples, or "not decided yet". */
export function ratioText(r?: Ratio): string {
  if (!r || !r.d) return r?.open ? `not decided yet (${r.open} open)` : 'not decided yet';
  return r.pct !== null && !r.small_sample ? `${r.pct}% (${r.n} of ${r.d})` : `${r.n} of ${r.d}`;
}

const BAND_TONE: Record<string, string> = { Strong: 'bg-green-50 text-green-700 border-green-200' };
const CHECK_DOT: Record<string, string> = { met: 'bg-green-500', gap: 'bg-amber-500' };
const CHECK_TEXT: Record<string, string> = { met: 'met', gap: 'gap' };

function Kpis({ review, metrics: m }: { review: PresalesReview; metrics: Metrics }) {
  const kpi = (label: string, value: string, hint?: string) => (
    <div className={`${card} px-5 py-4`}>
      <div className="text-xs uppercase tracking-wide text-apple-gray-500">{label}</div>
      <div className="mt-1 text-lg font-semibold text-apple-gray-900">{value}</div>
      {hint && <div className="text-xs text-apple-gray-500 mt-0.5">{hint}</div>}
    </div>
  );
  return (
    <div className="space-y-4">
      <h2 className="text-sm font-semibold text-apple-gray-900 flex items-center gap-2"><Target className="w-4 h-4 text-primary" /> KPIs {review.period}</h2>
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        {kpi('Demo / workshop → next step', ratioText(m.dn), m.dnTrend?.filter((t) => t.d).map((t) => `${t.q.slice(5)} ${t.n}/${t.d}`).join(' · '))}
        {kpi('Discoveries qualified', ratioText(m.qual))}
        {kpi('Technical win rate (PoCs)', ratioText(m.tw))}
        {kpi('No decision (PoCs, deals)', ratioText(m.nd), 'lower is better')}
        {kpi('Deals won', ratioText(m.deals))}
        {kpi('Pipeline from events / outreach', `${m.src.opps} opportunities`, `${m.src.meet} meetings · ${m.src.held} results pending`)}
        {kpi('Events', `${m.events} · ${m.reg} registered`, `${m.att} live where logged · ${m.eng} SE requests accepted`)}
        {kpi('Customer accounts · assets', `${m.cust.length} accounts`, `${m.assets.built} assets built · ${m.assets.reused} reused by others`)}
      </div>
      {review.goals && review.goals.length > 0 && (
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {review.goals.map((g) => (
            <div key={g.title} className={`${card} p-5`}>
              <div className="flex items-start justify-between gap-2 mb-1">
                <h3 className="text-sm font-semibold text-apple-gray-900">{g.title}</h3>
                <span className={`px-2 py-0.5 rounded-full border text-xs whitespace-nowrap ${BAND_TONE[g.band] ?? 'bg-amber-50 text-amber-700 border-amber-200'}`}>{g.band}</span>
              </div>
              <div className="text-xs text-apple-gray-500 mb-3">{g.met} of {g.n} activity targets met</div>
              <ul className="space-y-1.5 text-sm">
                {g.checks.map((c) => (
                  <li key={c.label} className="flex gap-2">
                    <span className={`mt-1.5 w-2 h-2 rounded-full shrink-0 ${CHECK_DOT[c.status] ?? 'bg-apple-gray-300'}`} aria-hidden="true" />
                    <span className="sr-only">{CHECK_TEXT[c.status] ?? c.status}:</span>
                    <span className="flex-1 text-apple-gray-800">{c.label}</span>
                    <span className="tabular-nums text-apple-gray-500 whitespace-nowrap">{c.kind === 'manual' ? (c.text || 'manual') : `${c.a ?? '—'} / ${c.t ?? '—'}`}</span>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      )}
      {review.needs ? <p className="text-xs text-apple-gray-500">{review.needs} ledger entries still need an outcome or date (PreSales Loop: needs input).</p> : null}
    </div>
  );
}

export default function PresalesLoopPage() {
  const enabled = usePresalesLoopEnabled();
  const [data, setData] = useState<PresalesLoopSummary | null>(null);
  const [error, setError] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const loadSeq = useRef(0);

  // Only the newest load may set state: a Reload click supersedes the one still running, and unmount cancels all.
  const load = useCallback(async () => {
    const seq = ++loadSeq.current;
    setError('');
    setLoading(true);
    try {
      const d = await getPresalesLoop();
      if (seq === loadSeq.current) setData(d);
    } catch {
      if (seq === loadSeq.current) setError('Could not read the PreSales Loop. Check the folder in Settings → My sources.');
    } finally {
      if (seq === loadSeq.current) setLoading(false);
    }
  }, []);
  useEffect(() => {
    if (enabled) void load();
    return () => { loadSeq.current++; };
  }, [enabled, load]);

  const kpisNode = data ? (
    <>
      {data.review?.ok && data.review.metrics && <Kpis review={data.review} metrics={data.review.metrics} />}
      {data.review && !data.review.ok && (
        <div className={`${card} p-4 text-sm text-apple-gray-600`} role="status">{data.review.reason || 'KPIs not available.'}</div>
      )}
    </>
  ) : null;
  const chartsNode = data ? (
    <>
      <div className={`${card} p-5`}>
        <h3 className="text-sm font-semibold text-apple-gray-900 mb-3">Entries per month</h3>
        <div className="flex items-stretch gap-2 h-40">
          {barRows(data.by_month, 24).sort((a, b) => a.label.localeCompare(b.label)).map((m) => (
            <div key={m.label} className="flex-1 h-full flex flex-col items-center gap-1 min-w-0">
              <span className="text-xs tabular-nums text-apple-gray-600">{m.value}</span>
              {/* the bar needs a box with a height to grow into */}
              <div className="w-full flex-1 flex items-end justify-center">
                {/* capped width, so a year with only a few months does not draw huge blocks */}
                <span className="block w-full max-w-[3rem] rounded-t bg-primary" style={{ height: `${Math.max(m.pct, 4)}%` }} />
              </div>
              <span className="text-[10px] text-apple-gray-500">{m.label.slice(5)}</span>
            </div>
          ))}
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <Bars title="By type" counts={data.by_type} />
        <Bars title="By outcome" counts={data.by_outcome} />
        <Bars title="By account" counts={data.by_account} />
      </div>
    </>
  ) : null;
  const pagesNode = data ? (
      <div className="space-y-2">
        <h3 className="text-sm font-semibold text-apple-gray-900">Goals, signals and lessons</h3>
        {data.pages.map((p) => {
          const key = `${p.kind}/${p.slug}`;
          const bodyId = `loop-page-${p.kind}-${p.slug}`;
          return (
            <div key={key} className={card}>
              <button type="button" className="w-full flex items-center gap-2 px-5 py-3 text-left text-sm" onClick={() => setOpen(open === key ? null : key)}
                aria-expanded={open === key} aria-controls={bodyId}>
                {open === key ? <ChevronDown className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
                <span className="px-2 py-0.5 rounded-full bg-apple-gray-100 text-xs text-apple-gray-600">{PAGE_KINDS[p.kind] ?? p.kind}</span>
                <span className="font-medium text-apple-gray-900">{p.title}</span>
              </button>
              {open === key && <div id={bodyId} className="px-5 pb-5"><EnhancedMarkdown content={p.markdown} /></div>}
            </div>
          );
        })}
      </div>
  ) : null;

  return (
    <PresalesLoopBubble enabled={enabled} data={data} error={error} loading={loading} onReload={() => void load()}
      kpis={kpisNode ? <section className="bx-psl-sec" aria-label="KPIs">{kpisNode}</section> : null}
      charts={chartsNode ? <section className="bx-psl-sec" aria-label="Charts">{chartsNode}</section> : null}
      pages={pagesNode ? <section className="bx-psl-sec" aria-label="Goals, signals and lessons">{pagesNode}</section> : null} />
  );
}
