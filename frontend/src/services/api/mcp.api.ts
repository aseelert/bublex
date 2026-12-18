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
  /** The short lists a client can ask for with ?toolset= that contain this tool. */
  toolsets?: McpToolset[];
  /** Calls counted on this computer (tool name and number only). */
  calls?: number;
  errors?: number;
  last_used?: string | null;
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
  hidden_tools?: { name: string; feature: string; feature_key?: string; tokens?: number; topic?: string }[];
  /** About how many tokens the offered tool list costs a model, and how many the switched-off features save. */
  tokens_offered?: number;
  tokens_hidden?: number;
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
