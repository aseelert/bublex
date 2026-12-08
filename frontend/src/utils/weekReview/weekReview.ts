/**
 * Week in review: pure helpers (no React, no API calls).
 */
import type { WeekReview, WeekReviewAccountRow, WeekReviewTotals } from '../../services/api/week-review.api';

export const germanDate = (iso: string): string => `${iso.slice(8, 10)}.${iso.slice(5, 7)}.${iso.slice(0, 4)}`;

/** Move a YYYY-MM-DD date by whole weeks (calendar arithmetic in UTC, so no daylight-saving drift). */
export function shiftWeeks(iso: string, weeks: number): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + weeks * 7);
  return d.toISOString().slice(0, 10);
}

export interface Segment { key: string; label: string; value: number; pct: number; accountId?: number }

/** Largest `n` entries as segments plus one "Other" segment; pct are rounded to one decimal and sum to ~100. */
export function topWithOther(rows: Array<{ key: string; label: string; value: number; accountId?: number }>, n: number, otherLabel = 'Other'): Segment[] {
  const positive = rows.filter((r) => r.value > 0).sort((a, b) => b.value - a.value || a.label.localeCompare(b.label));
  const total = positive.reduce((s, r) => s + r.value, 0);
  if (!total) return [];
  const pct = (v: number) => Math.round((1000 * v) / total) / 10;
  const head = positive.slice(0, n);
  const rest = positive.slice(n).reduce((s, r) => s + r.value, 0);
  const segments: Segment[] = head.map((r) => ({ ...r, pct: pct(r.value) }));
  if (rest > 0) segments.push({ key: '__other', label: otherLabel, value: rest, pct: pct(rest) });
  return segments;
}

/** Account rows as time segments, weighted like the backend (notes + completed activities). */
export function accountSegments(rows: WeekReviewAccountRow[], n = 6, otherLabel = 'Other'): Segment[] {
  return topWithOther(
    rows.map((r) => ({ key: `a${r.account_id}`, label: r.account_name, value: r.notes + r.activities_done, accountId: r.account_id })),
    n,
    otherLabel,
  );
}

export const MEETING_LABELS: Record<string, string> = {
  customer: 'Customer', onsite: 'On-site', partner: 'Partner', internal: 'Internal', email: 'E-mail', generic: 'Other note',
};

export function meetingSegments(byType: Record<string, number>): Segment[] {
  return topWithOther(Object.entries(byType).map(([k, v]) => ({ key: k, label: MEETING_LABELS[k] ?? k, value: v })), 8);
}

/** "+3", "-2", "±0" (typographic minus kept ASCII for copy/paste). */
export function deltaText(delta: number): string {
  if (delta > 0) return `+${delta}`;
  if (delta < 0) return `-${Math.abs(delta)}`;
  return '±0';
}

export type DeltaTone = 'up' | 'down' | 'flat';
export const deltaTone = (delta: number): DeltaTone => (delta > 0 ? 'up' : delta < 0 ? 'down' : 'flat');

/**
 * Colour class of a week delta. Only numbers with a good direction (`lowerIsBetter` set, "Overdue now")
 * get green / red; every other number is a plain count and stays neutral.
 */
export function weekDeltaClass(tone: DeltaTone, lowerIsBetter?: boolean): 'good' | 'bad' | 'flat' {
  if (tone === 'flat' || lowerIsBetter === undefined) return 'flat';
  return (tone === 'up') !== lowerIsBetter ? 'good' : 'bad';
}

export const KEY_NUMBERS: Array<{ key: keyof WeekReviewTotals; label: string; lowerIsBetter?: boolean }> = [
  { key: 'notes', label: 'Notes' },
  { key: 'customer_meetings', label: 'Customer meetings' },
  { key: 'activities_completed', label: 'Activities done' },
  { key: 'activities_created', label: 'Activities created' },
  { key: 'overdue_now', label: 'Overdue now', lowerIsBetter: true },
  { key: 'opportunities_checked', label: 'Opportunities checked' },
];

/** Plain-text version of the review: used for "Copy" and as the start of the manager report. */
export function weekReviewText(review: WeekReview): string {
  const { totals: t, deltas: d } = review;
  const lines = [
    `Week in review ${germanDate(review.period.start)} - ${germanDate(review.period.end)}`,
    '',
    ...(review.summary ? [review.summary, ''] : []),
    `Notes: ${t.notes} (${deltaText(d.notes)} vs previous period); customer ${t.customer_meetings}, partner ${t.partner_meetings}, on-site ${t.onsite_meetings}, internal ${t.internal_meetings}`,
    `Activities: ${t.activities_completed} done, ${t.activities_created} created, ${t.overdue_now} overdue now`,
    `Opportunities: ${t.opportunities_checked} checked, ${t.opportunities_updated} updated; files added: ${t.files}`,
  ];
  const segs = accountSegments(review.accounts, 6);
  if (segs.length) lines.push('', 'Where my time went:', ...segs.map((s) => `- ${s.label}: ${s.pct}%`));
  if (review.topics.length) lines.push('', `Topics: ${review.topics.map((x) => x.name).join(', ')}`);
  if (review.highlights.length) {
    lines.push('', 'Highlights:', ...review.highlights.map((h) => `- ${h.date ? germanDate(h.date) + ' ' : ''}${h.title}${h.account_name ? ` (${h.account_name})` : ''}`));
  }
  return lines.join('\n');
}
