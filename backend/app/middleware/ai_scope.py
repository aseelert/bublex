"""
AI scope of a request: what is stopped together, and what a stop looks like to the caller
==========================================================================================

Pure ASGI middleware around the routes (the innermost user middleware). For every API request it

1. opens an ``ai_activity.Scope``: every model call made while answering this request shares one cancel flag. The
   browser names the request with the header ``X-AI-Request-Id`` (a random id), so a Stop button can tell the backend
   which request to stop (``POST /api/index/activity/stop`` with ``request_id``).
2. watches the connection: when the caller goes away before the answer is complete (Stop button that aborts the
   request, a closed tab, an MCP client that gave up) the scope is cancelled, so the model call ends too instead of
   running on for nobody. After the answer is complete nothing is cancelled (background tasks of the request go on).
3. answers a stopped request clearly: when a model call of this request was cut off (``Scope.interrupted``) the
   caller gets ``499`` with ``{"error": "ai_stopped", "detail": "Stopped by you. Nothing was saved."}``, whatever the
   route made of the interruption (a fallback text, a generic 500). Routes that stream (server-sent events) send
   their own ``error`` event; ``/mcp`` keeps its JSON-RPC answer.

Requests with a file upload (multipart) or a large body are passed through untouched: their body must not be
buffered here, and they do not wait for a model.
"""
from __future__ import annotations

import asyncio
import json
from typing import Optional

from starlette.datastructures import Headers
from starlette.types import ASGIApp, Message, Receive, Scope, Send

from app.services import ai_activity

REQUEST_ID_HEADER = "x-ai-request-id"
MAX_BUFFERED_BODY = 2 * 1024 * 1024
WATCHED_PREFIXES = ("/api/", "/mcp")
_NO_REPLACE_PREFIXES = ("/mcp",)


def stopped_body() -> dict:
    return {"error": ai_activity.STOPPED_CODE, "detail": ai_activity.STOPPED_MESSAGE, "message": ai_activity.STOPPED_MESSAGE}


def _watchable(headers: Headers) -> bool:
    if headers.get("content-type", "").lower().startswith("multipart/") or headers.get("transfer-encoding"):
        return False
    try:
        return int(headers.get("content-length") or 0) <= MAX_BUFFERED_BODY
    except ValueError:
        return False


class AiScopeMiddleware:
    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http" or not scope.get("path", "").startswith(WATCHED_PREFIXES):
            await self.app(scope, receive, send)
            return
        headers = Headers(scope=scope)
        request_id = (headers.get(REQUEST_ID_HEADER) or "").strip()[:80] or None
        ai_scope = ai_activity.Scope(request_id)
        token = ai_activity.set_scope(ai_scope)
        replace = not scope["path"].startswith(_NO_REPLACE_PREFIXES)
        state = {"started": False, "complete": False, "replaced": False}

        async def send_stopped() -> None:
            body = json.dumps(stopped_body()).encode("utf-8")
            state["started"] = state["complete"] = True
            await send({"type": "http.response.start", "status": ai_activity.STOPPED_STATUS,
                        "headers": [(b"content-type", b"application/json"), (b"content-length", str(len(body)).encode())]})
            await send({"type": "http.response.body", "body": body})

        async def guarded_send(message: Message) -> None:
            if state["replaced"]:
                return  # the route's own answer to a stopped request is dropped
            if message["type"] == "http.response.start":
                if replace and ai_scope.interrupted and message.get("status") != ai_activity.STOPPED_STATUS:
                    state["replaced"] = True
                    await send_stopped()
                    return
                state["started"] = True
            elif message["type"] == "http.response.body" and not message.get("more_body"):
                state["complete"] = True  # set before the send: a "disconnect" after this is not the user leaving
            await send(message)

        watcher: Optional[asyncio.Task] = None
        inner_receive = receive
        if _watchable(headers):
            messages: asyncio.Queue = asyncio.Queue()

            async def watch() -> None:
                while True:
                    message = await receive()
                    if message["type"] == "http.disconnect":
                        if not state["complete"]:
                            ai_scope.cancel()  # the caller went away before the answer: stop the model
                        messages.put_nowait(message)
                        return
                    messages.put_nowait(message)

            async def inner_receive() -> Message:  # noqa: F811 - the app reads what the watcher saw, in order
                message = await messages.get()
                if message["type"] == "http.disconnect":
                    messages.put_nowait(message)  # every later read sees the disconnect again
                return message

            watcher = asyncio.create_task(watch())
        try:
            await self.app(scope, inner_receive, guarded_send)
        except ai_activity.AiStopped:
            if state["started"]:
                raise
            await send_stopped()
        finally:
            ai_activity.reset_scope(token)
            if watcher is not None and not watcher.done():
                watcher.cancel()
                await asyncio.gather(watcher, return_exceptions=True)
