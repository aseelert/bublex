/**
 * Settings → Debug → Frontend console: the browser's console messages without the developer tools.
 * Start capture hooks console.log/info/warn/error/debug of this window (consoleLogger) and sends them to the
 * backend buffer; Start stream shows what the buffer receives, from every open window. Same view as the backend
 * log (LogViewer).
 */
import { useEffect, useRef, useState } from 'react';
import { Circle, Play, Square } from 'lucide-react';
import { getFrontendLogs, clearFrontendLogs, type LogMessage } from '../../services/api';
import { consoleLogger } from '../../utils/logging/consoleLogger';
import { LogViewer } from './LogViewer';

const FRONTEND_LEVELS = ['log', 'info', 'warn', 'error', 'debug'] as const;

export function FrontendDebugView() {
  const [logs, setLogs] = useState<LogMessage[]>([]);
  const [loading, setLoading] = useState(true);
  const [isStreaming, setIsStreaming] = useState(false);
  const [isCapturing, setIsCapturing] = useState(false);
  const sourceRef = useRef<EventSource | null>(null);
  const capturingRef = useRef(false);

  useEffect(() => {
    let alive = true;
    getFrontendLogs(100)
      .then((data) => { if (alive) setLogs(data.logs); })
      .catch((error) => console.error('Failed to load frontend logs:', error))
      .finally(() => { if (alive) setLoading(false); });
    return () => {
      alive = false;
      sourceRef.current?.close();
      if (capturingRef.current) consoleLogger.disable();
    };
  }, []);

  const setCapture = (on: boolean) => {
    if (on) consoleLogger.enable();
    else consoleLogger.disable();
    capturingRef.current = on;
    setIsCapturing(on);
  };

  const stopStreaming = () => {
    sourceRef.current?.close();
    sourceRef.current = null;
    setIsStreaming(false);
  };

  const startStreaming = () => {
    sourceRef.current?.close();
    const es = new EventSource('/api/debug/frontend-logs/stream');
    sourceRef.current = es;
    setIsStreaming(true);
    es.onmessage = (event) => {
      try {
        const log: LogMessage = JSON.parse(event.data);
        setLogs((prev) => [...prev, log].slice(-1000));
      } catch (error) {
        console.error('Failed to parse frontend log:', error);
      }
    };
    es.onerror = (error) => {
      console.error('SSE error:', error);
      es.close();
      if (sourceRef.current === es) sourceRef.current = null;
      setIsStreaming(false);
    };
  };

  const handleClearLogs = async () => {
    try {
      await clearFrontendLogs();
      setLogs([]);
    } catch (error) {
      console.error('Failed to clear frontend logs:', error);
    }
  };

  const live = isCapturing || isStreaming;
  const liveLabel = isCapturing && isStreaming ? 'Capturing · streaming' : isCapturing ? 'Capturing' : 'Streaming';

  return (
    <LogViewer
      id="frontend"
      title="Frontend console"
      subtitle={isCapturing
        ? 'console.log, info, warn, error and debug of this window are captured. Start the stream to see them here as they arrive.'
        : 'Start capture to record console.log, console.error and the other console messages of this window; Start stream shows them here.'}
      live={live}
      liveLabel={liveLabel}
      idleLabel="Not capturing"
      levels={FRONTEND_LEVELS}
      logs={logs}
      loading={loading}
      onClear={handleClearLogs}
      filePrefix="bublex-frontend-console"
      emptyText="No console messages yet. Start capture and stream to see the browser console output."
      originFallback="Frontend"
      actions={(
        <>
          <button type="button" className={`bz-pill ${isCapturing ? 'bz-pill-danger' : 'bz-pill-pri'}`} onClick={() => setCapture(!isCapturing)}>
            {isCapturing ? <Square className="w-3.5 h-3.5" /> : <Circle className="w-3.5 h-3.5" />} {isCapturing ? 'Stop capture' : 'Start capture'}
          </button>
          <button type="button" className={`bz-pill ${isStreaming ? 'bz-pill-danger' : ''}`} onClick={isStreaming ? stopStreaming : startStreaming}>
            {isStreaming ? <Square className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />} {isStreaming ? 'Stop stream' : 'Start stream'}
          </button>
        </>
      )}
    />
  );
}
