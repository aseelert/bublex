/**
 * Goals API: yearly goals and the achievements that count for them (backend app/api/goals.py).
 */
import { apiClient } from './client';
import { stoppable } from './ai-stop.api';

export type GoalStatus = 'active' | 'overachieved' | 'achieved' | 'not_achieved' | 'dropped';
export type AchievementState = 'confirmed' | 'suggested' | 'dismissed';

export interface GoalAchievement {
  id: number;
  goal_id: number;
  title: string;
  description: string | null;
  achieved_on: string | null;
  note_id: number | null;
  note_title: string | null;
  /** The completed activity it was found in (migration 0037). */
  activity_id?: number | null;
  activity_title?: string | null;
  /** Where it comes from, for the review: the people on the note or activity, its date and the start of its text. */
  people?: string[];
  /** Customer contacts on its notes and activities. */
  customers?: string[];
  /** Every note and activity it rests on (an entry merged in the year review has several). */
  sources?: { kind: 'note' | 'activity'; id: number; title: string | null; date: string | null; account_id: number | null; account_name: string | null; is_personal: boolean }[];
  source_date?: string | null;
  source_excerpt?: string | null;
  account_id: number | null;
  account_name: string | null;
  is_personal: boolean;
  state: AchievementState;
  source: 'manual' | 'auto' | 'mcp';
  score: number | null;
  is_archived: boolean;
  archived_at: string | null;
  created_at: string | null;
  updated_at: string | null;
  goal_title?: string;
  goal_year?: number;
}

export interface Goal {
  id: number;
  title: string;
  goal_text: string | null;
  year: number;
  status: GoalStatus;
  group_id: number | null;
  /** Notes and activities the goal counts from: how many, and the newest three (small links on the goal card). */
  source_count?: number;
  sources?: GoalSource[];
  group: string | null;
  position: number;
  is_archived: boolean;
  archived_at: string | null;
  achievement_count: number;
  suggestion_count: number;
  last_achieved_on: string | null;
  created_at: string | null;
  updated_at: string | null;
  achievements?: GoalAchievement[];
  suggestions?: GoalAchievement[];
}

export interface GoalSource {
  kind: 'note' | 'activity';
  id: number;
  achievement_id: number;
  title: string | null;
  account_id: number | null;
  is_personal: boolean;
  achieved_on: string | null;
}

export interface GoalGroup {
  id: number;
  year: number;
  name: string;
  position: number;
  goal_count: number;
}

export const getGoalGroups = async (year: number): Promise<GoalGroup[]> => (await apiClient.get('/goal-groups', { params: { year } })).data.groups;
export const createGoalGroup = async (year: number, name: string): Promise<GoalGroup> => (await apiClient.post('/goal-groups', { year, name })).data;
export const addDefaultGoalGroups = async (year: number): Promise<GoalGroup[]> => (await apiClient.post('/goal-groups/defaults', { year })).data.groups;
export const updateGoalGroup = async (id: number, body: { name?: string; position?: number }): Promise<GoalGroup> =>
  (await apiClient.put(`/goal-groups/${id}`, body)).data;
export const deleteGoalGroup = async (id: number): Promise<{ goals_without_group: number }> => (await apiClient.delete(`/goal-groups/${id}`)).data;

export interface GoalInput {
  title?: string;
  goal_text?: string | null;
  year?: number;
  status?: GoalStatus;
  group_id?: number | null;
  group?: string | null;
  position?: number;
  is_archived?: boolean;
}

export interface AchievementInput {
  title?: string;
  description?: string | null;
  achieved_on?: string | null;
  note_id?: number | null;
  /** Link the activity it came from (only when adding). */
  action_item_id?: number | null;
  goal_id?: number;
  state?: AchievementState;
  is_archived?: boolean;
}

export interface GoalToolLink { tool_url: string | null; tool_label: string | null }
export const updateGoalSettings = async (body: { tool_url: string | null; tool_label: string | null }): Promise<GoalToolLink> =>
  (await apiClient.put('/goals/settings', body)).data;

export const getGoals = async (params: { year?: number; include_archived?: boolean } = {}): Promise<{ goals: Goal[]; years: number[]; suggestion_count: number; groups: GoalGroup[] } & GoalToolLink> =>
  (await apiClient.get('/goals', { params })).data;
export const getGoal = async (id: number, includeArchived = false): Promise<Goal> =>
  (await apiClient.get(`/goals/${id}`, { params: includeArchived ? { include_archived: true } : {} })).data;
export const createGoal = async (body: GoalInput): Promise<Goal> => (await apiClient.post('/goals', body)).data;
export const updateGoal = async (id: number, body: GoalInput): Promise<Goal> => (await apiClient.put(`/goals/${id}`, body)).data;
/** Copy goals of one year into another (title, text, group; in progress, no achievements). Known ones are skipped. */
export const copyGoals = async (fromYear: number, toYear: number, goalIds?: number[]): Promise<{ created: Goal[]; skipped: number }> =>
  (await apiClient.post('/goals/copy', { from_year: fromYear, to_year: toYear, goal_ids: goalIds })).data;
export const deleteGoal = async (id: number): Promise<void> => { await apiClient.delete(`/goals/${id}`); };
export const archiveGoal = async (id: number): Promise<Goal> => (await apiClient.post(`/goals/${id}/archive`)).data;
export const restoreGoal = async (id: number): Promise<Goal> => (await apiClient.post(`/goals/${id}/restore`)).data;
export const getGoalSuggestions = async (year?: number): Promise<GoalAchievement[]> =>
  (await apiClient.get('/goals/suggestions', { params: year ? { year } : {} })).data.suggestions;
export const exportGoalsMarkdown = async (year: number, includeArchived = false): Promise<string> =>
  (await apiClient.get('/goals/export', { params: { year, include_archived: includeArchived || undefined }, responseType: 'text' })).data;

export const createAchievement = async (goalId: number, body: AchievementInput): Promise<GoalAchievement> =>
  (await apiClient.post(`/goals/${goalId}/achievements`, body)).data;
export const updateAchievement = async (id: number, body: AchievementInput): Promise<GoalAchievement> =>
  (await apiClient.put(`/goal-achievements/${id}`, body)).data;
export const deleteAchievement = async (id: number): Promise<void> => { await apiClient.delete(`/goal-achievements/${id}`); };
export const acceptAchievement = async (id: number): Promise<GoalAchievement> => (await apiClient.post(`/goal-achievements/${id}/accept`)).data;
export const dismissAchievement = async (id: number): Promise<GoalAchievement> => (await apiClient.post(`/goal-achievements/${id}/dismiss`)).data;
export const archiveAchievement = async (id: number): Promise<GoalAchievement> => (await apiClient.post(`/goal-achievements/${id}/archive`)).data;
export const restoreAchievement = async (id: number): Promise<GoalAchievement> => (await apiClient.post(`/goal-achievements/${id}/restore`)).data;

export const getNoteGoals = async (noteId: number): Promise<{ note_id: number; checking: boolean; achievements: GoalAchievement[] }> =>
  (await apiClient.get(`/notes/${noteId}/goals`)).data;
export const getActivityGoals = async (activityId: number): Promise<{ activity_id: number; checking: boolean; achievements: GoalAchievement[] }> =>
  (await apiClient.get(`/action-items/${activityId}/goals`)).data;
export const checkNoteGoals = async (noteId: number): Promise<{ added: { goal_id: number; achievement_id: number; state: AchievementState }[]; achievements: GoalAchievement[] }> =>
  (await apiClient.post(`/notes/${noteId}/goals/check`)).data;

/** Progress of the year check (every note, archived too, and every completed activity of a year). */
export interface GoalScan {
  running: boolean;
  year: number | null;
  done: number;
  total: number;
  added: number;
  confirmed: number;
  suggested: number;
  error: string | null;
  finished_at: string | null;
}
export const startGoalScan = async (year: number): Promise<GoalScan> => (await apiClient.post('/goal-scan', { year })).data;
export const stopGoalScan = async (): Promise<GoalScan> => (await apiClient.post('/goal-scan/stop')).data;
export const getGoalScan = async (): Promise<GoalScan> => (await apiClient.get('/goal-scan')).data;

/** What the AI wrote for a goal from a note or activity (not saved yet). */
export interface AchievementDraft {
  goal_id: number;
  fits: 'clear' | 'possible' | 'no';
  /** Why it fits, or what is missing (for the reviewer, not part of the text). */
  reason?: string | null;
  title: string;
  description: string | null;
  achieved_on: string | null;
}
export const draftAchievement = async (goalId: number, source: { note_id?: number; action_item_id?: number }, signal?: AbortSignal): Promise<AchievementDraft> =>
  (await apiClient.post(`/goals/${goalId}/draft`, source, stoppable(signal, { timeout: 180000 }))).data;
export const redraftAchievement = async (achievementId: number, goalId?: number, signal?: AbortSignal): Promise<AchievementDraft> =>
  (await apiClient.post(`/goal-achievements/${achievementId}/draft`, goalId ? { goal_id: goalId } : {}, stoppable(signal, { timeout: 180000 }))).data;

// ---------------------------------------------------------------- year review (feature flag goal_review)

export type ReviewStatusValue = 'achieved' | 'overachieved' | 'not_achieved';

/** A change the review proposes: several entries become one (merge), a suggestion counts (add), note pointers go (clean). */
export interface ReviewProposal {
  id: string;
  goal_id: number | null;
  goal_title?: string | null;
  /** split: an entry longer than an achievement may be becomes two or more (`parts`). */
  kind: 'merge' | 'add' | 'clean' | 'split';
  parts?: { title: string; description: string | null }[];
  state: 'open' | 'applied' | 'dismissed';
  title: string;
  description: string | null;
  achieved_on: string | null;
  member_ids: number[];
  /** The entries it replaces (their titles as they are now). */
  members: { id: number; title: string; state: AchievementState }[];
  /** Colleagues and customer contacts named in the text (from People and Customers of the linked notes). */
  people: string[];
  customers: string[];
  accounts: string[];
  /** One of its notes belongs to a personal (private) account. */
  private?: boolean;
  /** The entry it became, once applied. */
  achievement_id?: number | null;
}

export interface ReviewOption {
  label: string;
  description: string | null;
  /** The sentence the entry would then contain: shown on the answer and used as the draft to adjust. */
  preview?: string | null;
  /** How the entry's text changes with this answer; empty = the text stays. */
  change: string | null;
  /** True on the first answer only: the recommendation. */
  recommended: boolean;
  status?: GoalStatus;
}

/** A critical question about a goal or one of its entries, with exactly three answers. */
export interface ReviewQuestion {
  id: string;
  goal_id: number;
  goal_title?: string | null;
  achievement_id: number | null;
  proposal_id: string | null;
  entry_title: string | null;
  question: string;
  why: string | null;
  options: ReviewOption[];
  state: 'open' | 'answered' | 'skipped';
  answer: { option: number | null; text: string | null } | null;
  /** What the answer changed, in a sentence. */
  result: string | null;
}

export interface ReviewStatus {
  goal_id: number;
  goal_title?: string | null;
  /** null when the AI could not judge the goal: the three values are then offered without a preferred one. */
  recommended: ReviewStatusValue | null;
  reason: string | null;
  /** What would still turn it. */
  missing: string | null;
  /** Three values, the recommended one first. */
  options: ReviewStatusValue[];
  /** The goal's status before the review, and now. */
  previous: GoalStatus;
  current?: GoalStatus | null;
  chosen: GoalStatus | null;
}

export interface GoalReview {
  id: number;
  year: number;
  status: 'running' | 'ready' | 'failed' | 'stopped';
  /** Stop was asked for; the analysis ends before its next AI call. */
  stopping?: boolean;
  stage: 'evidence' | 'merge' | 'questions' | 'done';
  progress_done: number;
  progress_total: number;
  scan: boolean;
  model: string | null;
  error: string | null;
  created_at: string | null;
  finished_at: string | null;
  /** With scan: the accounts that were looked through (empty = all), whether personal accounts were included, and how
   *  many sensitive notes were in scope (they are never read). */
  /** full = merge, questions and status; review = the reviewer alone (questions and status again). */
  mode?: 'full' | 'review';
  /** How hard the reviewer reads the goals. */
  strictness?: 'low' | 'medium' | 'high';
  account_ids?: number[];
  include_private?: boolean;
  sensitive_skipped?: number;
  open_proposals: number;
  open_questions: number;
  open_statuses: number;
  /** Only on a full run (not in the list of runs). */
  summary_md?: string | null;
  /** Goals the AI could not work on in this run ("goal title: merge failed (...)"). */
  errors?: string[];
  proposals?: ReviewProposal[];
  questions?: ReviewQuestion[];
  statuses?: ReviewStatus[];
}

/** latest: the newest run. ready: the newest finished run, only when the newest one was stopped or failed. */
export const getGoalReviews = async (year: number): Promise<{ reviews: GoalReview[]; latest: GoalReview | null; ready?: GoalReview | null; model: string | null }> =>
  (await apiClient.get('/goal-reviews', { params: { year } })).data;
/** scan: look through the notes and completed activities of that year first; account_ids limits it (empty = all),
 *  include_private false leaves personal accounts out. Sensitive notes are never read. */
export type ReviewMode = 'full' | 'review';
export type ReviewStrictness = 'low' | 'medium' | 'high';
export const startGoalReview = async (year: number, scan: boolean,
  scope: { account_ids?: number[]; include_private?: boolean; mode?: ReviewMode; strictness?: ReviewStrictness } = {}): Promise<GoalReview> =>
  (await apiClient.post('/goal-reviews', { year, scan, ...scope })).data;
export const getGoalReview = async (id: number): Promise<GoalReview> => (await apiClient.get(`/goal-reviews/${id}`)).data;
/** Stop the running analysis before its next AI call; the run then has the status "stopped". */
export const stopGoalReview = async (id: number): Promise<GoalReview> => (await apiClient.post(`/goal-reviews/${id}/stop`)).data;
export const deleteGoalReview = async (id: number): Promise<void> => { await apiClient.delete(`/goal-reviews/${id}`); };
export const applyReviewProposal = async (id: number, proposalId: string, body: { title?: string; description?: string | null } = {}): Promise<GoalReview> =>
  (await apiClient.post(`/goal-reviews/${id}/proposals/${proposalId}/apply`, body)).data;
export const dismissReviewProposal = async (id: number, proposalId: string): Promise<GoalReview> =>
  (await apiClient.post(`/goal-reviews/${id}/proposals/${proposalId}/dismiss`)).data;
export const revertReviewProposal = async (id: number, proposalId: string): Promise<GoalReview> =>
  (await apiClient.post(`/goal-reviews/${id}/proposals/${proposalId}/revert`)).data;
/** An answer can rewrite the entry with the AI, so it may take a while. */
export const answerReviewQuestion = async (id: number, questionId: string, body: { option?: number | null; text?: string | null }, signal?: AbortSignal): Promise<GoalReview> =>
  (await apiClient.post(`/goal-reviews/${id}/questions/${questionId}/answer`, body, stoppable(signal, { timeout: 180000 }))).data;
export const skipReviewQuestion = async (id: number, questionId: string): Promise<GoalReview> =>
  (await apiClient.post(`/goal-reviews/${id}/questions/${questionId}/skip`)).data;
export const revertReviewQuestion = async (id: number, questionId: string): Promise<GoalReview> =>
  (await apiClient.post(`/goal-reviews/${id}/questions/${questionId}/revert`)).data;
export const setReviewStatus = async (id: number, goalId: number, status: GoalStatus): Promise<GoalReview> =>
  (await apiClient.post(`/goal-reviews/${id}/statuses/${goalId}`, { status })).data;
export const revertReviewStatus = async (id: number, goalId: number): Promise<GoalReview> =>
  (await apiClient.post(`/goal-reviews/${id}/statuses/${goalId}/revert`)).data;
export const rejudgeReview = async (id: number, goalId?: number, signal?: AbortSignal): Promise<GoalReview> =>
  (await apiClient.post(`/goal-reviews/${id}/rejudge`, goalId ? { goal_id: goalId } : {}, stoppable(signal, { timeout: 300000 }))).data;
