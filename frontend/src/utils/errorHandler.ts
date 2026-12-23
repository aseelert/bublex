/**
 * Centralized Error Handling Utilities
 * =====================================
 * 
 * Provides consistent error handling and user-friendly error messages
 * across the frontend application.
 * 
 * Features:
 * - Parse API error responses
 * - Generate user-friendly error messages
 * - Log errors for debugging
 * - Toast notifications for errors
 * 
 * Usage:
 *   import { handleApiError, getErrorMessage } from '@/utils/errorHandler';
 *   
 *   try {
 *     await createNote(data);
 *   } catch (error) {
 *     const message = handleApiError(error);
 *     showToast(message, 'error');
 *   }
 */

import { AxiosError } from 'axios';

export interface ApiErrorResponse {
  error: string;
  message: string;
  /** FastAPI's own errors: the reason as text, or a list for a rejected field */
  detail?: string | Array<{ msg?: string; loc?: Array<string | number> }> | { message?: string };
  context?: Record<string, any>;
  errors?: Array<{
    field: string;
    message: string;
    type: string;
  }>;
  path?: string;
}

/** The rejected field in front of its reason: ['body', 'folder_path'] is "Folder path: ". */
function fieldName(loc?: Array<string | number>): string {
  const field = loc?.slice(1).filter((part) => typeof part === 'string').pop();
  return field ? `${String(field).charAt(0).toUpperCase()}${String(field).slice(1).replace(/_/g, ' ')}: ` : '';
}

/** The reasons in FastAPI's list for rejected fields, as one text. */
export function rejectedFields(list: Array<{ msg?: string; loc?: Array<string | number> }>): string {
  return list.filter(e => e.msg).map(e => `${fieldName(e.loc)}${e.msg!.replace(/^Value error, /, '')}`).join(', ');
}

/**
 * Extract error message from various error types
 */
export function getErrorMessage(error: unknown): string {
  if (!error) {
    return 'An unknown error occurred';
  }

  // Axios error with response
  if (isAxiosError(error) && error.response) {
    const data = error.response.data as ApiErrorResponse;
    
    // Structured API error response
    if (data?.message) {
      // If there are validation errors, format them nicely
      if (data.errors && data.errors.length > 0) {
        const fieldErrors = data.errors
          .map(e => `${e.field}: ${e.message}`)
          .join(', ');
        return `${data.message}: ${fieldErrors}`;
      }
      
      // If there's context, include relevant details
      if (data.context && Object.keys(data.context).length > 0) {
        const contextStr = Object.entries(data.context)
          .map(([key, value]) => `${key}: ${value}`)
          .join(', ');
        return `${data.message} (${contextStr})`;
      }
      
      return data.message;
    }
    
    if (typeof data?.detail === 'string' && data.detail) return data.detail;
    if (Array.isArray(data?.detail)) {
      const reasons = rejectedFields(data.detail);
      if (reasons) return reasons;
    } else if (typeof data?.detail === 'object' && data.detail?.message) {
      return data.detail.message;
    }

    // Fallback to status text
    return error.response.statusText || `Error ${error.response.status}`;
  }

  // Axios error without response (network error)
  if (isAxiosError(error)) {
    if (error.code === 'ECONNABORTED') {
      return 'Request timeout - the server took too long to respond';
    }
    if (error.code === 'ERR_NETWORK') {
      return 'Network error - please check your connection';
    }
    return error.message || 'Network error occurred';
  }

  // Standard Error object
  if (error instanceof Error) {
    return error.message;
  }

  // String error
  if (typeof error === 'string') {
    return error;
  }

  // Unknown error type
  return 'An unexpected error occurred';
}

/**
 * Type guard for Axios errors
 */
function isAxiosError(error: unknown): error is AxiosError {
  return (error as AxiosError).isAxiosError === true;
}

/**
 * Handle API errors and return user-friendly message
 * Also logs the error for debugging
 */
export function handleApiError(error: unknown, context?: string): string {
  const message = getErrorMessage(error);
  
  // Log error with context for debugging
  console.error(`API Error${context ? ` (${context})` : ''}:`, {
    message,
    error,
    timestamp: new Date().toISOString(),
  });

  return message;
}

/**
 * Get error details for display in UI
 */
export function getErrorDetails(error: unknown): {
  title: string;
  message: string;
  details?: string;
  code?: string;
} {
  if (isAxiosError(error) && error.response) {
    const data = error.response.data as ApiErrorResponse;
    
    return {
      title: getErrorTitle(error.response.status),
      message: data.message || error.response.statusText,
      details: data.context ? JSON.stringify(data.context, null, 2) : undefined,
      code: data.error,
    };
  }

  return {
    title: 'Error',
    message: getErrorMessage(error),
    // Plain JavaScript errors (for example a crash while rendering) carry a stack for bug reports.
    details: error instanceof Error ? error.stack : undefined,
  };
}

/**
 * Get user-friendly error title based on status code
 */
function getErrorTitle(status: number): string {
  switch (status) {
    case 400:
      return 'Bad Request';
    case 401:
      return 'Unauthorized';
    case 403:
      return 'Forbidden';
    case 404:
      return 'Not Found';
    case 409:
      return 'Conflict';
    case 422:
      return 'Validation Error';
    case 429:
      return 'Too Many Requests';
    case 500:
      return 'Server Error';
    case 503:
      return 'Service Unavailable';
    default:
      return 'Error';
  }
}

/**
 * Check if error is a specific type
 */
export function isNotFoundError(error: unknown): boolean {
  return isAxiosError(error) && error.response?.status === 404;
}

export function isValidationError(error: unknown): boolean {
  return isAxiosError(error) && error.response?.status === 422;
}

export function isServiceUnavailableError(error: unknown): boolean {
  return isAxiosError(error) && error.response?.status === 503;
}

export function isNetworkError(error: unknown): boolean {
  return isAxiosError(error) && !error.response;
}

/**
 * Format validation errors for display
 */
export function formatValidationErrors(error: unknown): string[] {
  if (!isAxiosError(error) || !error.response) {
    return [];
  }

  const data = error.response.data as ApiErrorResponse;
  if (!data.errors || data.errors.length === 0) {
    return [];
  }

  return data.errors.map(e => `${e.field}: ${e.message}`);
}

/**
 * Plain-text report for "Copy details" on the crash screen: what failed, where, and which build,
 * so it can be pasted into an issue. Contains no note content, only error text and the route.
 */
export function buildErrorReport(
  error: unknown,
  meta: { componentStack?: string | null; route?: string; version?: string; commit?: string; userAgent?: string; now?: Date } = {},
): string {
  const err = error instanceof Error ? error : null;
  const lines = [
    `Error: ${err?.name ?? 'Error'}`,
    `Message: ${getErrorMessage(error)}`,
    meta.route ? `Route: ${meta.route}` : '',
    meta.version ? `App version: ${meta.version}${meta.commit ? ` (${meta.commit})` : ''}` : '',
    meta.userAgent ? `Browser: ${meta.userAgent}` : '',
    `Timestamp: ${(meta.now ?? new Date()).toISOString()}`,
    err?.stack ? `\nStack:\n${err.stack}` : '',
    meta.componentStack ? `\nComponent stack:${meta.componentStack}` : '',
  ];
  return lines.filter(Boolean).join('\n');
}
