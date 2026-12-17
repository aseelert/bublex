/**
 * Server-sent events over fetch, for the streaming AI endpoints (`/ai/chat/stream`, `/ai/summarize-note/stream`).
 *
 * fetch streaming is used instead of EventSource because the endpoints are POST. It also works in the Mac app
 * (WKWebView). Aborting the signal closes the connection, and the backend then stops the model. A stop from the
 * AI indicator arrives as an `error` event with status 499 and code `ai_stopped` (see utils/ai/aiStop.ts).
 */
import { fetchApi } from '../../utils/auth/loginRequired';

import { aiRequestHeaders } from './ai-stop.api';

export interface SseEvent {
  event: string;
  data: unknown;
}

/** Splits an SSE text buffer into complete events; returns the events and the unfinished rest. */
export function parseSseBuffer(buffer: string): { events: SseEvent[]; rest: string } {
  const events: SseEvent[] = [];
  const normalized = buffer.replace(/\r\n/g, '\n');
  const blocks = normalized.split('\n\n');
  const rest = blocks.pop() ?? '';
  for (const block of blocks) {
    let event = 'message';
    const dataLines: string[] = [];
    for (const line of block.split('\n')) {
      if (line.startsWith('event:')) event = line.slice(6).trim();
      else if (line.startsWith('data:')) dataLines.push(line.slice(5).replace(/^ /, ''));
    }
    if (dataLines.length === 0) continue;
    try {
      events.push({ event, data: JSON.parse(dataLines.join('\n')) });
    } catch {
      // a broken event is skipped, the stream goes on
    }
  }
  return { events, rest };
}

export class StreamError extends Error {
  status: number;
  /** Same shape as an axios error, so describeAiError() reads streamed failures (503 ai_unavailable, 502) too. */
  response: { status: number; data: { error?: string; detail: string } };
  constructor(message: string, status: number, code?: string) {
    super(message);
    this.name = 'StreamError';
    this.status = status;
    this.response = { status, data: { error: code, detail: message } };
  }
}

export interface StreamHandlers {
  signal?: AbortSignal;
  /** Called for every text piece. */
  onToken?: (piece: string, textSoFar: string) => void;
  /** Called once, with the milliseconds from the request to the first piece. */
  onFirstToken?: (ms: number) => void;
}

export interface StreamResult<T> {
  done: T;
  firstTokenMs: number | null;
}

/** POSTs `body` to `/api{path}` and reads the event stream. Resolves with the `done` payload; rejects with
 *  StreamError for an `error` event or a failed request, and with an AbortError when cancelled. */
export async function postEventStream<T>(path: string, body: unknown, handlers: StreamHandlers = {}): Promise<StreamResult<T>> {
  const started = performance.now();
  const response = await fetchApi(`/api${path}`, {
    method: 'POST',
    // the request is named, so aborting the signal also stops the model on the server (see ai-stop.api.ts)
    headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream', ...aiRequestHeaders(handlers.signal) },
    body: JSON.stringify(body),
    signal: handlers.signal,
  });
  if (!response.ok || !response.body) {
    let detail = `Request failed (${response.status})`;
    let code: string | undefined;
    try {
      const payload = await response.json();
      if (payload?.detail) detail = String(payload.detail);
      if (payload?.error) code = String(payload.error);
    } catch {
      // keep the generic message
    }
    throw new StreamError(detail, response.status, code);
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let text = '';
  let firstTokenMs: number | null = null;
  let done: T | undefined;
  const handle = (events: SseEvent[]) => {
    for (const { event, data } of events) {
      if (event === 'token') {
        const piece = String((data as { t?: string }).t ?? '');
        if (!piece) continue;
        if (firstTokenMs === null) {
          firstTokenMs = Math.round(performance.now() - started);
          handlers.onFirstToken?.(firstTokenMs);
        }
        text += piece;
        handlers.onToken?.(piece, text);
      } else if (event === 'done') {
        done = data as T;
      } else if (event === 'error') {
        const d = data as { detail?: string; status?: number; error?: string };
        throw new StreamError(d.detail || 'The AI request failed', d.status ?? 500, d.error);
      }
    }
  };
  try {
    for (;;) {
      const { value, done: finished } = await reader.read();
      if (finished) break;
      buffer += decoder.decode(value, { stream: true });
      const parsed = parseSseBuffer(buffer);
      buffer = parsed.rest;
      handle(parsed.events);
    }
    buffer += decoder.decode();
    handle(parseSseBuffer(buffer + '\n\n').events);
  } finally {
    reader.cancel().catch(() => undefined);
  }
  if (done === undefined) throw new StreamError('The answer was cut off. Please try again.', 502);
  return { done, firstTokenMs };
}
