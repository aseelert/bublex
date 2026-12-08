import { afterEach, describe, expect, it, vi } from 'vitest';
import { parseSseBuffer, postEventStream, StreamError } from './stream';

const enc = new TextEncoder();

function streamOf(chunks: string[], signal?: AbortSignal): Response {
  let i = 0;
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (signal?.aborted) { controller.error(new DOMException('aborted', 'AbortError')); return; }
      if (i < chunks.length) controller.enqueue(enc.encode(chunks[i++]));
      else controller.close();
    },
  });
  return new Response(body, { status: 200 });
}

const ev = (name: string, data: unknown) => `event: ${name}\ndata: ${JSON.stringify(data)}\n\n`;

afterEach(() => vi.unstubAllGlobals());

describe('parseSseBuffer', () => {
  it('returns complete events and keeps the unfinished rest', () => {
    const { events, rest } = parseSseBuffer(ev('token', { t: 'Hi' }) + 'event: token\ndata: {"t":');
    expect(events).toEqual([{ event: 'token', data: { t: 'Hi' } }]);
    expect(rest).toBe('event: token\ndata: {"t":');
  });
  it('handles CRLF and skips broken JSON', () => {
    const { events } = parseSseBuffer('event: token\r\ndata: nope\r\n\r\nevent: done\r\ndata: {"a":1}\r\n\r\n');
    expect(events).toEqual([{ event: 'done', data: { a: 1 } }]);
  });
});

describe('postEventStream', () => {
  it('collects tokens across split chunks and resolves with the done payload', async () => {
    const whole = ev('token', { t: 'Hel' }) + ev('token', { t: 'lo' }) + ev('done', { response: 'Hello' });
    vi.stubGlobal('fetch', vi.fn(async () => streamOf([whole.slice(0, 20), whole.slice(20, 60), whole.slice(60)])));
    const seen: string[] = [];
    const first = vi.fn();
    const result = await postEventStream<{ response: string }>('/x', {}, { onToken: (_p, text) => seen.push(text), onFirstToken: first });
    expect(seen).toEqual(['Hel', 'Hello']);
    expect(first).toHaveBeenCalledTimes(1);
    expect(result.done.response).toBe('Hello');
    expect(result.firstTokenMs).not.toBeNull();
  });

  it('rejects with the status of an error event', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => streamOf([ev('error', { detail: 'Ollama is not running', status: 502 })])));
    await expect(postEventStream('/x', {})).rejects.toMatchObject({ name: 'StreamError', status: 502, message: 'Ollama is not running' });
  });

  it('rejects when the stream ends without a done event', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => streamOf([ev('token', { t: 'a' })])));
    await expect(postEventStream('/x', {})).rejects.toBeInstanceOf(StreamError);
  });

  it('reads the detail of a failed HTTP response', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ detail: 'Restore in progress' }), { status: 503 })));
    await expect(postEventStream('/x', {})).rejects.toMatchObject({ status: 503, message: 'Restore in progress' });
  });

  it('stops when the signal is aborted', async () => {
    const controller = new AbortController();
    vi.stubGlobal('fetch', vi.fn(async (_url: string, init: RequestInit) => streamOf([ev('token', { t: 'a' }), ev('token', { t: 'b' })], init.signal as AbortSignal)));
    const pending = postEventStream('/x', {}, { signal: controller.signal, onToken: () => controller.abort() });
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
  });
});
