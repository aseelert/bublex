/**
 * Manager Report API
 * API client for manager report generation and chat functionality
 */
import { apiClient } from './client';
import { stoppable } from './ai-stop.api';
import type {
  ManagerReportData,
  ManagerReportFilters,
  ManagerReportChatResponse,
  ManagerReportGenerateRequest,
  ManagerReportChatRequest,
} from '../../types';

/**
 * Generate initial manager report based on filters
 */
export const generateManagerReport = async (
  filters: ManagerReportFilters
): Promise<ManagerReportData> => {
  const request: ManagerReportGenerateRequest = { filters };
  const response = await apiClient.post('/manager-report/generate', request);
  return response.data;
};

/**
 * Send chat message in context of manager report
 */
export const chatManagerReport = async (
  message: string,
  conversationId: string,
  filters: ManagerReportFilters,
  signal?: AbortSignal
): Promise<ManagerReportChatResponse> => {
  const request: ManagerReportChatRequest = {
    message,
    conversation_id: conversationId,
    filters,
  };
  const response = await apiClient.post('/manager-report/chat', request, stoppable(signal));
  return response.data;
};

/**
 * Get aggregated data for date range and accounts
 */
export const getManagerReportData = async (
  filters: ManagerReportFilters
): Promise<ManagerReportData> => {
  const response = await apiClient.get('/manager-report/data', {
    params: {
      start_date: filters.dateRange.start,
      end_date: filters.dateRange.end,
      account_ids: filters.accountIds.length > 0 ? filters.accountIds.join(',') : undefined,
      include_opportunities: filters.includeOpportunities,
      include_action_items: filters.includeActionItems,
      include_private: filters.includePrivate ? true : undefined,
    },
  });
  return response.data;
};

/**
 * Export report as Markdown
 */
export const exportManagerReport = async (
  reportData: ManagerReportData,
  conversationHistory: string
): Promise<Blob> => {
  const response = await apiClient.post(
    '/manager-report/export',
    {
      report_data: reportData,
      conversation_history: conversationHistory,
    },
    {
      responseType: 'blob',
    }
  );
  return response.data;
};