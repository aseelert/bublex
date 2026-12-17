import { describe, expect, it } from 'vitest';
import {
  ALL_GOALS, allDecided, answerKey, answerText, apiDetail, applyLabel, firstQuestion, firstStep, groupProposals, nextOpenQuestion,
  progressText, proposalDoneLabel, proposalKindLabel, stageLabel, stepAfterAnalysis, stepCounts,
} from './review';
import type { GoalReview, ReviewProposal, ReviewQuestion, ReviewStatus } from '../../services/api/goals.api';

const p = (id: string, goalId: number | null, kind: ReviewProposal['kind'], state: ReviewProposal['state'] = 'open', members = [1, 2]) =>
  ({ id, goal_id: goalId, goal_title: goalId ? `Goal ${goalId}` : null, kind, state, member_ids: members } as ReviewProposal);
const q = (id: string, state: ReviewQuestion['state'], answer: ReviewQuestion['answer'] = null) =>
  ({ id, state, answer, options: [{ label: 'Stay honest' }, { label: 'Keep it' }, { label: 'Only results' }] } as ReviewQuestion);
const s = (goalId: number, chosen: ReviewStatus['chosen']) => ({ goal_id: goalId, chosen } as ReviewStatus);
const run = (over: Partial<GoalReview>) => ({ status: 'ready', stage: 'done', progress_done: 0, progress_total: 0, proposals: [], questions: [], statuses: [], ...over } as GoalReview);

describe('year review utils', () => {
  it('names the stage of the analysis and its progress', () => {
    expect(stageLabel('evidence')).toBe('Looking through notes and activities');
    expect(stageLabel('merge')).toBe('Putting entries that belong together into one');
    expect(stageLabel('questions')).toBe('Asking the critical questions');
    expect(progressText({ progress_done: 3, progress_total: 12 })).toBe('3 of 12');
    expect(progressText({ progress_done: 14, progress_total: 12 })).toBe('12 of 12');
    expect(progressText({ progress_done: 0, progress_total: 0 })).toBe('');
  });

  it('counts the open items per step, only for a finished run', () => {
    const ready = run({ proposals: [p('p1', 1, 'merge'), p('p2', 1, 'add', 'applied')], questions: [q('q1', 'open'), q('q2', 'skipped'), q('q3', 'open')], statuses: [s(1, null), s(2, 'achieved')] });
    expect(stepCounts(ready)).toEqual({ analyse: 0, merge: 1, questions: 2, status: 1 });
    expect(stepCounts(run({ status: 'running', proposals: [p('p1', 1, 'merge')] }))).toEqual({ analyse: 0, merge: 0, questions: 0, status: 0 });
    expect(stepCounts(null).merge).toBe(0);
  });

  it('opens the analysis until a run is ready, then the first step with something open', () => {
    expect(firstStep(null)).toBe('analyse');
    expect(firstStep(run({ status: 'running' }))).toBe('analyse');
    expect(firstStep(run({ status: 'failed' }))).toBe('analyse');
    expect(firstStep(run({ proposals: [p('p1', 1, 'merge')], questions: [q('q1', 'open')] }))).toBe('merge');
    expect(firstStep(run({ proposals: [p('p1', 1, 'merge', 'applied')], questions: [q('q1', 'open')] }))).toBe('questions');
    expect(firstStep(run({ questions: [q('q1', 'answered')], statuses: [s(1, null)] }))).toBe('status');
    expect(stepAfterAnalysis(run({ proposals: [p('p1', 1, 'merge', 'applied')] }))).toBe('merge');
    expect(stepAfterAnalysis(run({ questions: [q('q1', 'open')] }))).toBe('questions');
    expect(stepAfterAnalysis(run({}))).toBe('status');
  });

  it('groups the proposals by goal, the clean-up first under All goals', () => {
    const groups = groupProposals([p('p1', 2, 'merge'), p('p2', null, 'clean'), p('p3', 1, 'add'), p('p4', 2, 'add')]);
    expect(groups.map((g) => g.title)).toEqual([ALL_GOALS, 'Goal 2', 'Goal 1']);
    expect(groups[1].proposals.map((x) => x.id)).toEqual(['p1', 'p4']);
    expect(groupProposals([])).toEqual([]);
  });

  it('labels a proposal, its button and what became of it', () => {
    expect(proposalKindLabel(p('p1', 1, 'merge', 'open', [1, 2, 3]))).toBe('3 entries become one');
    expect(proposalKindLabel(p('p1', 1, 'add', 'open', [1]))).toBe('Suggestion');
    expect(proposalKindLabel(p('p1', null, 'clean', 'open', [1]))).toBe('Note references in 1 entry');
    expect([applyLabel(p('p1', 1, 'merge', 'open', [1, 2, 3])), applyLabel(p('p2', 1, 'add', 'open', [4])), applyLabel(p('p3', null, 'clean', 'open', [5]))]).toEqual(['Replace 3 entries with this one', 'Count this for the goal', 'Remove the note references']);
    expect(proposalDoneLabel(p('p1', 1, 'merge', 'applied', [1, 2, 3]))).toBe('3 entries combined into one');
    expect(proposalDoneLabel(p('p1', 1, 'add', 'applied'))).toBe('Counts for the goal');
    expect(proposalDoneLabel(p('p1', 1, 'merge', 'dismissed'))).toBe('Kept as it was');
  });

  it('finds the next open question, wrapping around', () => {
    const list = [q('q1', 'answered'), q('q2', 'open'), q('q3', 'skipped'), q('q4', 'open')];
    expect(firstQuestion(list)).toBe(1);
    expect(nextOpenQuestion(list, 1)).toBe(3);
    expect(nextOpenQuestion(list, 3)).toBe(1);
    expect(nextOpenQuestion([q('q1', 'answered'), q('q2', 'open')], 1)).toBe(1);
    expect(nextOpenQuestion([q('q1', 'answered')], 0)).toBe(-1);
    expect(nextOpenQuestion([], 0)).toBe(-1);
    expect(firstQuestion([q('q1', 'answered')])).toBe(0);
  });

  it('says what was answered', () => {
    expect(answerText(q('q1', 'answered', { option: 0, text: null }))).toBe('Stay honest');
    expect(answerText(q('q1', 'answered', { option: null, text: 'It was moved to March' }))).toBe('It was moved to March');
    expect(answerText(q('q1', 'answered', { option: 2, text: 'and the numbers' }))).toBe('Only results: and the numbers');
    expect(answerText(q('q1', 'open'))).toBe('');
  });

  it('knows when every goal has its status', () => {
    expect(allDecided([s(1, 'achieved'), s(2, 'not_achieved')])).toBe(true);
    expect(allDecided([s(1, 'achieved'), s(2, null)])).toBe(false);
    expect(allDecided([])).toBe(false);
  });

  it('reads the message of a failed request and the answer keys', () => {
    expect(apiDetail({ response: { data: { detail: 'The analysis is not finished yet.' } } }, 'Failed')).toBe('The analysis is not finished yet.');
    expect(apiDetail(new Error('x'), 'Failed')).toBe('Failed');
    expect(apiDetail({ response: { data: { detail: [{ msg: 'bad' }] } } }, 'Failed')).toBe('Failed');
    expect(answerKey({ key: '1' }, 3)).toBe(0);
    expect(answerKey({ key: '3' }, 3)).toBe(2);
    expect(answerKey({ key: '4' }, 3)).toBeNull();
    expect(answerKey({ key: '1', metaKey: true }, 3)).toBeNull();
    expect(answerKey({ key: 'a' }, 3)).toBeNull();
  });
});


describe('split proposals and reviewer levels', () => {
  it('names a split', async () => {
    const { applyLabel, proposalDoneLabel, proposalKindLabel, STRICTNESS_LEVELS } = await import('./review');
    expect(proposalKindLabel({ kind: 'split', member_ids: [1] })).toBe('Too long for one entry');
    expect(applyLabel({ kind: 'split', member_ids: [1], parts: [1, 2, 3] })).toBe('Split into 3 entries');
    expect(proposalDoneLabel({ kind: 'split', state: 'applied', member_ids: [1] })).toBe('Split into several entries');
    expect(STRICTNESS_LEVELS.map((l) => l.value)).toEqual(['low', 'medium', 'high']);
  });
});
