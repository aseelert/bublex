/**
 * useManagerReport Hook
 * Custom hook for managing manager report state and operations
 */
import { useState, useCallback, useEffect } from 'react';
import { generateManagerReport, chatManagerReport } from '../../services/api/manager-report.api';
import { readIncludePrivate } from '../../utils/account/personalAccounts';
import { localDate } from '../../utils/localDate';
import type {
  ManagerReportFilters,
  ManagerReportData,
  ManagerReportChatMessage,
} from '../../types';
import { getString, setString } from '../../utils/storage';

interface UseManagerReportReturn {
  // State
  filters: ManagerReportFilters;
  reportData: ManagerReportData | null;
  messages: ManagerReportChatMessage[];
  loading: boolean;
  error: string | null;
  conversationId: string;
  
  // Actions
  setFilters: (filters: ManagerReportFilters) => void;
  generateReport: () => Promise<void>;
  sendMessage: (message: string) => Promise<void>;
  clearMessages: () => void;
  resetReport: () => void;
}

const getDefaultFilters = (): ManagerReportFilters => {
  const end = new Date();
  const start = new Date();
  start.setDate(start.getDate() - 14); // Last 2 weeks
  
  return {
    dateRange: {
      start: localDate(start),
      end: localDate(end),
    },
    accountIds: [],
    includeOpportunities: true,
    includeActionItems: true,
    actionItemStatuses: ['open', 'in_progress', 'completed'], // Include all statuses by default
    useMilvus: false, // SQLite only by default, Milvus optional for richer content
    includeArchived: false, // Exclude archived notes by default
  };
};

const generateConversationId = (): string => {
  return `conv_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
};

export const useManagerReport = (): UseManagerReportReturn => {
  const [filters, setFilters] = useState<ManagerReportFilters>(getDefaultFilters());
  const [reportData, setReportData] = useState<ManagerReportData | null>(null);
  const [messages, setMessages] = useState<ManagerReportChatMessage[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [conversationId] = useState<string>(generateConversationId());

  // Load filters from localStorage on mount
  useEffect(() => {
    const savedFilters = getString('managerReportFilters');
    if (savedFilters) {
      try {
        const parsed = JSON.parse(savedFilters);
        setFilters(parsed);
      } catch (err) {
        console.error('Failed to parse saved filters:', err);
      }
    }
  }, []);

  // Save filters to localStorage when they change
  useEffect(() => {
    setString('managerReportFilters', JSON.stringify(filters));
  }, [filters]);

  const generateReport = useCallback(async () => {
    setLoading(true);
    setError(null);
    
    try {
      const data = await generateManagerReport({ ...filters, includePrivate: readIncludePrivate('manager-report') });
      setReportData(data);
      
      // Add system message with report summary
      const systemMessage: ManagerReportChatMessage = {
        role: 'system',
        content: `Report generated for ${data.accounts.length} account(s) from ${filters.dateRange.start} to ${filters.dateRange.end}`,
        timestamp: new Date().toISOString(),
        report_data: data,
      };
      
      setMessages([systemMessage]);
    } catch (err) {
      const errorMessage = err instanceof Error ? err.message : 'Failed to generate report';
      setError(errorMessage);
      console.error('Failed to generate report:', err);
    } finally {
      setLoading(false);
    }
  }, [filters]);

  const sendMessage = useCallback(async (message: string) => {
    if (!message.trim() || loading) return;
    
    // Add user message
    const userMessage: ManagerReportChatMessage = {
      role: 'user',
      content: message,
      timestamp: new Date().toISOString(),
    };
    
    setMessages((prev) => [...prev, userMessage]);
    setLoading(true);
    setError(null);
    
    try {
      const response = await chatManagerReport(message, conversationId, { ...filters, includePrivate: readIncludePrivate('manager-report') });
      const period = response.period;
      if (period && (period.start !== filters.dateRange.start || period.end !== filters.dateRange.end)) {
        // the question named its own period ("my 2026", "last month"): say which one the answer covers
        setMessages((prev) => [...prev, {
          role: 'system',
          content: `Answered for ${period.start} to ${period.end}, the period in your question.`,
          timestamp: new Date().toISOString(),
        }]);
      }
      
      // Add assistant message
      const assistantMessage: ManagerReportChatMessage = {
        role: 'assistant',
        content: response.response,
        timestamp: new Date().toISOString(),
      };
      
      setMessages((prev) => [...prev, assistantMessage]);
    } catch (err) {
      const errorMessage = err instanceof Error ? err.message : 'Failed to send message';
      setError(errorMessage);
      
      // Add error message
      const errorMsg: ManagerReportChatMessage = {
        role: 'assistant',
        content: `Sorry, I encountered an error: ${errorMessage}`,
        timestamp: new Date().toISOString(),
      };
      
      setMessages((prev) => [...prev, errorMsg]);
      console.error('Failed to send message:', err);
    } finally {
      setLoading(false);
    }
  }, [conversationId, filters, loading]);

  const clearMessages = useCallback(() => {
    setMessages([]);
  }, []);

  const resetReport = useCallback(() => {
    setReportData(null);
    setMessages([]);
    setError(null);
  }, []);

  return {
    filters,
    reportData,
    messages,
    loading,
    error,
    conversationId,
    setFilters,
    generateReport,
    sendMessage,
    clearMessages,
    resetReport,
  };
};