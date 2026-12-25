/** Task sync (feature flag `task_sync`) and the Microsoft sign-in the connected tools share. */
import { apiClient } from './client';

export type TaskProvider = 'todoist' | 'microsoft' | 'reminders';
export interface TaskList { id: string; name: string }
export type TaskCounts = Record<'new' | 'changed' | 'ticked_off_there' | 'opened_there' | 'done_here' | 'opened_here', number>;

export interface TaskSyncState {
  provider: TaskProvider | null;
  target: TaskList | null;
  include_personal: boolean;
  only_due: boolean;
  started: boolean;
  signed_in: boolean;
  last: { at: string; counts?: TaskCounts; error?: string; failed_count?: number; failed?: string[]; remaining?: number } | null;
}

export interface TaskPreview {
  counts: TaskCounts;
  changes: { kind: string; title: string; due: string | null; account: string }[];
  more: number;
  missing: number;
}

const SLOW = { timeout: 300_000 };
export const getTaskSync = async (): Promise<TaskSyncState> => (await apiClient.get('/task-sync')).data;
export const saveTaskSync = async (changes: Partial<TaskSyncState>): Promise<TaskSyncState> => (await apiClient.put('/task-sync', changes)).data;
export const setTodoistToken = async (token: string): Promise<TaskSyncState> => (await apiClient.put('/task-sync/todoist-token', { token }, SLOW)).data;
export const deleteTodoistToken = async (): Promise<void> => { await apiClient.delete('/task-sync/todoist-token'); };
export const getTaskLists = async (): Promise<TaskList[]> => (await apiClient.get('/task-sync/lists', SLOW)).data;
export const createTaskList = async (name: string): Promise<TaskList> => (await apiClient.post('/task-sync/lists', { name }, SLOW)).data;
export const previewTaskSync = async (): Promise<TaskPreview> => (await apiClient.get('/task-sync/preview', SLOW)).data;
export const runTaskSync = async (): Promise<{ counts: TaskCounts; remaining: number; failed_count: number }> => (await apiClient.post('/task-sync/run', null, SLOW)).data;
export const makeMissingTasks = async (): Promise<TaskSyncState> => (await apiClient.post('/task-sync/make-missing')).data;

export type MicrosoftFeature = 'task_sync' | 'chat_capture' | 'company_search';
export interface MicrosoftState {
  client_id: string;
  tenant: string;
  signed_in: boolean;
  scope: string;
  /** Asked for only when ticked: it often needs an administrator. */
  wide_scope: string | null;
  wide: boolean;
  pending: { user_code: string; verification_uri: string } | null;
}
export const getMicrosoft = async (feature: MicrosoftFeature): Promise<MicrosoftState> => (await apiClient.get(`/microsoft/${feature}`)).data;
export const startMicrosoft = async (feature: MicrosoftFeature, client_id: string, tenant: string, wide = false): Promise<{ user_code: string; verification_uri: string; interval: number }> =>
  (await apiClient.post(`/microsoft/${feature}/start`, { client_id, tenant, wide }, SLOW)).data;
export const pollMicrosoft = async (feature: MicrosoftFeature): Promise<{ state: 'waiting' | 'signed_in' }> => (await apiClient.post(`/microsoft/${feature}/poll`, null, SLOW)).data;
export const signOutMicrosoft = async (feature: MicrosoftFeature): Promise<void> => { await apiClient.delete(`/microsoft/${feature}`); };
