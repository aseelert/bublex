/**
 * LogViewer: one log card for Settings → Debug (backend log and frontend console), Bubble style.
 * ============================================================================================
 * Header with the live state and the actions of the caller (Start/Stop stream, Start/Stop capture) plus Clear;
 * a toolbar with a search over message, logger and place, level chips with counts; a bar with how many lines are
 * shown, Auto-scroll, Copy and Download (both take the lines shown, so filter first to share only what matters).
 * The lines scroll inside their own box: auto-scroll moves that box only, never the page, and pauses as soon as
 * you scroll up to read. Pure helpers (filter, counts, text) are in utils/debug/logView.ts.
 */
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { ArrowDownToLine, Check, Copy, Download, Search, Trash2, X } from 'lucide-react';
import type { LogMessage } from '../../services/api';
import AiBubbles from '../common/AiBubbles';
import { copyText } from '../../utils/clipboard';
import { displayMessage, filterLogs, levelCounts, levelTone, logFileName, logOrigin, logsToText } from '../../utils/debug/logView';

export interface LogViewerProps {
  /** Test id prefix and aria names: 'backend' or 'frontend'. */
  id: string;
  title: string;
  /** One line under the title: what this log is and how to start it. */
  subtitle: ReactNode;
  live: boolean;
  liveLabel: string;
  idleLabel: string;
  /** The levels of this log, in the order of the chips (all shown at the start). */
  levels: readonly string[];
  logs: LogMessage[];
  /** The first lines are still loading. */
  loading: boolean;
  /** The caller's buttons (stream, capture), shown before Clear. */
  actions?: ReactNode;
  onClear: () => void | Promise<void>;
  /** Start of the download file name, e.g. "bublex-backend-log". */
  filePrefix: string;
  /** Shown when the buffer is empty and nothing is live. */
  emptyText: string;
  /** Text after the level when a line has no logger (the frontend console: "Frontend"). */
  originFallback?: string;
}

const time = (ts: string) => {
  const d = new Date(ts);
  return Number.isNaN(d.getTime()) ? ts : d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });
};

export function LogViewer({ id, title, subtitle, live, liveLabel, idleLabel, levels, logs, loading, actions, onClear, filePrefix, emptyText, originFallback }: LogViewerProps) {
  const [chosen, setChosen] = useState<Set<string>>(() => new Set(levels));
  const [query, setQuery] = useState('');
  const [autoScroll, setAutoScroll] = useState(true);
  const [copied, setCopied] = useState(false);
  const boxRef = useRef<HTMLDivElement>(null);

  const shown = useMemo(() => filterLogs(logs, chosen, query), [logs, chosen, query]);
  const counts = useMemo(() => levelCounts(logs, levels), [logs, levels]);
  const allLevels = chosen.size === levels.length;

  // Follow new lines inside the box (never scrollIntoView: that moved the whole page).
  useEffect(() => {
    const box = boxRef.current;
    if (autoScroll && box) box.scrollTop = box.scrollHeight;
  }, [shown.length, autoScroll]);
  useEffect(() => {
    if (!copied) return;
    const t = window.setTimeout(() => setCopied(false), 1600);
    return () => window.clearTimeout(t);
  }, [copied]);

  const onScroll = () => {
    const box = boxRef.current;
    if (!box || !autoScroll) return;
    if (box.scrollHeight - box.scrollTop - box.clientHeight > 48) setAutoScroll(false); // the user scrolled up to read
  };
  const toggleLevel = (level: string) => setChosen((prev) => {
    const next = new Set(prev);
    if (next.has(level)) next.delete(level);
    else next.add(level);
    return next;
  });
  const copy = async () => { if (await copyText(logsToText(shown))) setCopied(true); };
  const download = () => {
    const url = URL.createObjectURL(new Blob([`${logsToText(shown)}\n`], { type: 'text/plain' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = logFileName(filePrefix);
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  let body: ReactNode;
  if (loading && logs.length === 0) body = <AiBubbles variant="field" label="Loading the latest lines…" />;
  else if (chosen.size === 0) body = <p className="bz-logempty">No level chosen. Pick at least one level above.</p>;
  else if (logs.length === 0) body = live ? <AiBubbles variant="field" label="Waiting for new lines…" /> : <p className="bz-logempty">{emptyText}</p>;
  else if (shown.length === 0) body = <p className="bz-logempty">No line matches the search or the levels chosen.</p>;
  else body = shown.map((log, i) => {
    const tone = levelTone(log.level);
    const origin = logOrigin(log) || originFallback;
    return (
      <div key={`${log.timestamp}-${i}`} className={`bz-logline is-${tone}`} data-testid={`${id}-logline`}>
        <time dateTime={log.timestamp}>{time(log.timestamp)}</time>
        <span className="bz-loglv">{log.level.toUpperCase()}</span>
        <span className="bz-logmsg">{displayMessage(log)}</span>
        <small className="bz-logorigin" title={origin || undefined}>{origin}</small>
      </div>
    );
  });

  return (
    <section className="bz-card bz-logcard bg-surface rounded-xl border border-apple-gray-200 p-4" data-testid={`${id}-log`} aria-label={title}>
      <div className="bz-card-h flex flex-wrap items-center gap-2">
        <h3 className="text-base font-semibold text-apple-gray-900">{title}</h3>
        <span className={`bz-status ${live ? '' : 'bz-status-off'}`} data-testid={`${id}-live`}>
          <span className={`bz-livedot ${live ? 'is-live' : ''}`} aria-hidden="true" />{live ? liveLabel : idleLabel}
        </span>
        <div className="bz-push bz-logactions flex flex-wrap items-center gap-2">
          {actions}
          <button type="button" className="bz-pill" onClick={() => void onClear()} title="Empty the buffer on the server and here">
            <Trash2 className="w-3.5 h-3.5" /> Clear
          </button>
        </div>
      </div>
      <p className="bz-sub text-sm text-apple-gray-600">{subtitle}</p>

      <div className="bz-toolbar flex flex-wrap items-center gap-2">
        <div className="bz-search">
          <Search className="w-4 h-4" />
          <input type="text" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search message, logger or place…" aria-label={`Search the ${id} log`} />
          {query && <button type="button" onClick={() => setQuery('')} title="Clear the search" aria-label="Clear the search"><X className="w-3.5 h-3.5" /></button>}
        </div>
        <div className="bz-loglevels flex flex-wrap items-center gap-1.5" role="group" aria-label="Levels">
          {levels.map((level) => {
            const on = chosen.has(level);
            return (
              <button key={level} type="button" aria-pressed={on} onClick={() => toggleLevel(level)}
                className={`bz-lvchip is-${levelTone(level)} ${on ? 'on' : ''}`} title={on ? `Hide ${level.toUpperCase()}` : `Show ${level.toUpperCase()}`}>
                {level.toUpperCase()} <b>{counts[level] ?? 0}</b>
              </button>
            );
          })}
          {!allLevels && <button type="button" className="bz-lvall" onClick={() => setChosen(new Set(levels))}>All levels</button>}
        </div>
      </div>

      <div className="bz-logbar flex flex-wrap items-center gap-2">
        <span className="bz-logcount" aria-live="polite">{shown.length === logs.length ? `${logs.length} lines` : `${shown.length} of ${logs.length} lines`}</span>
        <button type="button" className={`bz-pill bz-logpill ${autoScroll ? 'bz-pill-on' : ''}`} aria-pressed={autoScroll} onClick={() => setAutoScroll(!autoScroll)}
          title="Follow new lines; pauses when you scroll up">
          <ArrowDownToLine className="w-3.5 h-3.5" /> Auto-scroll
        </button>
        <button type="button" className="bz-pill bz-logpill" onClick={() => void copy()} disabled={shown.length === 0} title="Copy the lines shown">
          {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />} {copied ? 'Copied' : 'Copy'}
        </button>
        <button type="button" className="bz-pill bz-logpill" onClick={download} disabled={shown.length === 0} title="Download the lines shown as a text file">
          <Download className="w-3.5 h-3.5" /> Download
        </button>
      </div>

      <div ref={boxRef} onScroll={onScroll} className="bz-logbox overflow-y-auto font-mono text-xs" data-testid={`${id}-logbox`} role="log" aria-label={`${title} lines`}>
        {body}
      </div>
    </section>
  );
}
