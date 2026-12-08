"""
Server-sent events for the streaming AI endpoints
=================================================

``sse_response(request, make_events)`` turns a blocking generator of ``(event, data)`` pairs into a
``text/event-stream`` response. The generator runs in a worker thread, one step at a time, so the event loop stays free.

Events: ``token`` (``{"t": "<text piece>"}``), ``done`` (the final payload, the same shape the non-streaming endpoint
returns) and ``error`` (``{"detail": "<message>", "status": <http status>}``).

Cancelling: when the browser closes the connection (stop button, navigation, a new request) the generator is closed,
which closes the stream to Ollama and stops the model.
"""
from __future__ import annotations

import json
from typing import Any, Callable, Iterator, Tuple

import anyio
from fastapi import Request
from fastapi.responses import StreamingResponse

Event = Tuple[str, Any]
_END = object()


def encode_event(event: str, data: Any) -> bytes:
    return f"event: {event}\ndata: {json.dumps(data, ensure_ascii=False)}\n\n".encode("utf-8")


def _next(gen: Iterator[Event]):
    try:
        return next(gen)
    except StopIteration:
        return _END


def sse_response(request: Request, make_events: Callable[[], Iterator[Event]]) -> StreamingResponse:
    async def body():
        gen = make_events()
        try:
            while True:
                if await request.is_disconnected():
                    break
                item = await anyio.to_thread.run_sync(_next, gen)
                if item is _END:
                    break
                yield encode_event(*item)
        finally:
            # stops the model: the generator's `with` blocks close the HTTP stream to Ollama
            with anyio.CancelScope(shield=True):
                await anyio.to_thread.run_sync(gen.close)

    return StreamingResponse(
        body(),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache, no-transform", "X-Accel-Buffering": "no"},
    )
