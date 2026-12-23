/**
 * AI Settings API
 * Ollama configuration and model management
 */
import { apiClient } from './client';

export interface OutreachPrompt {
  id: string;
  name: string;
  prompt: string;
}

export interface LinkedInOutreachTemplate {
  id: string;
  name: string;
  content: string;
}

export interface AISettings {
  ollama_base_url: string;
  chat_model: string;
  embedding_model: string;
  rewrite_prompt_de: string;
  rewrite_prompt_en: string;
  summary_prompt: string;
  manager_report_prompt: string;
  action_item_summary_prompt: string;
  title_prompt_de: string;
  title_prompt_en: string;
  rag_chat_prompt: string;
  classification_prompt: string;
  /** Per-document digest used when summarizing a note with document attachments. */
  document_summary_prompt: string;
  /** Manager-report chat suggested questions, one per line. */
  manager_report_quick_prompts: string;
  /** LinkedIn outreach prompts, message templates and product tags. */
  linkedin_outreach_prompts?: OutreachPrompt[];
  linkedin_outreach_templates?: LinkedInOutreachTemplate[];
  linkedin_outreach_products?: LinkedInOutreachTemplate[];
}

export interface OllamaConnectionStatus {
  connected: boolean;
  available_models: string[];
  error?: string;
  /** "ai_off" while AI is switched off: Ollama was not asked (GET /ai-settings/ollama-status). */
  reason?: 'ai_off' | null;
  /** The default chat model, while Ollama answers but does not have it. */
  missing_model?: string | null;
}

/** One row of Settings → AI → Download models (GET /ai-settings/recommended-models). */
export interface RecommendedModel {
  /** Exact Ollama tag, pulled as is. */
  name: string;
  label: string;
  kind: 'chat' | 'embedding';
  /** Download size from ollama.com, e.g. "16–19 GB". */
  size: string;
  /** Context window, e.g. "256K". */
  context: string | null;
  /** Mac memory the model fits in comfortably. */
  min_ram_gb: number | null;
  /** Ollama lists the "tools" capability: the AI Bubbler can use the model. */
  tools: boolean;
  /** Other tags of the same download (gemma4 = gemma4:e4b), so an installed alias counts as installed. */
  aliases: string[];
  description: string;
  rank: number | null;
  medal: string;
  de: number | null;
  en: number | null;
  summary: number | null;
  long_context: number | null;
  speed: number | null;
  overall: string | null;
}

export interface ModelPullStatus {
  status: 'success' | 'error';
  model_name: string;
  progress?: number;
  error?: string;
}

export const getAISettings = async (): Promise<AISettings> => {
  const response = await apiClient.get('/ai-settings');
  return response.data;
};

export const updateAISettings = async (settings: Partial<AISettings>): Promise<AISettings> => {
  const response = await apiClient.put('/ai-settings', settings);
  return response.data;
};

export const resetAIPrompts = async (): Promise<AISettings> => {
  const response = await apiClient.post('/ai-settings/reset-prompts');
  return response.data;
};

export const critiquePrompt = async (prompt: string): Promise<{ critique: string }> => {
  const response = await apiClient.post('/ai-settings/critique-prompt', { prompt });
  return response.data;
};

export const checkOllamaStatus = async (timeoutMs?: number): Promise<OllamaConnectionStatus> => {
  const response = await apiClient.get('/ai-settings/ollama-status', timeoutMs ? { timeout: timeoutMs } : undefined);
  return response.data;
};

export const testOllamaConnection = async (url: string): Promise<OllamaConnectionStatus> => {
  const response = await apiClient.post('/ai-settings/test-connection', null, { params: { url } });
  return response.data;
};

export const getRecommendedModels = async (): Promise<{ models: RecommendedModel[] }> => {
  const response = await apiClient.get('/ai-settings/recommended-models');
  return response.data;
};

export const pullModel = async (modelName: string): Promise<ModelPullStatus> => {
  const response = await apiClient.post('/ai-settings/pull-model', { model_name: modelName }, { timeout: 600000 }); // 10 min timeout
  return response.data;
};

export const deleteModel = async (modelName: string): Promise<{ status: string; message: string }> => {
  const response = await apiClient.delete('/ai-settings/delete-model', { params: { model_name: modelName } });
  return response.data;
};

// ── Per-feature model routing (external providers, flag `ai_external_features`) ──
export interface FeatureModelFeature {
  id: string;
  label: string;
  description: string;
  provider_id: string | null;
  model: string | null;
  /** What runs while external models are on: the route of the feature, else the global default. */
  effective_provider_id?: string | null;
  effective_model?: string | null;
}

export interface FeatureModelProvider {
  id: string;
  label: string;
  kind: 'ollama' | 'openai' | 'anthropic' | 'bob';
  models: string[];
}

export interface FeatureModelsResponse {
  enabled: boolean;
  /** Global default for every feature without a route of its own (#113); provider_id null = local Ollama. */
  default?: { provider_id: string | null; model: string | null };
  features: FeatureModelFeature[];
  providers: FeatureModelProvider[];
}

export type FeatureModelRoutes = Record<string, { provider_id: string | null; model: string | null }>;

export const getFeatureModels = async (): Promise<FeatureModelsResponse> => {
  const response = await apiClient.get('/ai-settings/feature-models');
  return response.data;
};

export const saveFeatureModels = async (
  routes: FeatureModelRoutes,
  defaultModel?: { provider_id: string | null; model: string | null },
): Promise<FeatureModelsResponse> => {
  const response = await apiClient.put('/ai-settings/feature-models', defaultModel ? { routes, default: defaultModel } : { routes });
  return response.data;
};

// ── Search index model (embeddings): local Ollama or an OpenAI-compatible server (#98) ──

export type EmbeddingProviderKind = 'ollama' | 'openai';

export interface EmbeddingProviderStatus {
  provider: EmbeddingProviderKind;
  /** True when an outside server makes the vectors: it receives the text of the notes that are indexed. */
  outside: boolean;
  base_url: string;
  model: string;
  /** Numbers per vector (1024 for the local default). */
  dimensions: number;
  request_dimensions: boolean;
  has_key: boolean;
  key_stored_in: string;
  /** Label of the vectors the configured model makes, e.g. "text-embedding-3-small via api.openai.com". */
  model_id: string;
  collection: string;
  /** Indexed notes whose vectors come from another model: search uses words only until they are re-indexed. */
  stale_notes: number;
  reindex_needed: boolean;
}

export interface EmbeddingProviderUpdate {
  provider: EmbeddingProviderKind;
  base_url?: string;
  model?: string;
  api_key?: string;
  clear_key?: boolean;
  /** Ask the server for vectors of this size (models such as text-embedding-3-* can shorten them). */
  dimensions?: number | null;
  /** Must be true to choose an outside server: it receives the text of your notes. */
  confirm_outside?: boolean;
}

export const getEmbeddingProvider = async (): Promise<EmbeddingProviderStatus> => {
  const response = await apiClient.get('/ai-settings/embeddings');
  return response.data;
};

export const saveEmbeddingProvider = async (update: EmbeddingProviderUpdate): Promise<EmbeddingProviderStatus> => {
  const response = await apiClient.put('/ai-settings/embeddings', update, { timeout: 90000 });
  return response.data;
};
