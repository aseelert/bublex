/**
 * Debug API
 * Debug logging endpoints
 */
import { apiClient } from './client';

export interface LogMessage {
  timestamp: string;
  level: string;
  logger: string;
  message: string;
  module?: string;
  funcName?: string;
  lineno?: number;
}

export interface LogFileInfo {
  name: string;
  path: string;
  size: number;
  type: string;
}

export const getDebugLogs = async (limit: number = 100): Promise<{ count: number; logs: LogMessage[] }> => {
  const response = await apiClient.get('/debug/logs', { params: { limit } });
  return response.data;
};

export const clearDebugLogs = async (): Promise<{ message: string }> => {
  const response = await apiClient.delete('/debug/logs');
  return response.data;
};

export const getLogFiles = async (): Promise<{ logs_dir: string; files: LogFileInfo[] }> => {
  const response = await apiClient.get('/debug/log-files');
  return response.data;
};

export const getLogFileContent = async (logType: string, lines: number = 100): Promise<{ log_type: string; file: string; total_lines: number; returned_lines: number; content: string }> => {
  const response = await apiClient.get(`/debug/log-file/${logType}`, { params: { lines } });
  return response.data;
};

export const getFrontendLogs = async (limit: number = 100): Promise<{ count: number; logs: LogMessage[] }> => {
  const response = await apiClient.get('/debug/frontend-logs', { params: { limit } });
  return response.data;
};

export const clearFrontendLogs = async (): Promise<{ message: string }> => {
  const response = await apiClient.delete('/debug/frontend-logs');
  return response.data;
};
