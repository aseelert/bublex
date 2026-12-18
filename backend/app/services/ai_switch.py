"""
One switch for all AI (issue #94)
=================================

The feature flag ``ai`` (Settings → Admin → Features → AI, on by default) switches every AI function off at once:
summaries, rewrite, titles, the Bubbler, playbooks, goal checks, the manager report chat, the search index, and the
outside providers (Claude, OpenAI-compatible, Bob Shell) as well as local Ollama.

While it is off
---------------
* No request goes to Ollama or to an outside provider. The checks sit where the requests leave the app:
  ``OllamaService`` (generate, embeddings, model list), ``ai_http`` (every model call that can be stopped),
  ``agent_service`` (the Bubbler and provider model lists), the model pages of Settings, AI, Bob Shell and the
  reachability probe of the header pill (``ai_status``). Each raises ``AiDisabledError``.
* The REST API answers ``503`` with ``{"error": "ai_off", "detail": MESSAGE}`` (``main.py``); streamed answers send
  the same as an ``error`` event. MCP tools that only make sense with AI are not listed and answer "switched off";
  any other tool that reaches the AI gets an error result with ``structuredContent.error == "ai_off"``.
* Search works by words only (``api/search.py``; the response header ``X-Search-Mode: words`` and
  ``X-Search-Reason: ai_off``); related notes and the chat context fall back the same way.
* The index queue is paused: a saved note is marked ``pending`` and waits. Notes, activities, word search,
  export and backup work as before.

Switching it on again (``switched(True)``, called by ``features.set_enabled``) re-queues every ``pending`` and
``failed`` note, so what was written meanwhile is indexed.

The state is read from the feature flag table and cached for ``CACHE_SECONDS``; changing the flag clears the cache.
"""
from __future__ import annotations

import logging
import threading
import time
from typing import Optional

from app.services.ai_status import AiDisabledError

logger = logging.getLogger(__name__)

FLAG = "ai"
CACHE_SECONDS = 2.0

_lock = threading.Lock()
_cached: Optional[bool] = None
_cached_at = 0.0


def ai_enabled() -> bool:
    """Is AI switched on? (the ``ai`` feature flag; unknown = on, as the default)."""
    global _cached, _cached_at
    now = time.monotonic()
    with _lock:
        if _cached is not None and now - _cached_at < CACHE_SECONDS:
            return _cached
    try:
        from app.database import SessionLocal
        from app.features import is_enabled

        with SessionLocal() as db:
            value = bool(is_enabled(db, FLAG))
    except Exception:  # noqa: BLE001 - flag table unreadable: behave like the default
        logger.debug("Could not read the AI switch; treating AI as on", exc_info=True)
        value = True
    with _lock:
        _cached, _cached_at = value, time.monotonic()
    return value


def require_ai() -> None:
    """Raise ``AiDisabledError`` while AI is switched off (call it before any request to a model)."""
    if not ai_enabled():
        raise AiDisabledError()


def reset_cache() -> None:
    global _cached, _cached_at
    with _lock:
        _cached, _cached_at = None, 0.0


def switched(enabled: bool) -> None:
    """The flag was changed: forget the cached state; when switched on, index what was written meanwhile."""
    reset_cache()
    try:
        from app.services import ai_status

        ai_status.reset_cache()
    except Exception:  # noqa: BLE001
        pass
    if enabled:
        try:
            from app.services.embedding_queue import embedding_queue

            embedding_queue.startup_sweep()  # background: re-queues pending and failed notes
        except Exception:  # noqa: BLE001 - the next start sweeps again
            logger.exception("Could not re-queue the notes waiting for the index")
