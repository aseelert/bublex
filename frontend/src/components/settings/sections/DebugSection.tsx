import { useEffect, useState, useRef } from 'react';
import { getDebugLogs, clearDebugLogs, type LogMessage } from '../../../services/api';
import { FrontendDebugView } from '../../dev-tools/FrontendDebugView';
import { SectionHeader } from './SectionHeader';

export type DebugSubsection = 'debug-monitoring' | 'debug-docs' | 'debug-frontend';

interface DebugSectionProps {
  activeSubsection: DebugSubsection;
}

export function DebugSection({ activeSubsection }: DebugSectionProps) {
  const [logs, setLogs] = useState<LogMessage[]>([]);
  const [isStreaming, setIsStreaming] = useState(false);
  const [eventSource, setEventSource] = useState<EventSource | null>(null);
  const [autoScroll, setAutoScroll] = useState(true);
  const [logLevelFilter, setLogLevelFilter] = useState<Set<string>>(
    new Set(['DEBUG', 'INFO', 'WARNING', 'ERROR', 'CRITICAL'])
  );
  const [allLogs, setAllLogs] = useState<LogMessage[]>([]);
  const logsEndRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const filtered = allLogs.filter((log) => logLevelFilter.has(log.level));
    setLogs(filtered);
  }, [logLevelFilter, allLogs]);

  useEffect(() => {
    if (autoScroll && logsEndRef.current) {
      logsEndRef.current.scrollIntoView({ behavior: 'smooth' });
    }
  }, [logs, autoScroll]);

  const loadRecentLogs = async () => {
    try {
      const data = await getDebugLogs(100);
      setAllLogs(data.logs);
    } catch (error) {
      console.error('Failed to load logs:', error);
    }
  };

  useEffect(() => {
    loadRecentLogs();
  }, []);

  const toggleLogLevel = (level: string) => {
    setLogLevelFilter((prev) => {
      const newFilter = new Set(prev);
      if (newFilter.has(level)) newFilter.delete(level);
      else newFilter.add(level);
      return newFilter;
    });
  };

  const startStreaming = () => {
    if (eventSource) eventSource.close();
    const es = new EventSource('/api/debug/logs/stream');
    setIsStreaming(true);
    es.onmessage = (event) => {
      try {
        const log: LogMessage = JSON.parse(event.data);
        setAllLogs((prev) => [...prev, log].slice(-1000));
      } catch (error) {
        console.error('Failed to parse log:', error);
      }
    };
    es.onerror = () => {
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
      await clearDebugLogs();
      setAllLogs([]);
      setLogs([]);
    } catch (error) {
      console.error('Failed to clear logs:', error);
    }
  };

  const getLevelColor = (level: string): string => {
    const colors: Record<string, string> = {
      DEBUG: 'text-apple-gray-500',
      INFO: 'text-info',
      WARNING: 'text-warning',
      ERROR: 'text-warning',
      CRITICAL: 'text-error',
    };
    return colors[level] || 'text-apple-gray-700';
  };

  const getLevelBg = (level: string): string => {
    const colors: Record<string, string> = {
      DEBUG: 'bg-apple-gray-100',
      INFO: 'bg-info-light',
      WARNING: 'bg-warning-light',
      ERROR: 'bg-warning-light',
      CRITICAL: 'bg-error-light',
    };
    return colors[level] || 'bg-apple-gray-50';
  };

  useEffect(() => {
    return () => {
      if (eventSource) eventSource.close();
    };
  }, [eventSource]);

  const logLevels = ['DEBUG', 'INFO', 'WARNING', 'ERROR', 'CRITICAL'];

  return (
    <div className="bz-debug space-y-8">
      <SectionHeader title="Debug" description="Backend logs, the frontend console and the FastAPI docs, for troubleshooting." />

      {activeSubsection === 'debug-monitoring' && (
        <div className="space-y-4">
          <div className="bz-dtitle flex items-center gap-3">
            <div className="w-2 h-2 bg-primary rounded-full" />
            <h3 className="text-lg font-semibold text-apple-gray-900">Backend Monitoring</h3>
          </div>
          <div className="bz-dcard bg-surface rounded-xl shadow-sm border border-apple-gray-200 overflow-hidden">
            <div className="p-4 border-b border-apple-gray-200 bg-apple-gray-50">
              <div className="flex items-center justify-between mb-3">
                <div>
                  <h4 className="text-base font-medium text-apple-gray-900">Server Logs Streaming</h4>
                  <p className="text-sm text-apple-gray-600 mt-1">
                    {isStreaming ? (
                      <span className="flex items-center gap-2">
                        <div className="w-2 h-2 bg-success-light0 rounded-full animate-pulse" />
                        Streaming active - {logs.length} log messages captured
                      </span>
                    ) : (
                      'Click "Start Stream" to begin monitoring Python logger output in real-time'
                    )}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    onClick={isStreaming ? stopStreaming : startStreaming}
                    className={`px-4 py-2 text-sm font-medium rounded-lg flex items-center gap-2 ${
                      isStreaming ? 'bg-error text-white hover:bg-error-hover' : 'bg-success text-white hover:bg-success-hover'
                    }`}
                  >
                    {isStreaming ? (
                      <>
                        <div className="w-2 h-2 bg-white rounded-full animate-pulse" />
                        Stop Stream
                      </>
                    ) : (
                      <>
                        <div className="w-2 h-2 bg-white rounded-full" />
                        Start Stream
                      </>
                    )}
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
                      {level}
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
                    : 'No logs yet. Start streaming to see Python logger output.'}
                </div>
              ) : (
                <div className="p-4 space-y-1">
                  {logs.map((log, index) => (
                    <div
                      key={`${log.timestamp}-${index}`}
                      className={`p-2 rounded border-l-4 ${
                        log.level === 'ERROR' || log.level === 'CRITICAL'
                          ? 'bg-error-dark border-error'
                          : log.level === 'WARNING'
                            ? 'bg-warning-dark border-warning'
                            : 'bg-apple-gray-800 border-apple-gray-600'
                      } hover:bg-opacity-80`}
                    >
                      <div className="flex items-start gap-2 flex-wrap">
                        <span className={`px-2 py-0.5 rounded text-xs font-semibold ${getLevelBg(log.level)} ${getLevelColor(log.level)}`}>
                          {log.level}
                        </span>
                        <span className="text-apple-gray-400 text-xs">{new Date(log.timestamp).toLocaleTimeString()}</span>
                        {log.logger && <span className="text-apple-gray-500 text-xs">{log.logger}</span>}
                        {log.module && (
                          <span className="text-apple-gray-500 text-xs">
                            {log.module}.{log.funcName}:{log.lineno}
                          </span>
                        )}
                      </div>
                      <div className="mt-1 text-apple-gray-300 whitespace-pre-wrap break-words">{log.message}</div>
                    </div>
                  ))}
                  <div ref={logsEndRef} />
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {activeSubsection === 'debug-frontend' && <FrontendDebugView />}

      {activeSubsection === 'debug-docs' && (
        <div className="space-y-4">
          <div className="bz-dtitle flex items-center gap-3">
            <div className="w-2 h-2 bg-primary rounded-full" />
            <h3 className="text-lg font-semibold text-apple-gray-900">FastAPI Docs</h3>
          </div>
          <div className="bg-surface rounded-xl shadow-sm border border-apple-gray-200 p-5">
            <h4 className="text-base font-medium text-apple-gray-900 mb-4">FastAPI Interactive Documentation</h4>
            <p className="text-sm text-apple-gray-600 mb-4">
              Use this interactive documentation to test API endpoints directly. You can see request/response schemas,
              test endpoints with parameters, and view error responses.
            </p>
            <div
              className="border border-apple-gray-300 rounded-lg overflow-hidden"
              style={{ height: 'calc(100vh - 450px)', minHeight: '600px' }}
            >
              <iframe
                src="http://localhost:8000/docs"
                className="w-full h-full border-0"
                title="FastAPI Documentation"
                allow="fullscreen"
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
