"""What the backend is asking Ollama right now (BL-022).

``OllamaService`` wraps each request in :func:`track`, so the UI can show "Ollama is busy" while a
summary, chat answer, rewrite, embedding or model pull is running. State is in memory and per
process: it only describes this backend's own calls, which are all the Ollama traffic Bublex makes.
Nothing is stored and reading it costs no database or network call.
"""
from __future__ import annotations

import itertools
import threading
import time
from contextlib import contextmanager
from typing import Any, Dict, Iterator, List, Optional

_lock = threading.Lock()
_ids = itertools.count(1)
_active: Dict[int, Dict[str, Any]] = {}
_last_finished_at: Optional[float] = None

# Request kind -> what the user would call it.
KIND_LABELS = {"generate": "writing", "embed": "indexing", "pull": "downloading a model"}


@contextmanager
def track(kind: str) -> Iterator[None]:
    """Mark one Ollama request as running for the duration of the ``with`` block."""
    global _last_finished_at
    token = next(_ids)
    with _lock:
        _active[token] = {"kind": kind, "started": time.monotonic()}
    try:
        yield
    finally:
        with _lock:
            _active.pop(token, None)
            _last_finished_at = time.time()


def snapshot() -> Dict[str, Any]:
    """``{"busy": bool, "active": [{"kind", "label", "seconds"}], "last_finished_at": epoch|None}``."""
    now = time.monotonic()
    with _lock:
        running: List[Dict[str, Any]] = [
            {"kind": entry["kind"], "label": KIND_LABELS.get(entry["kind"], entry["kind"]), "seconds": round(now - entry["started"], 1)}
            for entry in _active.values()
        ]
        finished = _last_finished_at
    running.sort(key=lambda item: -item["seconds"])
    return {"busy": bool(running), "active": running, "last_finished_at": finished}
