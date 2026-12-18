/**
 * Settings → Debug: the pure part of the log views (filter, counts, text for Copy and Download).
 * ===========================================================================================
 * Used by components/dev-tools/LogViewer.tsx for the backend log and the frontend console.
 */
import type { LogMessage } from '../../services/api';

export type LogTone = 'debug' | 'info' | 'warn' | 'error' | 'critical';

/** The colour family of a level, the same for backend (DEBUG … CRITICAL) and browser (log, info, warn, error, debug). */
export function levelTone(level: string): LogTone {
  switch (level.toUpperCase()) {
    case 'INFO': return 'info';
    case 'WARN':
    case 'WARNING': return 'warn';
    case 'ERROR': return 'error';
    case 'CRITICAL':
    case 'FATAL': return 'critical';
    default: return 'debug'; // DEBUG, LOG and anything unknown
  }
}

/** Where a backend line comes from: "logger · module.function:line" (empty parts left out). */
export function logOrigin(log: LogMessage): string {
  const place = log.module ? `${log.module}${log.funcName ? `.${log.funcName}` : ''}${log.lineno != null ? `:${log.lineno}` : ''}` : '';
  return [log.logger, place].filter(Boolean).join(' · ');
}

/** The backend formats each message as "2026-12-18 19:31:31,382 - logger - LEVEL - text"; time, logger and level
 *  have their own columns, so the view shows only the text (Copy and Download keep the full message). */
const FORMATTED_PREFIX = /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}(?:[,.]\d+)? - \S+ - [A-Z]+ - /;
export function displayMessage(log: LogMessage): string {
  return log.message.replace(FORMATTED_PREFIX, '');
}

/** The lines shown: of the chosen levels, containing every word of the query (message, logger, place; any case). */
export function filterLogs(logs: LogMessage[], levels: ReadonlySet<string>, query: string): LogMessage[] {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  return logs.filter((log) => {
    if (!levels.has(log.level)) return false;
    if (words.length === 0) return true;
    const hay = `${log.message} ${logOrigin(log)} ${log.level}`.toLowerCase();
    return words.every((w) => hay.includes(w));
  });
}

/** How many lines of each level are in the buffer (levels without lines count 0). */
export function levelCounts(logs: LogMessage[], levels: readonly string[]): Record<string, number> {
  const out: Record<string, number> = Object.fromEntries(levels.map((l) => [l, 0]));
  for (const log of logs) out[log.level] = (out[log.level] ?? 0) + 1;
  return out;
}

/** One line per message, as plain text for Copy and Download: "2026-12-18T09:15:02 ERROR logger · place  message". */
export function logsToText(logs: LogMessage[]): string {
  return logs
    .map((log) => {
      const origin = logOrigin(log);
      return `${log.timestamp} ${log.level.toUpperCase()}${origin ? ` ${origin}` : ''}  ${log.message}`;
    })
    .join('\n');
}

/** The file name of a download, e.g. "bublex-backend-log-2026-12-18-0915.log". */
export function logFileName(prefix: string, now: Date = new Date()): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${prefix}-${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())}-${p(now.getHours())}${p(now.getMinutes())}.log`;
}
