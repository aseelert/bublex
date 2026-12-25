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

:func:`error_text` turns an error answer into a sentence for the user, and :func:`wait_to_retry` decides whether a
request is worth sending again.
"""
from __future__ import annotations

import asyncio
import queue
import re
import threading
from typing import Any, Iterator, Optional

import httpx

from app.services.ai_activity import AiStopped

POLL_SECONDS = 0.05
_END = object()
_transport: Optional[httpx.AsyncBaseTransport] = None  # tests put an httpx.MockTransport here

RETRY_DELAYS = (1.0, 2.0)  # seconds before the second and the third try
# The gateway or server did not take the request. Not 504 and 524: the model may have worked on it for minutes.
RETRY_STATUS = frozenset({502, 503, 520, 521, 522, 523, 525, 529})
_STATUS_TEXT = {
    401: "the API key was refused",
    403: "access was refused",
    404: "this address or model was not found",
    413: "the request is too large",
    429: "too many requests, or the quota is used up",
    504: "the server took too long to answer",
    524: "the server took too long to answer",
    525: "the gateway has no secure connection to the server behind it",
    526: "the gateway does not trust the certificate of the server behind it",
    529: "the service is overloaded",
}


def _error_message(response: httpx.Response) -> str:
    """The provider's own words in an error answer; empty for a web page or an empty body."""
    try:
        data = response.json()
    except ValueError:
        text = response.text.strip()
        is_page = text.startswith("<") or "html" in response.headers.get("content-type", "").lower()
        return "" if is_page else text
    if isinstance(data, dict):
        error = data.get("error")
        found = (error.get("message") if isinstance(error, dict) else error) or data.get("message") or data.get("detail")
        if isinstance(found, str):
            return "" if found.lstrip().startswith("<") else found
    return response.text


def error_text(response: httpx.Response) -> str:
    """What an answer with status 400 or more means, for example "525 (ai.example.com): the gateway has no secure
    connection ...". A web page sent by a gateway is never shown, only what its status means."""
    status, host = response.status_code, response.request.url.host
    message = re.sub(r"\s+", " ", _error_message(response)).strip()[:300]
    if message:
        return f"{status} ({host}): {message}"
    if status >= 500:
        meaning = _STATUS_TEXT.get(status, "the service is not available right now")
        return f"{status} ({host}): {meaning}. This is usually temporary: try again in a few minutes, or choose another model."
    return f"{status} ({host}): {_STATUS_TEXT.get(status, 'the request was refused')}."


def wait_to_retry(status: int, tries: int, stop: Optional[threading.Event] = None) -> bool:
    """After try number ``tries`` failed with ``status``: wait and return True when the request should be sent again.
    A set ``stop`` flag ends the wait at once; the next request then raises AiStopped."""
    if status not in RETRY_STATUS or tries > len(RETRY_DELAYS):
        return False
    (stop or threading.Event()).wait(RETRY_DELAYS[tries - 1])
    return True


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
