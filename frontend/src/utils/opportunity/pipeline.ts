import type { OpportunityOutcome, OpportunityStage } from '../../types';

export const STAGES: Array<{ value: OpportunityStage; label: string }> = [
  { value: 'engage', label: 'Engage' },
  { value: 'qualify', label: 'Qualify' },
  { value: 'design', label: 'Design' },
  { value: 'propose', label: 'Propose' },
  { value: 'negotiate', label: 'Negotiate' },
  { value: 'closing', label: 'Closing' },
  { value: 'closed', label: 'Closed' },
];

export const OUTCOMES: Array<{ value: OpportunityOutcome; label: string }> = [
  { value: 'won', label: 'Won' },
  { value: 'lost', label: 'Lost' },
];

export const DEFAULT_CURRENCY = 'EUR';
export const DEFAULT_STALE_DAYS = 14;
export const DEFAULT_AMOUNT = 5000;
export const DEFAULT_STAGE: OpportunityStage = 'engage';

/** Pre-filled pipeline details for a newly added Salesforce opportunity; other links get none. */
export function newOpportunityDefaults(isSalesforce: boolean): { stage?: OpportunityStage; amount?: number; currency?: string } {
  return isSalesforce ? { stage: DEFAULT_STAGE, amount: DEFAULT_AMOUNT, currency: DEFAULT_CURRENCY } : {};
}

export interface Pipeline {
  stage?: OpportunityStage | null;
  outcome?: OpportunityOutcome | null;
  amount?: number | null;
  currency?: string | null;
  last_checked?: string | null;
}

export const stageLabel = (stage?: string | null): string => STAGES.find((s) => s.value === stage)?.label ?? '';

/** Pill text: "Qualify", "Closed · Won" … empty when no stage is tracked. */
export function statusLabel(p: Pipeline): string {
  if (!p.stage) return '';
  if (p.stage === 'closed' && p.outcome) return `Closed · ${p.outcome === 'won' ? 'Won' : 'Lost'}`;
  return stageLabel(p.stage);
}

/** Tailwind classes for the status pill. */
export function statusTone(p: Pipeline): string {
  if (p.stage === 'closed') {
    if (p.outcome === 'won') return 'bg-green-100 text-green-700';
    if (p.outcome === 'lost') return 'bg-red-100 text-red-700';
    return 'bg-apple-gray-200 text-apple-gray-700';
  }
  if (p.stage === 'negotiate' || p.stage === 'closing') return 'bg-amber-100 text-amber-700';
  if (p.stage) return 'bg-blue-100 text-blue-700';
  return 'bg-apple-gray-100 text-apple-gray-600';
}

export function formatMoney(amount: number, currency?: string | null): string {
  const code = (currency || DEFAULT_CURRENCY).toUpperCase();
  try {
    return new Intl.NumberFormat(undefined, { style: 'currency', currency: code, maximumFractionDigits: 0 }).format(amount);
  } catch {
    return `${Math.round(amount).toLocaleString()} ${code}`;
  }
}

/** "€1.66M" (compact) or, for mixed currencies, "€400K + $50K"; "—" when empty. */
export function formatCompactTotals(amounts: Record<string, number>): string {
  const parts = Object.entries(amounts).map(([cur, value]) => {
    try { return new Intl.NumberFormat(undefined, { style: 'currency', currency: cur.toUpperCase(), notation: 'compact', maximumFractionDigits: 2 }).format(value); }
    catch { return `${Math.round(value).toLocaleString()} ${cur}`; }
  });
  return parts.length ? parts.join(' + ') : '—';
}

/** "€1,200,000" or, for mixed currencies, "€400,000 + $50,000". */
export function formatTotals(amounts: Record<string, number>): string {
  const parts = Object.entries(amounts).map(([cur, value]) => formatMoney(value, cur));
  return parts.length ? parts.join(' + ') : '—';
}

export function daysSince(iso?: string | null, now: Date = new Date()): number | null {
  if (!iso) return null;
  const then = new Date(`${iso.slice(0, 10)}T00:00:00`);
  if (Number.isNaN(then.getTime())) return null;
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  return Math.round((today.getTime() - then.getTime()) / 86_400_000);
}

export function isStale(p: Pipeline, staleDays = DEFAULT_STALE_DAYS, now: Date = new Date()): boolean {
  if (!p.stage || p.stage === 'closed') return false;
  const age = daysSince(p.last_checked, now);
  return age === null || age > staleDays;
}

export const todayIso = (now: Date = new Date()): string =>
  `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;

export interface PipelineSummary {
  byStage: Record<OpportunityStage, { count: number; amount: Record<string, number> }>;
  won: { count: number; amount: Record<string, number> };
  lost: { count: number; amount: Record<string, number> };
  open: { count: number; amount: Record<string, number> };
  stale: number;
  tracked: number;
}

const addTo = (bucket: { count: number; amount: Record<string, number> }, opp: Pipeline) => {
  bucket.count += 1;
  if (typeof opp.amount === 'number') {
    const cur = opp.currency || DEFAULT_CURRENCY;
    bucket.amount[cur] = (bucket.amount[cur] ?? 0) + opp.amount;
  }
};

/** Aggregates entries (one account's JSON entries or API rows) client-side; mirrors GET /opportunities/summary. */
export function summarize(entries: Array<Pipeline & { archived?: boolean }>, staleDays = DEFAULT_STALE_DAYS, now: Date = new Date()): PipelineSummary {
  const empty = () => ({ count: 0, amount: {} as Record<string, number> });
  const summary: PipelineSummary = {
    byStage: Object.fromEntries(STAGES.map((s) => [s.value, empty()])) as PipelineSummary['byStage'],
    won: empty(),
    lost: empty(),
    open: empty(),
    stale: 0,
    tracked: 0,
  };
  for (const opp of entries) {
    if (opp.archived || !opp.stage) continue;
    summary.tracked += 1;
    addTo(summary.byStage[opp.stage], opp);
    if (opp.stage === 'closed') {
      if (opp.outcome === 'won') addTo(summary.won, opp);
      if (opp.outcome === 'lost') addTo(summary.lost, opp);
    } else {
      addTo(summary.open, opp);
      if (isStale(opp, staleDays, now)) summary.stale += 1;
    }
  }
  return summary;
}
