/**
 * Settings → Debug: the backend log, the frontend console and the FastAPI docs, in the Bubble design.
 * The three parts are sub-sections of the navigation (debug-monitoring, debug-frontend, debug-docs); the tab bar
 * on top switches between them as well. Both logs use LogViewer (search, level chips, Copy, Download, own scroll box).
 * The backend stream lives here, so it keeps running while another tab is open.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { ExternalLink, Play, Square } from 'lucide-react';
import { getDebugLogs, clearDebugLogs, type LogMessage } from '../../../services/api';
import { FrontendDebugView } from '../../dev-tools/FrontendDebugView';
import { LogViewer } from '../../dev-tools/LogViewer';
import { SettingsTabs, SettingsTabPanel } from '../SettingsTabs';
import { SectionHeader } from './SectionHeader';

export type DebugSubsection = 'debug-monitoring' | 'debug-docs' | 'debug-frontend';

interface DebugSectionProps {
  activeSubsection: DebugSubsection;
  /** Opens another part (the same as the sub-items of Debug in the navigation). */
  onSelectSubsection?: (id: DebugSubsection) => void;
}

const BACKEND_LEVELS = ['DEBUG', 'INFO', 'WARNING', 'ERROR', 'CRITICAL'] as const;
const DOCS_URL = 'http://localhost:8000/docs';

export function DebugSection({ activeSubsection, onSelectSubsection }: DebugSectionProps) {
  const [logs, setLogs] = useState<LogMessage[]>([]);
  const [loading, setLoading] = useState(true);
  const [isStreaming, setIsStreaming] = useState(false);
  const sourceRef = useRef<EventSource | null>(null);

  useEffect(() => {
    let alive = true;
    getDebugLogs(100)
      .then((data) => { if (alive) setLogs(data.logs); })
      .catch((error) => console.error('Failed to load logs:', error))
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, []);

  const stopStreaming = useCallback(() => {
    sourceRef.current?.close();
    sourceRef.current = null;
    setIsStreaming(false);
  }, []);

  const startStreaming = () => {
    sourceRef.current?.close();
    const es = new EventSource('/api/debug/logs/stream');
    sourceRef.current = es;
    setIsStreaming(true);
    es.onmessage = (event) => {
      try {
        const log: LogMessage = JSON.parse(event.data);
        setLogs((prev) => [...prev, log].slice(-1000));
      } catch (error) {
        console.error('Failed to parse log:', error);
      }
    };
    es.onerror = () => {
      es.close();
      if (sourceRef.current === es) sourceRef.current = null;
      setIsStreaming(false);
    };
  };

  useEffect(() => () => sourceRef.current?.close(), []);

  const handleClearLogs = async () => {
    try {
      await clearDebugLogs();
      setLogs([]);
    } catch (error) {
      console.error('Failed to clear logs:', error);
    }
  };

  const tabs = [
    { id: 'debug-monitoring', label: 'Backend monitoring', count: isStreaming ? 'live' : undefined, title: 'The backend log, live' },
    { id: 'debug-frontend', label: 'Frontend console', title: 'The browser console messages' },
    { id: 'debug-docs', label: 'FastAPI docs', title: 'The interactive API documentation' },
  ];

  return (
    <div className="bz-debug space-y-5">
      <SectionHeader title="Debug" description="Backend logs, the frontend console and the FastAPI docs, for troubleshooting." />
      {onSelectSubsection && (
        <SettingsTabs label="Debug" idPrefix="debug" tabs={tabs} active={activeSubsection} onChange={(id) => onSelectSubsection(id as DebugSubsection)} />
      )}

      <SettingsTabPanel idPrefix="debug" active={activeSubsection} className="space-y-5">
        {activeSubsection === 'debug-monitoring' && (
          <LogViewer
            id="backend"
            title="Backend log"
            subtitle={isStreaming
              ? 'New lines of the Python logger appear as they are written. Filter by level or search; Copy and Download take the lines shown.'
              : 'The latest lines of the Python logger. Start the stream to follow new ones live; tip: start it, repeat what misbehaves, then show only ERROR and WARNING.'}
            live={isStreaming}
            liveLabel="Streaming"
            idleLabel="Not streaming"
            levels={BACKEND_LEVELS}
            logs={logs}
            loading={loading}
            onClear={handleClearLogs}
            filePrefix="bublex-backend-log"
            emptyText="No log lines yet. Start the stream to see the Python logger output."
            actions={isStreaming ? (
              <button type="button" className="bz-pill bz-pill-danger" onClick={stopStreaming}><Square className="w-3.5 h-3.5" /> Stop stream</button>
            ) : (
              <button type="button" className="bz-pill bz-pill-pri" onClick={startStreaming}><Play className="w-3.5 h-3.5" /> Start stream</button>
            )}
          />
        )}

        {activeSubsection === 'debug-frontend' && <FrontendDebugView />}

        {activeSubsection === 'debug-docs' && (
          <section className="bz-card bz-docscard bg-surface rounded-xl border border-apple-gray-200 p-4" aria-label="FastAPI docs">
            <div className="bz-card-h flex flex-wrap items-center gap-2">
              <h3 className="text-base font-semibold text-apple-gray-900">FastAPI docs</h3>
              <a className="bz-pill bz-push" href={DOCS_URL} target="_blank" rel="noopener noreferrer"><ExternalLink className="w-3.5 h-3.5" /> Open in a new tab</a>
            </div>
            <p className="bz-sub text-sm text-apple-gray-600">
              Every endpoint with its request and response schema. Try a call with <b>Try it out</b>; the backend must be running.
            </p>
            <div className="bz-docsframe border border-apple-gray-300 rounded-lg overflow-hidden">
              <iframe src={DOCS_URL} className="w-full h-full border-0" title="FastAPI Documentation" allow="fullscreen" />
            </div>
          </section>
        )}
      </SettingsTabPanel>
    </div>
  );
}
