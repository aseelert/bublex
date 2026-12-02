/**
 * Prompt library API (custom prompts, language variants).
 */
import { apiClient } from './client';

export type PromptLanguage = 'de' | 'en' | null;

export interface BuiltinPrompt {
  language: PromptLanguage;
  field: string;
  body: string;
  /** Text the system ships with (what "Restore default" returns to). */
  default_body: string;
  /** True when the system prompt has been overwritten in AI / Ollama. */
  customized: boolean;
}

/** A system prompt stored in ai_settings, with its shipped default. */
export interface SystemPrompt {
  field: string;
  /** Library application area, or null (e.g. the manager-report quick questions). */
  application: string | null;
  language: PromptLanguage;
  body: string;
  default_body: string;
  overwritten: boolean;
}

export interface PromptApplication {
  key: string;
  label: string;
  description: string;
  languages: string[];
  placeholders: string[];
  builtin: BuiltinPrompt[];
}

export interface CustomPrompt {
  id: number;
  name: string;
  application: string;
  language: PromptLanguage;
  model_hint?: string | null;
  description?: string | null;
  body: string;
  created_at?: string;
  updated_at?: string;
}

export type PromptInput = {
  name: string;
  application: string;
  language: PromptLanguage;
  model_hint?: string | null;
  description?: string | null;
  body: string;
};

export const getPromptApplications = async (): Promise<PromptApplication[]> =>
  (await apiClient.get('/prompts/applications')).data;

export const getCustomPrompts = async (application?: string): Promise<CustomPrompt[]> =>
  (await apiClient.get('/prompts', { params: application ? { application } : undefined })).data;

export const createCustomPrompt = async (input: PromptInput): Promise<CustomPrompt> =>
  (await apiClient.post('/prompts', input)).data;

export const updateCustomPrompt = async (id: number, input: Partial<Omit<PromptInput, 'application'>>): Promise<CustomPrompt> =>
  (await apiClient.put(`/prompts/${id}`, input)).data;

export const duplicateCustomPrompt = async (id: number, options: { name?: string; language?: PromptLanguage } = {}): Promise<CustomPrompt> =>
  (await apiClient.post(`/prompts/${id}/duplicate`, options)).data;

export const deleteCustomPrompt = async (id: number): Promise<void> => {
  await apiClient.delete(`/prompts/${id}`);
};

/** Human-readable message from an API error (422 validation detail etc.). */
export const promptErrorMessage = (error: unknown, fallback = 'Request failed'): string => {
  const detail = (error as { response?: { data?: { detail?: unknown } } })?.response?.data?.detail;
  return typeof detail === 'string' ? detail : fallback;
};

export interface PromptAssignment {
  application: string;
  label: string;
  prompt_id: number | null;
  prompt_name: string | null;
  source: 'custom' | 'builtin';
}

export const getPromptAssignments = async (): Promise<PromptAssignment[]> =>
  (await apiClient.get('/prompts/assignments')).data;

/** `promptId = null` restores the built-in default. */
export const assignPrompt = async (application: string, promptId: number | null): Promise<PromptAssignment> =>
  (await apiClient.put(`/prompts/assignments/${application}`, { prompt_id: promptId })).data;

export const getSystemPrompts = async (): Promise<SystemPrompt[]> =>
  (await apiClient.get('/prompts/system')).data;
