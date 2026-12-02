/**
 * Agent chat API (backend/app/api/agent.py). The transcript travels with the client; the server keeps no state.
 * API keys are write-only: the server only reports has_key.
 */
import { apiClient } from './client';

export type ProviderKind = 'openai' | 'anthropic' | 'bob';

export interface AgentToolCall { id: string; name: string; arguments: Record<string, unknown> }
export interface AgentTranscriptItem {
  role: 'user' | 'assistant' | 'tool';
  content: string;
  tool_calls?: AgentToolCall[];
  tool_call_id?: string;
  name?: string;
}
export interface AgentStep { tool: string; arguments: Record<string, unknown>; ok: boolean; write: boolean; declined?: boolean; result?: string }
export interface CustomerCandidate { name: string; email: string; customer_id: number | null }
export interface AgentPending { id: string; tool: string; arguments: Record<string, unknown> }

export interface AgentProvider {
  id: string;
  name: string;
  kind: ProviderKind;
  base_url?: string;
  model: string;
  has_key?: boolean;
  expires_at?: string | null;
  external: boolean;
  connected?: boolean;
  models?: string[];
}

export interface AgentStatus {
  enabled: boolean;
  mcp_connected: boolean;
  tool_count: number;
  tool_counts: { local: number; external: number };
  max_tools: number;
  mcp_tool_total: number;
  tools: { name: string; write: boolean }[];
  local: AgentProvider & { connected: boolean; models: string[] };
  providers: AgentProvider[];
  bob_installed: boolean;
  system_prompt: string;
  system_prompt_is_default: boolean;
  model_advice: string;
}

export interface AgentChatResult {
  status: 'done' | 'needs_confirmation' | 'max_steps';
  transcript: AgentTranscriptItem[];
  steps: AgentStep[];
  answer?: string;
  pending?: AgentPending[];
  customer_candidates?: CustomerCandidate[];
  cost?: number;
  provider: { id: string; name: string; model: string; external: boolean };
}

export interface ProviderInput {
  id?: string;
  name: string;
  kind: ProviderKind;
  base_url: string;
  model: string;
  api_key?: string;
  expires_at?: string;
}

export const getAgentStatus = async (): Promise<AgentStatus> => (await apiClient.get('/agent/status')).data;

export const agentChat = async (body: {
  provider_id?: string;
  model?: string;
  transcript: AgentTranscriptItem[];
  approved?: boolean;
  customers?: CustomerCandidate[];
  /** Cross-account questions may use personal accounts (needs backend support; ignored otherwise). */
  include_private?: boolean;
}): Promise<AgentChatResult> => (await apiClient.post('/agent/chat', body, { timeout: 330000 })).data;

export const saveAgentProvider = async (input: ProviderInput): Promise<AgentProvider> =>
  (await apiClient.post('/agent/providers', input)).data;

export const deleteAgentProvider = async (id: string): Promise<void> => {
  await apiClient.delete(`/agent/providers/${id}`);
};

export const testAgentProvider = async (provider_id: string): Promise<{ ok: boolean; message: string }> =>
  (await apiClient.post('/agent/providers/test', { provider_id }, { timeout: 330000 })).data;

export const setAgentSystemPrompt = async (prompt: string | null): Promise<void> => {
  await apiClient.put('/agent/system-prompt', { prompt });
};

export interface AgentToolInfo { name: string; description: string; kind: 'read' | 'write' | 'delete'; selected: boolean; default: boolean }
export type ToolScope = 'local' | 'external';
/** `max` is null for the external scope: Claude, ChatGPT and Bob have no limit. */
export interface AgentToolCatalog { scope: ToolScope; max: number | null; is_default: boolean; tools: AgentToolInfo[] }

export const getAgentTools = async (scope: ToolScope = 'local'): Promise<AgentToolCatalog> => (await apiClient.get('/agent/tools', { params: { scope } })).data;

/** `null` restores the default set. */
export const setAgentTools = async (tools: string[] | null, scope: ToolScope = 'local'): Promise<AgentToolCatalog> =>
  (await apiClient.put('/agent/tools', { tools, scope })).data;

/** Model discovery: the provider is asked which models it offers (a saved provider uses its stored key). */
export const discoverAgentModels = async (input: { provider_id?: string; kind?: ProviderKind; base_url?: string; api_key?: string }): Promise<string[]> =>
  (await apiClient.post('/agent/providers/models', input, { timeout: 60000 })).data.models;

export interface BobMcpServer { name: string; target: string; enabled: boolean; transport: string; scope: string }
export interface BobStatus {
  installed: boolean; path: string | null; version: string | null;
  has_key: boolean; expires_at: string | null; days_left: number | null; key_expired: boolean;
  mcp_servers: BobMcpServer[];
  workspace: { installed: boolean; allowed: number; disabled: number; url: string | null; path: string };
}
export interface BobCheckItem { id: string; label: string; ok: boolean | null; detail: string }
export interface BobCheck { ok: boolean; items: BobCheckItem[] }

export const getBobStatus = async (): Promise<BobStatus> => (await apiClient.get('/agent/bob/status')).data;
export const installBobMcp = async (): Promise<BobStatus> => (await apiClient.post('/agent/bob/install')).data;
export const checkBob = async (): Promise<BobCheck> => (await apiClient.post('/agent/bob/check', null, { timeout: 180000 })).data;
