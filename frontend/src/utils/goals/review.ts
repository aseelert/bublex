import type { GoalReview, ReviewProposal, ReviewQuestion, ReviewStatus } from '../../services/api/goals.api';

/** The four steps of the year review, in the order the user walks through them. */
export const REVIEW_STEPS = ['analyse', 'merge', 'questions', 'status'] as const;
export type ReviewStep = typeof REVIEW_STEPS[number];
export const STEP_LABEL: Record<ReviewStep, string> = { analyse: 'Analyse', merge: 'Combine', questions: 'Questions', status: 'Status' };

/** What the analysis is doing right now (shown next to the bubbles). */
export function stageLabel(stage: GoalReview['stage']): string {
  if (stage === 'evidence') return 'Looking through notes and activities';
  if (stage === 'merge') return 'Putting entries that belong together into one';
  if (stage === 'questions') return 'Asking the critical questions';
  return 'Finishing';
}

/** "3 of 12" while a stage runs; empty before the total is known. */
export function progressText(run: Pick<GoalReview, 'progress_done' | 'progress_total'>): string {
  return run.progress_total > 0 ? `${Math.min(run.progress_done, run.progress_total)} of ${run.progress_total}` : '';
}

/** Open items per step, for the stepper (the analyse step has none). */
export function stepCounts(run: GoalReview | null): Record<ReviewStep, number> {
  if (!run || run.status !== 'ready') return { analyse: 0, merge: 0, questions: 0, status: 0 };
  return {
    analyse: 0,
    merge: (run.proposals ?? []).filter((p) => p.state === 'open').length,
    questions: (run.questions ?? []).filter((q) => q.state === 'open').length,
    status: (run.statuses ?? []).filter((s) => !s.chosen).length,
  };
}

/** The step to open: the analysis until a run is ready, then the first step that still has something open. */
export function firstStep(run: GoalReview | null): ReviewStep {
  if (!run || run.status !== 'ready') return 'analyse';
  const counts = stepCounts(run);
  if (counts.merge > 0) return 'merge';
  if (counts.questions > 0) return 'questions';
  return 'status';
}

/** The step after the summary: proposals when there are any, else the questions, else the status. */
export function stepAfterAnalysis(run: GoalReview): ReviewStep {
  if ((run.proposals ?? []).length > 0) return 'merge';
  if ((run.questions ?? []).length > 0) return 'questions';
  return 'status';
}

export const ALL_GOALS = 'All goals';

export interface ProposalGroup { key: string; title: string; proposals: ReviewProposal[] }

/** Proposals by goal, in the order the goals first appear; the ones without a goal (clean up) first, under "All goals". */
export function groupProposals(proposals: ReviewProposal[]): ProposalGroup[] {
  const groups = new Map<string, ProposalGroup>();
  const general = proposals.filter((p) => p.goal_id == null);
  if (general.length) groups.set('all', { key: 'all', title: ALL_GOALS, proposals: general });
  for (const p of proposals) {
    if (p.goal_id == null) continue;
    const key = String(p.goal_id);
    const group = groups.get(key) ?? { key, title: p.goal_title || `Goal ${p.goal_id}`, proposals: [] };
    group.proposals.push(p);
    groups.set(key, group);
  }
  return [...groups.values()];
}

/** "Merge 3 entries" / "Add" / "Clean up 4 entries". */
export function proposalKindLabel(p: Pick<ReviewProposal, 'kind' | 'member_ids'>): string {
  const n = p.member_ids.length;
  if (p.kind === 'merge') return `${n} entries become one`;
  if (p.kind === 'clean') return `Note references in ${n} ${n === 1 ? 'entry' : 'entries'}`;
  if (p.kind === 'split') return 'Too long for one entry';
  return 'Suggestion';
}

/** The words on the button that does what the proposal says: they say what happens, not a technical term. */
export function applyLabel(p: Pick<ReviewProposal, 'kind' | 'member_ids'> & { parts?: unknown[] }): string {
  if (p.kind === 'merge') return `Replace ${p.member_ids.length} entries with this one`;
  if (p.kind === 'clean') return 'Remove the note references';
  if (p.kind === 'split') return `Split into ${p.parts?.length ?? 2} entries`;
  return 'Count this for the goal';
}

/** One line for a proposal that is done or left: what happened to it. */
export function proposalDoneLabel(p: Pick<ReviewProposal, 'kind' | 'state' | 'member_ids'>): string {
  if (p.state === 'dismissed') return 'Kept as it was';
  if (p.kind === 'merge') return `${p.member_ids.length} entries combined into one`;
  if (p.kind === 'clean') return 'Note references removed';
  if (p.kind === 'split') return 'Split into several entries';
  return 'Counts for the goal';
}

/**
 * The next open question after `from` (wrapping around), or -1 when none is open.
 * `from` itself is only returned when it is the only open one.
 */
export function nextOpenQuestion(questions: ReviewQuestion[], from: number): number {
  const n = questions.length;
  for (let step = 1; step <= n; step += 1) {
    const i = (((from + step) % n) + n) % n;
    if (questions[i].state === 'open') return i;
  }
  return -1;
}

/** The question to show first: the first open one, else the first. */
export function firstQuestion(questions: ReviewQuestion[]): number {
  const open = questions.findIndex((q) => q.state === 'open');
  return open >= 0 ? open : 0;
}

/** What the user answered, in words: the label of the picked answer, the own text, or both. */
export function answerText(q: Pick<ReviewQuestion, 'answer' | 'options'>): string {
  const answer = q.answer;
  if (!answer) return '';
  const picked = answer.option != null ? q.options[answer.option]?.label ?? '' : '';
  return [picked, answer.text].filter(Boolean).join(': ');
}

/** True when every goal of the review has its status. */
export function allDecided(statuses: ReviewStatus[]): boolean {
  return statuses.length > 0 && statuses.every((s) => Boolean(s.chosen));
}

/** The API's own message for a failed request, else the fallback. */
export function apiDetail(err: unknown, fallback: string): string {
  const detail = (err as { response?: { data?: { detail?: unknown } } })?.response?.data?.detail;
  return typeof detail === 'string' && detail.trim() ? detail : fallback;
}

/** Keys 1, 2, 3 pick an answer; anything else (and any modifier) is not for us. */
export function answerKey(e: { key: string; ctrlKey?: boolean; metaKey?: boolean; altKey?: boolean }, optionCount: number): number | null {
  if (e.ctrlKey || e.metaKey || e.altKey) return null;
  const n = Number(e.key);
  return Number.isInteger(n) && n >= 1 && n <= optionCount ? n - 1 : null;
}


/** The three levels of the reviewer, mildest first: value, name on the button and what it means. */
export const STRICTNESS_LEVELS: { value: 'low' | 'medium' | 'high'; label: string; hint: string }[] = [
  { value: 'low', label: 'Gentle', hint: 'Gives the benefit of the doubt; asks only about what plainly contradicts the goal.' },
  { value: 'medium', label: 'Balanced', hint: 'Reads the goals the way your manager would.' },
  { value: 'high', label: 'Strict', hint: 'Reads every requirement literally; what an entry does not show does not count.' },
];
