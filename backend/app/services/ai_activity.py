"""What the backend is asking an AI model right now (BL-022).

Every model request is wrapped in :func:`track`, so the UI can show "AI is busy" while a summary, chat answer,
rewrite, Bubbler turn, embedding or model pull is running. State is in memory and per process: it only describes
this backend's own calls, which are all the AI traffic Bublex makes. Nothing is stored and reading it costs no
database or network call.

Each running request names what it is for:

* ``kind``: ``generate`` (writing text), ``embed`` (search index) or ``pull`` (downloading a model).
* ``feature`` / ``feature_label``: the AI feature that asked, for example ``goal_match`` / "Goals", ``summary`` /
  "Note summary", ``bubbler`` / "Bubbler" or ``search_index`` / "Search index". The ids are the ones of
  ``text_generation.FEATURES`` plus a few that cannot be routed (``EXTRA_FEATURES``). ``None`` when unknown.
* ``provider`` / ``model``: where it runs, for example "Ollama" / "gemma4:latest" or "Claude" / "<model id>".
* ``started_at``: epoch seconds; ``seconds``: how long it has been running; ``title``: "Goals · Claude".

The feature is usually set by the caller with :func:`for_feature` (``text_generation.complete`` does this for every
feature), so the lower layers (``OllamaService``) pick it up without passing it through every call.
"""
from __future__ import annotations

import itertools
import threading
import time
from contextlib import contextmanager
from contextvars import ContextVar
from typing import Any, Dict, Iterator, List, Optional

_lock = threading.Lock()
_ids = itertools.count(1)
_active: Dict[int, Dict[str, Any]] = {}
_last_finished_at: Optional[float] = None
_last_embedding_model: Optional[str] = None
_feature: ContextVar[Optional[str]] = ContextVar("ai_activity_feature", default=None)

# Request kind -> what the user would call it.
KIND_LABELS = {"generate": "writing", "embed": "indexing", "pull": "downloading a model"}

# Features that are not in text_generation.FEATURES (they cannot be routed to another provider).
EXTRA_FEATURES = {
    "search_index": "Search index",
    "search": "Search",
    "bubbler": "Bubbler",
    "account_bubbler": "Account Bubbler",
    "model_download": "Model download",
}


def feature_label(feature: Optional[str]) -> Optional[str]:
    """What the user calls ``feature`` ("Goals", "Search index"); the id itself when unknown."""
    if not feature:
        return None
    if feature in EXTRA_FEATURES:
        return EXTRA_FEATURES[feature]
    try:
        from app.services.text_generation import FEATURES
    except Exception:  # noqa: BLE001 - import cycle during startup: the id is good enough
        return feature
    return FEATURES.get(feature, {}).get("label") or feature


@contextmanager
def for_feature(feature: Optional[str]) -> Iterator[None]:
    """Requests tracked inside this block (same thread / context) are attributed to ``feature``."""
    token = _feature.set(feature)
    try:
        yield
    finally:
        _feature.reset(token)


def current_feature() -> Optional[str]:
    return _feature.get()


@contextmanager
def track(kind: str, *, feature: Optional[str] = None, provider: Optional[str] = None,
          model: Optional[str] = None) -> Iterator[None]:
    """Mark one model request as running for the duration of the ``with`` block.

    ``feature`` defaults to the one set with :func:`for_feature`; an embedding without one is the search index,
    a pull is a model download."""
    global _last_finished_at, _last_embedding_model
    token = next(_ids)
    feature = feature or _feature.get() or {"embed": "search_index", "pull": "model_download"}.get(kind)
    with _lock:
        _active[token] = {"kind": kind, "started": time.monotonic(), "started_at": time.time(),
                          "feature": feature, "provider": provider, "model": model}
        if kind == "embed" and model:
            _last_embedding_model = model
    try:
        yield
    finally:
        with _lock:
            _active.pop(token, None)
            _last_finished_at = time.time()


def _title(kind: str, label: Optional[str], provider: Optional[str]) -> str:
    """One line for people: "Goals · Claude", "Search index · Ollama"."""
    what = label or KIND_LABELS.get(kind, kind).capitalize()
    return f"{what} · {provider}" if provider else what


def last_embedding_model() -> Optional[str]:
    """The model of the most recent embedding request (in memory, ``None`` before the first one)."""
    return _last_embedding_model


def snapshot() -> Dict[str, Any]:
    """``{"busy", "active": [{kind, label, seconds, feature, feature_label, provider, model, started_at, title}],
    "last_finished_at"}``. ``active`` is sorted longest-running first."""
    now = time.monotonic()
    with _lock:
        entries = [dict(entry) for entry in _active.values()]
        finished = _last_finished_at
    running: List[Dict[str, Any]] = []
    for entry in entries:
        label = feature_label(entry["feature"])
        running.append({
            "kind": entry["kind"],
            "label": KIND_LABELS.get(entry["kind"], entry["kind"]),
            "seconds": round(now - entry["started"], 1),
            "feature": entry["feature"],
            "feature_label": label,
            "provider": entry["provider"],
            "model": entry["model"],
            "started_at": entry["started_at"],
            "title": _title(entry["kind"], label, entry["provider"]),
        })
    running.sort(key=lambda item: -item["seconds"])
    return {"busy": bool(running), "active": running, "last_finished_at": finished}
