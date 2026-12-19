/**
 * MCP API
 * Live status of the built-in MCP endpoint (Settings → MCP). The endpoint itself
 * lives at /mcp on the backend and is used by MCP clients, not by the frontend. The bearer token
 * those clients need is read and regenerated here (BL-001).
 */
import { apiClient } from './client';

export type McpToolKind = 'read' | 'write' | 'delete';

export type McpToolset = 'read' | 'core';

export interface McpTool {
  name: string;
  description: string;
  kind: McpToolKind;
  /** The group Settings → MCP → Tools lists the tool in (Notes, Goals, ...). */
  topic?: string;
  /** The feature switch the topic stands for (Settings → Admin → Features), or null for the core topics. */
  topic_feature?: string | null;
  /** About how many tokens the definition costs in the tool list (characters / 4). */
  tokens?: number;
  /** Every assistant needs it: it cannot be turned off in Settings → MCP → Tools. */
  required?: boolean;
  /** The place in the server's tool list (one order across tools, deselected_tools and hidden_tools). */
  order?: number;
  /** The short lists a client can ask for with ?toolset= that contain this tool. */
  toolsets?: McpToolset[];
  /** Calls counted on this computer (tool name and number only). */
  calls?: number;
  errors?: number;
  last_used?: string | null;
}

export interface McpHiddenTool {
  name: string;
  /** Label and key of the switched-off feature that hides the tool. */
  feature: string;
  feature_key?: string;
  tokens?: number;
  topic?: string;
  topic_feature?: string | null;
  description?: string;
  kind?: McpToolKind;
  order?: number;
  /** Also turned off by hand: it stays off when the feature is switched on again. */
  deselected?: boolean;
}

export interface McpStatus {
  running: boolean;
  name: string;
  version: string;
  endpoint: string;
  transport: string;
  protocol_versions: string[];
  tools: McpTool[];
  /** Tools of switched-off features (Settings → Admin → Features): not offered. */
  hidden_tools?: McpHiddenTool[];
  /** Switched on, but turned off by hand in Settings → MCP → Tools: not offered, a call is refused. */
  deselected_tools?: McpTool[];
  /** About how many tokens the offered tool list costs a model, how many the switched-off features save and how many the tools turned off by hand. */
  tokens_offered?: number;
  tokens_hidden?: number;
  tokens_deselected?: number;
  /** Since when calls are counted. */
  usage_since?: string | null;
}

export const getMcpStatus = async (): Promise<McpStatus> => {
  const response = await apiClient.get<McpStatus>('/mcp/status');
  return response.data;
};

/** Forget the call counts and start counting again. */
export const resetMcpUsage = async (): Promise<{ usage_since: string }> => {
  const response = await apiClient.post<{ usage_since: string }>('/mcp/usage/reset');
  return response.data;
};

export interface McpSettings {
  /** Bearer token MCP clients send to /mcp (created on first use, changed only by regenerate). */
  token: string;
  /** Mirrors the feature flag `mcp_token_required`. */
  token_required: boolean;
  created_at: string | null;
  regenerated_at: string | null;
}

export const getMcpSettings = async (): Promise<McpSettings> => {
  const response = await apiClient.get<McpSettings>('/mcp-settings');
  return response.data;
};

/** Replaces the token: the old one stops working at once and every MCP client must be updated. */
export const regenerateMcpToken = async (): Promise<McpSettings> => {
  const response = await apiClient.post<McpSettings>('/mcp-settings/regenerate-token');
  return response.data;
};

/** A preset of Settings → MCP → Tools: Everything (`all`), Daily work (`core`), Read only (`read`). Its tools are the
 *  toolset of the same name (`?toolset=`) plus the required tools, before the feature switches. */
export interface McpToolPreset {
  key: McpPresetKey;
  label: string;
  description: string;
  tools: string[];
}

export type McpPresetKey = 'all' | 'core' | 'read';

/** The tools turned off by hand in Settings → MCP → Tools. `required` can never be turned off. */
export interface McpToolSelection {
  off: string[];
  required: string[];
  customized: boolean;
  /** The preset the choice equals, else `custom` (read off the choice, not stored). */
  preset?: McpPresetKey | 'custom';
  presets?: McpToolPreset[];
}

export const getMcpToolSelection = async (): Promise<McpToolSelection> => {
  const response = await apiClient.get<McpToolSelection>('/mcp-settings/tools');
  return response.data;
};

/** Replaces the choice: `off` are not offered to MCP clients or the AI Bubbler, and a call to them is refused. `[]` is "Reset to default". */
export const setMcpToolSelection = async (off: string[]): Promise<McpToolSelection> => {
  const response = await apiClient.put<McpToolSelection>('/mcp-settings/tools', { off });
  return response.data;
};
