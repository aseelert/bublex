/**
 * Agent chat API (backend/app/api/agent.py). The transcript travels with the client; the server keeps no state.
 * API keys are write-only: the server only reports has_key.
 */
import { apiClient } from './client';
import { fetchApi } from '../../utils/auth/loginRequired';

export type ProviderKind = 'openai' | 'anthropic' | 'bob';

export interface AgentToolCall { id: string; name: string; arguments: Record<string, unknown> }
export interface AgentTranscriptItem {
  role: 'user' | 'assistant' | 'tool';
  content: string;
  tool_calls?: AgentToolCall[];
  tool_call_id?: string;
  name?: string;
}
export interface AgentStep { tool: string; arguments: Record<string, unknown>; ok: boolean; write: boolean; declined?: boolean; result?: string; running?: boolean }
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
  /** Size of the Small model preset with the wiki tools (not a limit). */
  max_tools: number;
  tool_preset?: string;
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
  status: 'done' | 'needs_confirmation' | 'max_steps' | 'stopped' | 'error';
  transcript: AgentTranscriptItem[];
  steps: AgentStep[];
  answer?: string;
  error?: string;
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

interface AgentChatBody {
  provider_id?: string;
  model?: string;
  transcript: AgentTranscriptItem[];
  approved?: boolean;
  customers?: CustomerCandidate[];
  /** Cross-account questions may use personal accounts (needs backend support; ignored otherwise). */
  include_private?: boolean;
  /** Account Bubbler: every tool call is limited to this account. */
  account_id?: number;
}

type AgentChatEvent =
  | { type: 'ready'; run_id: string }
  | { type: 'step'; index: number; step: AgentStep }
  | { type: 'result'; result: AgentChatResult }
  | { type: 'error'; message: string };

export async function agentChat(body: AgentChatBody, signal: AbortSignal, onEvent: (event: AgentChatEvent) => void): Promise<AgentChatResult> {
  const response = await fetchApi(apiClient.getUri({ url: '/agent/chat/stream' }), {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal,
  });
  if (!response.ok) {
    const data = await response.json().catch(() => null);
    throw new Error(typeof data?.detail === 'string' ? data.detail : `Chat request failed (${response.status})`);
  }
  if (!response.body) throw new Error('The chat stream is unavailable.');

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  try {
    while (true) {
      const { done, value } = await reader.read();
      buffer += decoder.decode(value, { stream: !done });
      while (buffer.includes('\n')) {
        const newline = buffer.indexOf('\n');
        const line = buffer.slice(0, newline);
        buffer = buffer.slice(newline + 1);
        if (!line.trim()) continue;
        const event = JSON.parse(line) as AgentChatEvent;
        if (event.type === 'result') return event.result;
        if (event.type === 'error') throw new Error(event.message);
        onEvent(event);
      }
      if (done) throw new Error('The chat connection ended before a final answer.');
    }
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

export const stopAgentChat = async (runId: string): Promise<void> => {
  await apiClient.post(`/agent/chat/stream/${runId}/stop`, null, { timeout: 5000 });
};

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

export interface AgentToolInfo { name: string; description: string; kind: 'read' | 'write' | 'delete'; selected: boolean; default: boolean; tokens: number }
export type ToolScope = 'local' | 'external';
/** A tool preset of the AI Bubbler: small (the day-to-day set), all (Everything), core (Daily work) or read (Read only). */
export interface AgentToolPreset { key: string; label: string; description: string; count: number; tokens?: number }
/** `max` is null (no hard limit); `token_hint` (12000 for the local model, null for external): above it a warning, never a limit.
 * `preset` is the preset in use or `custom` for a hand-picked list. */
export interface AgentToolCatalog {
  scope: ToolScope; max: number | null; token_hint: number | null; is_default: boolean;
  preset: string; presets: AgentToolPreset[]; tools: AgentToolInfo[];
}

export const getAgentTools = async (scope: ToolScope = 'local'): Promise<AgentToolCatalog> => (await apiClient.get('/agent/tools', { params: { scope } })).data;

/** `null` restores the default set. */
export const setAgentTools = async (tools: string[] | null, scope: ToolScope = 'local'): Promise<AgentToolCatalog> =>
  (await apiClient.put('/agent/tools', { tools, scope })).data;

/** Use a preset (small, all, core, read) for this scope; it follows new tools. A later list makes it custom again. */
export const setAgentToolPreset = async (preset: string, scope: ToolScope = 'local'): Promise<AgentToolCatalog> =>
  (await apiClient.put('/agent/tools', { preset, scope })).data;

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
