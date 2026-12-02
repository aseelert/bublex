/**
 * Weekly pipeline review: pure logic (no React, no API calls)
 * ===========================================================
 *
 * `buildReviewQueue` picks the opportunities that need a look and puts them in review order,
 * `reviewSummaryLines` turns what happened in a review into the five-line summary shown on the
 * end card (and stored for the manager report).
 */
import type { OpportunityOutcome, OpportunityStage } from '../../types';
import { daysSince, isStale, stageLabel, DEFAULT_STALE_DAYS } from './pipeline';

export interface ReviewOpp {
  id: number;
  title: string;
  stage?: OpportunityStage | null;
  outcome?: OpportunityOutcome | null;
  last_checked?: string | null;
  action_item_ids?: number[];
  archived?: boolean;
}

export type ReviewReason = 'stale' | 'no_next_step';

export interface ReviewEntry<T extends ReviewOpp = ReviewOpp> {
  opp: T;
  reason: ReviewReason;
}

const isOpen = (o: ReviewOpp) => !!o.stage && o.stage !== 'closed' && !o.archived;

/** Oldest check first; never checked counts as the oldest. */
const checkAge = (o: ReviewOpp, now: Date): number => daysSince(o.last_checked, now) ?? Number.MAX_SAFE_INTEGER;

/**
 * Review order: open stale ones first (oldest check first), then open ones that are not stale but have
 * no open activity linked. `openActivityIds` holds the ids of activities that are still open.
 */
export function buildReviewQueue<T extends ReviewOpp>(
  opps: T[],
  openActivityIds: ReadonlySet<number>,
  staleDays: number = DEFAULT_STALE_DAYS,
  now: Date = new Date(),
): Array<ReviewEntry<T>> {
  const open = opps.filter(isOpen);
  const stale = open
    .filter((o) => isStale(o, staleDays, now))
    .sort((a, b) => checkAge(b, now) - checkAge(a, now) || a.id - b.id)
    .map((opp) => ({ opp, reason: 'stale' as const }));
  const staleIds = new Set(stale.map((e) => e.opp.id));
  const noNext = open
    .filter((o) => !staleIds.has(o.id) && !(o.action_item_ids ?? []).some((id) => openActivityIds.has(id)))
    .sort((a, b) => checkAge(b, now) - checkAge(a, now) || a.id - b.id)
    .map((opp) => ({ opp, reason: 'no_next_step' as const }));
  return [...stale, ...noNext];
}

export interface ReviewLog {
  checked: number;
  skipped: number;
  stageChanges: Array<{ title: string; from: string; to: string }>;
  nextSteps: Array<{ title: string; step: string }>;
}

export const emptyReviewLog = (): ReviewLog => ({ checked: 0, skipped: 0, stageChanges: [], nextSteps: [] });

/** DD.MM.YYYY */
export function germanDate(d: Date = new Date()): string {
  return `${String(d.getDate()).padStart(2, '0')}.${String(d.getMonth() + 1).padStart(2, '0')}.${d.getFullYear()}`;
}

/** Stage text for the summary: "Qualify", "Closed (Won)". */
export function stageText(stage?: string | null, outcome?: string | null): string {
  if (stage === 'closed' && outcome) return `Closed (${outcome === 'won' ? 'Won' : 'Lost'})`;
  return stageLabel(stage) || 'no stage';
}

const names = (items: string[], max = 3) =>
  items.length <= max ? items.join(', ') : `${items.slice(0, max).join(', ')} +${items.length - max} more`;

/** The five lines of the end card: header, checked, stage changes, next steps, skipped. */
export function reviewSummaryLines(log: ReviewLog, total: number, now: Date = new Date()): string[] {
  const changes = log.stageChanges.map((c) => `${c.title}: ${c.from} → ${c.to}`);
  const steps = log.nextSteps.map((n) => `${n.title}: ${n.step}`);
  return [
    `Pipeline review ${germanDate(now)}: ${total} ${total === 1 ? 'opportunity' : 'opportunities'} looked at.`,
    `Checked, nothing new: ${log.checked}.`,
    log.stageChanges.length ? `Stage changes (${log.stageChanges.length}): ${names(changes, 4)}.` : 'Stage changes: none.',
    log.nextSteps.length ? `Next steps added (${log.nextSteps.length}): ${names(steps, 4)}.` : 'Next steps added: none.',
    `Skipped: ${log.skipped}.`,
  ];
}

export const reviewSummaryText = (log: ReviewLog, total: number, now?: Date): string =>
  reviewSummaryLines(log, total, now).join('\n');

/** localStorage payload read by the manager report. */
export interface StoredReviewSummary { date: string; text: string }
export const REVIEW_SUMMARY_KEY = 'bxPipelineReviewSummary';

export function encodeStoredSummary(text: string, now: Date = new Date()): string {
  return JSON.stringify({ date: now.toISOString().slice(0, 10), text } satisfies StoredReviewSummary);
}

export function decodeStoredSummary(raw: string | null): StoredReviewSummary | null {
  if (!raw) return null;
  try {
    const v = JSON.parse(raw);
    return v && typeof v.text === 'string' && typeof v.date === 'string' ? v : null;
  } catch { return null; }
}

/** "2026-12-01" -> "01.12." (chip label) */
export const shortGermanDate = (iso: string): string => `${iso.slice(8, 10)}.${iso.slice(5, 7)}.`;

/** Resume state kept in sessionStorage while a review is under way. */
export interface ReviewProgress { ids: number[]; index: number; log: ReviewLog; day: string }

export function decodeProgress(raw: string | null, today: string): ReviewProgress | null {
  if (!raw) return null;
  try {
    const v = JSON.parse(raw) as ReviewProgress;
    if (!v || v.day !== today || !Array.isArray(v.ids) || typeof v.index !== 'number' || !v.log) return null;
    return v;
  } catch { return null; }
}
