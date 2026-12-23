/**
 * useManagerReport Hook
 * Custom hook for managing manager report state and operations
 */
import { useState, useCallback, useEffect, useRef } from 'react';
import { useCancelableRequest } from '../../hooks/useCancelableRequest';
import { isAiStopped } from '../../utils/ai/aiStop';
import { generateManagerReport, chatManagerReport, exportManagerReport } from '../../services/api/manager-report.api';
import { readIncludePrivate } from '../../utils/account/personalAccounts';
import { getErrorMessage } from '../../utils/errorHandler';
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
  /** The generated report as Markdown, the same text as the export. */
  reportText: string | null;
  messages: ManagerReportChatMessage[];
  loading: boolean;
  error: string | null;
  conversationId: string;
  /** A chat answer is being written; `stopChat` ends it and hands the question back (`stoppedQuestion`). */
  chatting: boolean;
  stopChat: () => void;
  stoppedQuestion: { text: string; at: number } | null;
  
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

const savedFilters = (): ManagerReportFilters => {
  try {
    return { ...getDefaultFilters(), ...JSON.parse(getString('managerReportFilters') || '{}') };
  } catch (err) {
    console.error('Failed to parse saved filters:', err);
    return getDefaultFilters();
  }
};

const generateConversationId = (): string => {
  return `conv_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
};

export const useManagerReport = (): UseManagerReportReturn => {
  const [filters, setFilters] = useState<ManagerReportFilters>(savedFilters);
  const [reportText, setReportText] = useState<string | null>(null);
  const [reportData, setReportData] = useState<ManagerReportData | null>(null);
  const [messages, setMessages] = useState<ManagerReportChatMessage[]>([]);
  const [loading, setLoading] = useState(false);
  const [chatting, setChatting] = useState(false); // a chat answer is being written (it can be stopped)
  const [stoppedQuestion, setStoppedQuestion] = useState<{ text: string; at: number } | null>(null);
  const chatRequest = useCancelableRequest();
  const undoQuestion = useRef<(() => void) | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [conversationId] = useState<string>(generateConversationId());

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
      exportManagerReport(data, '').then((file) => file.text()).then(setReportText).catch((err) => console.error('Failed to write the report:', err));
      
      // Add system message with report summary
      const systemMessage: ManagerReportChatMessage = {
        role: 'system',
        content: `Report generated for ${data.accounts.length} account(s) from ${filters.dateRange.start} to ${filters.dateRange.end}`,
        timestamp: new Date().toISOString(),
        report_data: data,
      };
      
      setMessages([systemMessage]);
    } catch (err) {
      const errorMessage = getErrorMessage(err);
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
    setChatting(true);
    setError(null);
    // A stop takes the question out of the chat again and hands it back to the input field.
    const putBack = () => {
      setMessages((prev) => prev.filter((m) => m !== userMessage));
      setStoppedQuestion({ text: message, at: Date.now() });
      setLoading(false);
      setChatting(false);
    };
    undoQuestion.current = putBack;
    const signal = chatRequest.start();

    try {
      const response = await chatManagerReport(message, conversationId, { ...filters, includePrivate: readIncludePrivate('manager-report') }, signal);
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
      if (isAiStopped(err)) { if (!signal.aborted) putBack(); return; } // stopped here or from the AI indicator
      const errorMessage = getErrorMessage(err);
      // said once, as the answer
      const errorMsg: ManagerReportChatMessage = {
        role: 'assistant',
        content: `Sorry, I encountered an error: ${errorMessage}`,
        timestamp: new Date().toISOString(),
      };
      
      setMessages((prev) => [...prev, errorMsg]);
      console.error('Failed to send message:', err);
    } finally {
      if (!signal.aborted) { undoQuestion.current = null; setLoading(false); setChatting(false); }
    }
  }, [conversationId, filters, loading, chatRequest]);

  const stopChat = useCallback(() => {
    if (!undoQuestion.current) return;
    chatRequest.stop();
    undoQuestion.current();
    undoQuestion.current = null;
  }, [chatRequest]);

  const clearMessages = useCallback(() => {
    setMessages([]);
  }, []);

  const resetReport = useCallback(() => {
    setReportData(null);
    setReportText(null);
    setMessages([]);
    setError(null);
  }, []);

  return {
    filters,
    reportData,
    reportText,
    messages,
    loading,
    error,
    conversationId,
    chatting,
    stopChat,
    stoppedQuestion,
    setFilters,
    generateReport,
    sendMessage,
    clearMessages,
    resetReport,
  };
};