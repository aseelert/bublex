/**
 * Error Display Component
 * =======================
 * 
 * Reusable component for displaying errors in the UI with detailed information.
 * 
 * Features:
 * - Shows error title, message, and optional details
 * - Expandable details section for technical information
 * - Retry button for recoverable errors
 * - Copy error details to clipboard
 * 
 * Usage:
 *   <ErrorDisplay
 *     error={error}
 *     onRetry={() => refetch()}
 *     context="Loading notes"
 *   />
 */

import { useState } from 'react';
import { AlertCircle, ChevronDown, ChevronUp, Copy, RefreshCw } from 'lucide-react';
import { getErrorDetails } from '../../utils/errorHandler';

interface ErrorDisplayProps {
  error: unknown;
  onRetry?: () => void;
  context?: string;
  className?: string;
}

export default function ErrorDisplay({ error, onRetry, context, className = '' }: ErrorDisplayProps) {
  const [showDetails, setShowDetails] = useState(false);
  const [copied, setCopied] = useState(false);
  
  const errorDetails = getErrorDetails(error);

  const handleCopyDetails = async () => {
    const detailsText = `
Error: ${errorDetails.title}
Message: ${errorDetails.message}
${errorDetails.code ? `Code: ${errorDetails.code}` : ''}
${errorDetails.details ? `Details: ${errorDetails.details}` : ''}
${context ? `Context: ${context}` : ''}
Timestamp: ${new Date().toISOString()}
    `.trim();

    try {
      await navigator.clipboard.writeText(detailsText);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch (err) {
      console.error('Failed to copy error details:', err);
    }
  };

  return (
    <div className={`bg-error-light border border-error rounded-lg p-4 ${className}`}>
      {/* Error Header */}
      <div className="flex items-start gap-3">
        <AlertCircle className="w-5 h-5 text-error flex-shrink-0 mt-0.5" />
        <div className="flex-1 min-w-0">
          <h3 className="text-sm font-semibold text-error-dark">
            {errorDetails.title}
            {context && <span className="font-normal text-error-dark"> - {context}</span>}
          </h3>
          <p className="mt-1 text-sm text-error-dark">{errorDetails.message}</p>
          
          {/* Error Code */}
          {errorDetails.code && (
            <p className="mt-1 text-xs text-error font-mono">
              Error Code: {errorDetails.code}
            </p>
          )}
        </div>
      </div>

      {/* Action Buttons */}
      <div className="mt-3 flex items-center gap-2">
        {onRetry && (
          <button
            onClick={onRetry}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-sm font-medium text-error-dark bg-surface border border-error rounded-md hover:bg-error-light transition-colors"
          >
            <RefreshCw className="w-4 h-4" />
            Retry
          </button>
        )}
        
        {errorDetails.details && (
          <button
            onClick={() => setShowDetails(!showDetails)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-sm font-medium text-error-dark bg-surface border border-error rounded-md hover:bg-error-light transition-colors"
          >
            {showDetails ? (
              <>
                <ChevronUp className="w-4 h-4" />
                Hide Details
              </>
            ) : (
              <>
                <ChevronDown className="w-4 h-4" />
                Show Details
              </>
            )}
          </button>
        )}
        
        <button
          onClick={handleCopyDetails}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-sm font-medium text-error-dark bg-surface border border-error rounded-md hover:bg-error-light transition-colors"
        >
          <Copy className="w-4 h-4" />
          {copied ? 'Copied!' : 'Copy Error'}
        </button>
      </div>

      {/* Expandable Details */}
      {showDetails && errorDetails.details && (
        <div className="mt-3 pt-3 border-t border-error">
          <p className="text-xs font-semibold text-error-dark mb-2">Technical Details:</p>
          <pre className="text-xs text-error-dark bg-error-light p-3 rounded border border-error overflow-x-auto">
            {errorDetails.details}
          </pre>
        </div>
      )}
    </div>
  );
}