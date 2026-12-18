"""
Search by meaning (the vector store) on or off, issue #114
==========================================================

Bublex keeps a vector store (Milvus Lite, ``milvus_lite.db``) and asks an embedding model (Ollama, or the provider of
#98) for vectors. Both are optional. The vector store is **off** when:

* the one AI switch (feature flag ``ai``, #94) is off: reason ``ai_off``;
* the owner switched it off (feature flag ``vector_store``, Settings, Admin, Features): reason ``vector_store_off``;
* Milvus Lite could not be opened at start (``probe()``, run by ``start()`` in the background): reason
  ``vector_store_unavailable``, with the error in ``detail`` and in the log. Bublex then runs as if it were off.

While it is off nothing opens Milvus and nothing asks for an embedding: ``milvus_service.get_client()`` and
``EmbeddingService.generate_embedding()`` call ``require()``, which raises ``VectorStoreOffError``.
``test_vector_store_off.py`` fails when any code path opens Milvus or calls the embedding service while it is off.
The features that use vectors check ``enabled()`` first and fall back or say why (search: words only; related notes:
tags, account and words; duplicate check: title and text; chat context, account brief, manager report and wiki: words).
Notes are not queued: a saved note is marked ``pending`` (bookkeeping only) and waits.

Switching it on again (either flag, ``switched()``) runs the startup sweep, which re-queues every waiting note; the
Search index card offers the existing *Reindex missing* job for anything else.

The state is cached for ``CACHE_SECONDS``; changing a flag clears the cache. No database change: the switch is a
feature flag.
"""
from __future__ import annotations

import logging
import threading
import time
from typing import Any, Dict, Optional

logger = logging.getLogger(__name__)

FLAG = "vector_store"
CACHE_SECONDS = 2.0

AI_OFF = "ai_off"
SWITCHED_OFF = "vector_store_off"
UNAVAILABLE = "vector_store_unavailable"

MESSAGES = {
    AI_OFF: "AI is switched off, so search by meaning is off too: search finds words only.",
    SWITCHED_OFF: "Search by meaning is switched off (Settings, Admin, Features): search finds words only.",
    UNAVAILABLE: "The vector store (Milvus Lite) could not be opened at start: search finds words only.",
}


class VectorStoreOffError(RuntimeError):
    """Search by meaning is off: nothing may open the vector store or ask for an embedding."""

    def __init__(self, reason: str = SWITCHED_OFF, message: Optional[str] = None):
        self.reason = reason
        super().__init__(message or MESSAGES.get(reason, MESSAGES[SWITCHED_OFF]))


_lock = threading.Lock()
_cached: Optional[Dict[str, Any]] = None
_cached_at = 0.0
_unavailable: Optional[str] = None  # the error of the probe at start (None: opened fine or not tried)


def _flag_on() -> bool:
    try:
        from app.database import SessionLocal
        from app.features import is_enabled

        with SessionLocal() as db:
            return bool(is_enabled(db, FLAG))
    except Exception:  # noqa: BLE001 - flag table unreadable: behave like the default (on)
        logger.debug("Could not read the vector store switch; treating it as on", exc_info=True)
        return True


def _compute() -> Dict[str, Any]:
    from app.services.ai_switch import ai_enabled

    if not ai_enabled():
        reason = AI_OFF
    elif not _flag_on():
        reason = SWITCHED_OFF
    elif _unavailable is not None:
        reason = UNAVAILABLE
    else:
        return {"enabled": True, "reason": None, "message": None, "detail": None}
    return {"enabled": False, "reason": reason, "message": MESSAGES[reason],
            "detail": _unavailable if reason == UNAVAILABLE else None}


def state() -> Dict[str, Any]:
    """``{enabled, reason, message, detail}``: ``reason`` is ``ai_off``, ``vector_store_off``,
    ``vector_store_unavailable`` or None; ``detail`` is the error of the probe at start."""
    global _cached, _cached_at
    with _lock:
        if _cached is not None and time.monotonic() - _cached_at < CACHE_SECONDS:
            return dict(_cached)
    value = _compute()
    with _lock:
        _cached, _cached_at = value, time.monotonic()
    return dict(value)


def enabled() -> bool:
    """Is search by meaning on (AI on, the switch on, Milvus Lite opened at start)?"""
    return bool(state()["enabled"])


def reason() -> Optional[str]:
    return state()["reason"]


def require() -> None:
    """Raise ``VectorStoreOffError`` while search by meaning is off. Called before Milvus is opened and before any
    embedding is requested."""
    current = state()
    if not current["enabled"]:
        raise VectorStoreOffError(current["reason"], current["message"])


def reset_cache() -> None:
    global _cached, _cached_at
    with _lock:
        _cached, _cached_at = None, 0.0


def mark_unavailable(error: Optional[str]) -> None:
    """Record that Milvus Lite cannot be opened (``None`` clears it)."""
    global _unavailable
    _unavailable = error
    reset_cache()


def probe() -> bool:
    """Open Milvus Lite once (only while the switches are on). On failure the store counts as off with reason
    ``vector_store_unavailable`` and the error is logged; Bublex keeps running with words only."""
    mark_unavailable(None)
    if not enabled():
        return False
    try:
        from app.services.milvus_service import get_client

        get_client().list_collections()
        return True
    except VectorStoreOffError:  # switched off meanwhile
        return False
    except Exception as exc:  # noqa: BLE001 - any failure to open the store: run without it
        error = f"{type(exc).__name__}: {str(exc)[:300]}"
        logger.warning("Search by meaning is off: the vector store (Milvus Lite) could not be opened (%s). "
                       "Bublex runs with word search only; fix the store and restart, or switch "
                       "'Search by meaning' off in Settings, Admin, Features.", error)
        try:
            from app.services.milvus_service import close_clients

            close_clients()
        except Exception:  # noqa: BLE001
            pass
        mark_unavailable(error)
        return False


def _sweep() -> None:
    from app.services import embedding_queue as eq

    eq.embedding_queue.sweep()


def start() -> None:
    """At start, off the request path: open the vector store once (``probe``), then run the embedding sweep (it only
    cleans up and re-queues while the store is on)."""
    def run() -> None:
        try:
            if enabled():
                probe()
            else:
                logger.info("Search by meaning is off (%s): the vector store is not opened", reason())
            _sweep()
        except Exception:  # noqa: BLE001
            logger.exception("Vector store start failed")

    threading.Thread(target=run, name="vector-store-start", daemon=True).start()


def switched(on: bool) -> None:
    """A switch that feeds this state changed (``ai`` or ``vector_store``). Forget the cached state; when it is on now,
    try the store again and index what was written meanwhile (the embedding sweep)."""
    reset_cache()
    if not on:
        # nothing may wait in the queue (or show as "indexing"); the notes stay pending in the database
        try:
            from app.services import embedding_queue as eq

            eq.embedding_queue.clear_waiting()
        except Exception:  # noqa: BLE001
            logger.debug("Could not clear the index queue", exc_info=True)
        return

    def run() -> None:
        try:
            if _unavailable is not None:
                probe()  # it failed at start: try once more now that someone switched it on
            if enabled():
                from app.services import embedding_queue as eq

                eq.embedding_queue.startup_sweep()
        except Exception:  # noqa: BLE001 - the next start sweeps again
            logger.exception("Could not re-queue the notes waiting for the index")

    run()
