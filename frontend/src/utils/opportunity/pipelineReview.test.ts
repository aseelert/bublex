import { describe, expect, it } from 'vitest';
import {
  buildReviewQueue, decodeProgress, decodeStoredSummary, emptyReviewLog, encodeStoredSummary, reviewSummaryLines,
} from './pipelineReview';
import { todayIso } from './pipeline';

const now = new Date(2026, 11, 1);
const o = (id: number, extra: Record<string, unknown> = {}) => ({ id, title: `Opp ${id}`, stage: 'qualify' as const, last_checked: '2026-11-30', action_item_ids: [] as number[], ...extra });

describe('buildReviewQueue', () => {
  it('puts stale first, oldest check first, never checked at the very front', () => {
    const q = buildReviewQueue([o(1, { last_checked: '2026-11-01' }), o(2, { last_checked: '2026-10-01' }), o(3, { last_checked: null })], new Set(), 14, now);
    expect(q.map((e) => e.opp.id)).toEqual([3, 2, 1]);
    expect(q.every((e) => e.reason === 'stale')).toBe(true);
  });
  it('adds fresh open ones without an open activity, skips closed, archived, untracked', () => {
    const q = buildReviewQueue([
      o(1, { action_item_ids: [10] }), o(2, { action_item_ids: [11] }), o(3), o(4, { stage: 'closed' }),
      o(5, { archived: true }), o(6, { stage: null }),
    ], new Set([10]), 14, now);
    expect(q.map((e) => [e.opp.id, e.reason])).toEqual([[2, 'no_next_step'], [3, 'no_next_step']]);
  });
});

describe('summary', () => {
  it('has five lines', () => {
    const log = emptyReviewLog();
    log.checked = 2; log.skipped = 1;
    log.stageChanges.push({ title: 'A', from: 'Qualify', to: 'Design' });
    const lines = reviewSummaryLines(log, 4, now);
    expect(lines).toHaveLength(5);
    expect(lines[0]).toContain('01.12.2026');
    expect(lines[2]).toContain('A: Qualify → Design');
    expect(lines[3]).toContain('none');
  });
  it('stored summary and progress round-trip', () => {
    expect(decodeStoredSummary(encodeStoredSummary('x', now))).toEqual({ date: todayIso(now), text: 'x' });
    expect(decodeStoredSummary('nope')).toBeNull();
    const p = { ids: [1], index: 0, log: emptyReviewLog(), day: '2026-12-01' };
    expect(decodeProgress(JSON.stringify(p), '2026-12-01')).toEqual(p);
    expect(decodeProgress(JSON.stringify(p), '2026-12-02')).toBeNull();
  });
});
