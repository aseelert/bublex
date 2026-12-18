"""
HTTP calls to a model that the user can stop
============================================

A blocking ``httpx`` call cannot be interrupted from another thread: the worker sits in ``recv`` until the model
answers, and Ollama keeps generating for a client that only stopped listening. So every model call that the user may
stop goes through here.

* :func:`post` sends one request and waits for the whole answer.
* :func:`post_lines` sends one request and yields the lines of a streamed answer (NDJSON) as they arrive.

Both take ``stop``, a ``threading.Event`` (the cancel flag of an ``ai_activity.Activity``). The request runs on an
asyncio loop in a helper thread; when the flag is set the request task is cancelled, which **closes the connection**
(Ollama, Claude and OpenAI-compatible servers stop generating for a closed connection), and the caller gets
``ai_activity.AiStopped``. Closing the generator of :func:`post_lines` closes the connection too.

Without ``stop`` both behave like a plain ``httpx`` call. Errors are the usual ``httpx`` exceptions; a streamed answer
with a status of 400 or more raises ``httpx.HTTPStatusError`` with the body already read.
"""
from __future__ import annotations

import asyncio
import queue
import threading
from typing import Any, Iterator, Optional

import httpx

from app.services.ai_activity import AiStopped

POLL_SECONDS = 0.05
_END = object()
_transport: Optional[httpx.AsyncBaseTransport] = None  # tests put an httpx.MockTransport here


async def _until_done_or_stopped(task: "asyncio.Task", stopped) -> bool:
    """Wait for ``task``; False (and the task cancelled, its connection closed) when ``stopped()`` turns true first."""
    try:
        while not stopped():
            done, _ = await asyncio.wait({task}, timeout=POLL_SECONDS)
            if done:
                return True
        return False
    finally:
        if not task.done():
            task.cancel()
            await asyncio.gather(task, return_exceptions=True)


def post(url: str, *, stop: Optional[threading.Event] = None, timeout: Any = 300.0, **kwargs: Any) -> httpx.Response:
    """POST and return the response (body read). With ``stop``: raises AiStopped as soon as the flag is set."""
    from app.services.ai_switch import require_ai

    require_ai()  # AI switched off: no request leaves the app
    if stop is None:
        stop = threading.Event()  # never set: the same code path with or without a flag
    if stop.is_set():
        raise AiStopped()

    async def main() -> httpx.Response:
        async with httpx.AsyncClient(timeout=timeout, transport=_transport) as client:
            task = asyncio.create_task(client.post(url, **kwargs))
            if await _until_done_or_stopped(task, stop.is_set):
                return task.result()
            raise AiStopped()

    box: dict = {}

    def run() -> None:
        try:
            box["response"] = asyncio.run(main())
        except BaseException as exc:  # noqa: BLE001 - handed to the caller's thread
            box["error"] = exc

    # its own thread: the caller may be inside a running event loop, where asyncio.run() is not allowed
    thread = threading.Thread(target=run, name="ai-http", daemon=True)
    thread.start()
    thread.join()
    if "error" in box:
        raise box["error"]
    return box["response"]


def post_lines(url: str, *, stop: Optional[threading.Event] = None, timeout: Any = 300.0, **kwargs: Any) -> Iterator[str]:
    """POST and yield the lines of the streamed answer. A set ``stop`` flag or closing this generator closes the
    connection; a set flag raises AiStopped (also when it is set while the last line arrives)."""
    from app.services.ai_switch import require_ai

    require_ai()  # AI switched off: no request leaves the app
    if stop is not None and stop.is_set():
        raise AiStopped()
    out: "queue.Queue" = queue.Queue()
    abandoned = threading.Event()  # the consumer closed the generator

    async def read() -> None:
        async with httpx.AsyncClient(timeout=timeout, transport=_transport) as client:
            async with client.stream("POST", url, **kwargs) as response:
                if response.status_code >= 400:
                    await response.aread()
                    response.raise_for_status()
                async for line in response.aiter_lines():
                    out.put(line)

    async def main() -> None:
        task = asyncio.create_task(read())
        if await _until_done_or_stopped(task, lambda: abandoned.is_set() or (stop is not None and stop.is_set())):
            task.result()

    def run() -> None:
        try:
            asyncio.run(main())
        except BaseException as exc:  # noqa: BLE001 - handed to the consumer
            out.put(exc)
        finally:
            out.put(_END)

    thread = threading.Thread(target=run, name="ai-http-stream", daemon=True)
    thread.start()
    try:
        while True:
            try:
                item = out.get(timeout=POLL_SECONDS)
            except queue.Empty:
                if stop is not None and stop.is_set():
                    raise AiStopped() from None
                continue
            if item is _END:
                if stop is not None and stop.is_set():
                    raise AiStopped()
                return
            if isinstance(item, BaseException):
                if stop is not None and stop.is_set():
                    raise AiStopped() from None
                raise item
            yield item
    finally:
        abandoned.set()
        thread.join(timeout=10)
