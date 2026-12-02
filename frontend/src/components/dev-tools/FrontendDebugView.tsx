import { useState, useEffect, useRef } from 'react';
import { getFrontendLogs, clearFrontendLogs, type LogMessage } from '../../services/api';
import { consoleLogger } from '../../utils/logging/consoleLogger';

export function FrontendDebugView() {
  const [logs, setLogs] = useState<LogMessage[]>([]);
  const [isStreaming, setIsStreaming] = useState(false);
  const [isCapturing, setIsCapturing] = useState(false);
  const [eventSource, setEventSource] = useState<EventSource | null>(null);
  const [autoScroll, setAutoScroll] = useState(true);
  const [logLevelFilter, setLogLevelFilter] = useState<Set<string>>(new Set(['log', 'info', 'warn', 'error', 'debug']));
  const [allLogs, setAllLogs] = useState<LogMessage[]>([]);
  const logsEndRef = useRef<HTMLDivElement>(null);

  // Update filtered logs when filter or allLogs change
  useEffect(() => {
    const filtered = allLogs.filter(log => logLevelFilter.has(log.level));
    setLogs(filtered);
  }, [logLevelFilter, allLogs]);

  useEffect(() => {
    if (autoScroll && logsEndRef.current) {
      logsEndRef.current.scrollIntoView({ behavior: 'smooth' });
    }
  }, [logs, autoScroll]);

  const loadRecentLogs = async () => {
    try {
      const data = await getFrontendLogs(100);
      setAllLogs(data.logs);
    } catch (error) {
      console.error('Failed to load frontend logs:', error);
    }
  };

  useEffect(() => {
    loadRecentLogs();
  }, []);

  const toggleLogLevel = (level: string) => {
    setLogLevelFilter(prev => {
      const newFilter = new Set(prev);
      if (newFilter.has(level)) {
        newFilter.delete(level);
      } else {
        newFilter.add(level);
      }
      return newFilter;
    });
  };

  const startCapturing = () => {
    consoleLogger.enable();
    setIsCapturing(true);
  };

  const stopCapturing = () => {
    consoleLogger.disable();
    setIsCapturing(false);
  };

  const startStreaming = () => {
    if (eventSource) {
      eventSource.close();
    }

    const es = new EventSource('/api/debug/frontend-logs/stream');
    setIsStreaming(true);

    es.onmessage = (event) => {
      try {
        const log: LogMessage = JSON.parse(event.data);
        setAllLogs(prev => [...prev, log].slice(-1000));
      } catch (error) {
        console.error('Failed to parse frontend log:', error);
      }
    };

    es.onerror = (error) => {
      console.error('SSE error:', error);
      setIsStreaming(false);
      es.close();
    };

    setEventSource(es);
  };

  const stopStreaming = () => {
    if (eventSource) {
      eventSource.close();
      setEventSource(null);
    }
    setIsStreaming(false);
  };

  const handleClearLogs = async () => {
    try {
      await clearFrontendLogs();
      setAllLogs([]);
      setLogs([]);
    } catch (error) {
      console.error('Failed to clear frontend logs:', error);
    }
  };

  useEffect(() => {
    return () => {
      if (eventSource) {
        eventSource.close();
      }
      if (isCapturing) {
        consoleLogger.disable();
      }
    };
  }, [eventSource, isCapturing]);

  const getLevelColor = (level: string): string => {
    const colors: Record<string, string> = {
      log: 'text-apple-gray-600',
      debug: 'text-apple-gray-500',
      info: 'text-info',
      warn: 'text-warning',
      error: 'text-error',
    };
    return colors[level] || 'text-apple-gray-700';
  };

  const getLevelBg = (level: string): string => {
    const colors: Record<string, string> = {
      log: 'bg-apple-gray-100',
      debug: 'bg-apple-gray-100',
      info: 'bg-info-light',
      warn: 'bg-warning-light',
      error: 'bg-error-light',
    };
    return colors[level] || 'bg-apple-gray-50';
  };

  const logLevels = ['log', 'info', 'warn', 'error', 'debug'];

  return (
    <div className="bz-debug space-y-4">
      <div className="bz-dtitle flex items-center gap-3">
        <div className="w-2 h-2 bg-techsales rounded-full"></div>
        <h3 className="text-lg font-semibold text-apple-gray-900">Frontend Console</h3>
      </div>
      
      <div className="bz-dcard bg-surface rounded-xl shadow-sm border border-apple-gray-200 overflow-hidden">
        <div className="p-4 border-b border-apple-gray-200 bg-apple-gray-50">
          <div className="flex items-center justify-between mb-3">
            <div>
              <h4 className="text-base font-medium text-apple-gray-900">Browser Console Logs</h4>
              <p className="text-sm text-apple-gray-600 mt-1">
                {isCapturing ? (
                  <span className="flex items-center gap-2">
                    <div className="w-2 h-2 bg-success-light0 rounded-full animate-pulse" />
                    Capturing console output - {logs.length} messages
                  </span>
                ) : (
                  'Click "Start Capture" to begin capturing browser console.log, console.error, etc.'
                )}
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button
                onClick={isCapturing ? stopCapturing : startCapturing}
                className={`px-4 py-2 text-sm font-medium rounded-lg flex items-center gap-2 ${
                  isCapturing
                    ? 'bg-warning text-white hover:bg-warning-hover'
                    : 'bg-techsales text-white hover:bg-techsales-dark'
                }`}
              >
                {isCapturing ? (
                  <>
                    <div className="w-2 h-2 bg-white rounded-full animate-pulse" />
                    Stop Capture
                  </>
                ) : (
                  <>
                    <div className="w-2 h-2 bg-white rounded-full" />
                    Start Capture
                  </>
                )}
              </button>
              <button
                onClick={isStreaming ? stopStreaming : startStreaming}
                className={`px-4 py-2 text-sm font-medium rounded-lg flex items-center gap-2 ${
                  isStreaming
                    ? 'bg-error text-white hover:bg-error-hover'
                    : 'bg-success text-white hover:bg-success-hover'
                }`}
              >
                {isStreaming ? 'Stop Stream' : 'Start Stream'}
              </button>
              <button
                onClick={handleClearLogs}
                className="px-4 py-2 text-sm font-medium bg-apple-gray-100 text-apple-gray-700 rounded-lg hover:bg-apple-gray-200"
              >
                Clear Logs
              </button>
              <label className="flex items-center gap-2 text-sm text-apple-gray-600">
                <input
                  type="checkbox"
                  checked={autoScroll}
                  onChange={(e) => setAutoScroll(e.target.checked)}
                  className="rounded"
                />
                Auto-scroll
              </label>
            </div>
          </div>
          
          <div className="flex items-center gap-3 pt-3 border-t border-apple-gray-200">
            <span className="text-sm font-medium text-apple-gray-700">Filter by level:</span>
            <div className="flex items-center gap-2 flex-wrap">
              {logLevels.map((level) => (
                <button
                  key={level}
                  onClick={() => toggleLogLevel(level)}
                  className={`px-3 py-1 text-xs font-medium rounded-lg transition-colors ${
                    logLevelFilter.has(level)
                      ? `${getLevelBg(level)} ${getLevelColor(level)}`
                      : 'bg-apple-gray-200 text-apple-gray-600 hover:bg-apple-gray-300'
                  }`}
                >
                  {level.toUpperCase()}
                </button>
              ))}
            </div>
          </div>
        </div>
        <div className="bz-logs h-[calc(100vh-500px)] min-h-[500px] overflow-y-auto bg-apple-gray-900 font-mono text-xs">
          {logs.length === 0 ? (
            <div className="p-8 text-center text-apple-gray-400">
              {logLevelFilter.size === 0 
                ? 'No log levels selected. Enable at least one level to see logs.'
                : 'No logs yet. Start capturing to see browser console output.'}
            </div>
          ) : (
            <div className="p-4 space-y-1">
              {logs.map((log, index) => (
                <div
                  key={`${log.timestamp}-${index}`}
                  className={`p-2 rounded border-l-4 ${
                    log.level === 'error'
                      ? 'bg-error-dark border-error'
                      : log.level === 'warn'
                      ? 'bg-warning-dark border-warning'
                      : 'bg-apple-gray-800 border-apple-gray-600'
                  } hover:bg-opacity-80`}
                >
                  <div className="flex items-start gap-2 flex-wrap">
                    <span className={`px-2 py-0.5 rounded text-xs font-semibold ${getLevelBg(log.level)} ${getLevelColor(log.level)}`}>
                      {log.level.toUpperCase()}
                    </span>
                    <span className="text-apple-gray-400 text-xs">
                      {new Date(log.timestamp).toLocaleTimeString()}
                    </span>
                    <span className="text-techsales-light text-xs">
                      [Frontend]
                    </span>
                  </div>
                  <div className="mt-1 text-apple-gray-300 whitespace-pre-wrap break-words">
                    {log.message}
                  </div>
                </div>
              ))}
              <div ref={logsEndRef} />
            </div>
          )}
        </div>
      </div>
    </div>
  );
}