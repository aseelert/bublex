/**
 * Goals API: yearly goals and the achievements that count for them (backend app/api/goals.py).
 */
import { apiClient } from './client';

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
export const draftAchievement = async (goalId: number, source: { note_id?: number; action_item_id?: number }): Promise<AchievementDraft> =>
  (await apiClient.post(`/goals/${goalId}/draft`, source, { timeout: 180000 })).data;
export const redraftAchievement = async (achievementId: number, goalId?: number): Promise<AchievementDraft> =>
  (await apiClient.post(`/goal-achievements/${achievementId}/draft`, goalId ? { goal_id: goalId } : {}, { timeout: 180000 })).data;
