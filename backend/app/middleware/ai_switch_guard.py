"""
AI switched off: one clear answer for every AI route (issue #94)
===============================================================

While the feature flag ``ai`` is off (``services/ai_switch.py``) the routes below answer at once with
``503 {"error": "ai_off", "detail": "AI is switched off ..."}``, before the route runs. Many of them would otherwise
turn the refused model call into their own 500 or 502 text, or (in the worst case) wait for a timeout.

Only routes whose whole purpose is a model call are listed. Routes that also do something without a model keep
working and leave the model part out: word search, related notes, promises (checkboxes and next steps only), the
week in review (facts without the paragraph), the duplicate check (words only), LinkedIn contact info (saved without
the TL;DR), the rebuild of the search index from the old collection (``mode=copy``; ``reembed`` is refused in the
route). The checks in ``OllamaService``, ``ai_http`` and ``agent_service`` stay the last line: nothing reaches a
model while the switch is off, also from routes not listed here.

The guard runs inside the request guard (host, origin, token), so a caller that may not use the API learns nothing.
"""
from __future__ import annotations

import json
import re
from typing import Iterable, Pattern, Tuple

from starlette.types import ASGIApp, Receive, Scope, Send

API = "/api"

# (methods, path pattern below /api)
AI_ROUTES: Tuple[Tuple[Tuple[str, ...], Pattern[str]], ...] = tuple(
    (methods, re.compile(f"^{API}{pattern}$"))
    for methods, pattern in (
        (("POST",), r"/ai/(chat|chat/stream|summarize|summarize-note|summarize-note/stream|rewrite-note|generate-title"
                    r"|suggest-activity|generate-note|search|ollama/pull|ollama/pull-embedding)"),
        (("POST",), r"/agent/(chat|chat/stream|providers/test|providers/models|bob/check)"),
        (("POST",), r"/accounts/\d+/brief"),
        (("POST",), r"/notes/\d+/embedding"),
        (("POST",), r"/action-items/\d+/summarize"),
        (("POST",), r"/ai-settings/(critique-prompt|test-connection|pull-model)"),
        (("DELETE",), r"/ai-settings/delete-model"),
        (("POST",), r"/voice/summarize"),
        (("POST",), r"/manager-report/chat"),
        (("POST",), r"/index/reindex"),
        (("POST",), r"/personal-sources/accounts/\d+/(ask|playbook)"),
        (("POST",), r"/linkedin/generate"),
        (("POST",), r"/(goals|goal-achievements)/\d+/draft"),
        (("POST",), r"/(notes|action-items)/\d+/goals/check"),
        (("POST",), r"/goal-scan"),
        (("POST",), r"/goal-reviews"),
        (("POST",), r"/goal-reviews/\d+/(rejudge|questions/\d+/answer)"),
    )
)


def is_ai_route(method: str, path: str, routes: Iterable = AI_ROUTES) -> bool:
    method = (method or "").upper()
    return any(method in methods and pattern.match(path or "") for methods, pattern in routes)


def off_body() -> dict:
    from app.services import ai_status

    return {"error": ai_status.OFF_CODE, "detail": ai_status.OFF_MESSAGE, "message": ai_status.OFF_MESSAGE}


class AiSwitchGuardMiddleware:
    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] == "http" and is_ai_route(scope.get("method", ""), scope.get("path", "")):
            from app.services.ai_switch import ai_enabled

            if not ai_enabled():
                body = json.dumps(off_body()).encode("utf-8")
                await send({"type": "http.response.start", "status": 503,
                            "headers": [(b"content-type", b"application/json"), (b"content-length", str(len(body)).encode())]})
                await send({"type": "http.response.body", "body": body})
                return
        await self.app(scope, receive, send)
