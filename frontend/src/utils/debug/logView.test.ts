// @vitest-environment node
import { describe, expect, it } from 'vitest';
import type { LogMessage } from '../../services/api';
import { displayMessage, filterLogs, levelCounts, levelTone, logFileName, logOrigin, logsToText } from './logView';

const L = (level: string, message: string, extra: Partial<LogMessage> = {}): LogMessage => ({ timestamp: '2026-12-18T09:15:02', level, logger: 'app.sync', message, ...extra });
const LOGS = [
  L('INFO', 'Sync started', { module: 'sync', funcName: 'run', lineno: 42 }),
  L('WARNING', 'Feed slow'),
  L('ERROR', 'Could not read ledger.json'),
  L('DEBUG', 'tick', { logger: 'uvicorn.access' }),
];

describe('log view', () => {
  it('maps backend and browser levels to one colour family', () => {
    expect(['DEBUG', 'log', 'INFO', 'warn', 'WARNING', 'ERROR', 'error', 'CRITICAL', 'odd'].map(levelTone))
      .toEqual(['debug', 'debug', 'info', 'warn', 'warn', 'error', 'error', 'critical', 'debug']);
  });

  it('names the place of a line', () => {
    expect(logOrigin(LOGS[0])).toBe('app.sync · sync.run:42');
    expect(logOrigin(L('log', 'x', { logger: '' }))).toBe('');
  });

  it('filters by level and by every word of the query', () => {
    const all = new Set(['DEBUG', 'INFO', 'WARNING', 'ERROR', 'CRITICAL']);
    expect(filterLogs(LOGS, all, '').length).toBe(4);
    expect(filterLogs(LOGS, new Set(['ERROR', 'WARNING']), '').map((l) => l.message)).toEqual(['Feed slow', 'Could not read ledger.json']);
    expect(filterLogs(LOGS, all, 'LEDGER read').map((l) => l.level)).toEqual(['ERROR']);
    expect(filterLogs(LOGS, all, 'uvicorn').map((l) => l.message)).toEqual(['tick']);
    expect(filterLogs(LOGS, all, 'sync.run').length).toBe(1);
    expect(filterLogs(LOGS, new Set(), '')).toEqual([]);
  });

  it('counts the lines per level', () => {
    expect(levelCounts(LOGS, ['DEBUG', 'INFO', 'WARNING', 'ERROR', 'CRITICAL'])).toEqual({ DEBUG: 1, INFO: 1, WARNING: 1, ERROR: 1, CRITICAL: 0 });
  });

  it('shows the text of a formatted backend line without its time, logger and level', () => {
    expect(displayMessage(L('DEBUG', '2026-12-18 19:31:31,382 - httpcore.http11 - DEBUG - response_closed.started'))).toBe('response_closed.started');
    expect(displayMessage(L('INFO', 'Plain message - with dashes'))).toBe('Plain message - with dashes');
  });

  it('writes plain text for Copy and Download', () => {
    expect(logsToText(LOGS.slice(0, 2))).toBe('2026-12-18T09:15:02 INFO app.sync · sync.run:42  Sync started\n2026-12-18T09:15:02 WARNING app.sync  Feed slow');
    expect(logFileName('bublex-backend-log', new Date(2026, 11, 18, 9, 5))).toBe('bublex-backend-log-2026-12-18-0905.log');
  });
});
