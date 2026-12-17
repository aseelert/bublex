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

Stopping
--------
Every request has an ``id`` and a cancel flag (a ``threading.Event``); :func:`track` hands both to the caller as an
:class:`Activity`. The code that talks to the model passes the flag to ``ai_http`` (or to the Bob subprocess), which
closes the connection or kills the process when the flag is set, and the caller gets :class:`AiStopped`.

Requests that belong together share one flag through a :class:`Scope`: one HTTP request (set by
``middleware/ai_scope.py``; the browser names it with the header ``X-AI-Request-Id``) or one background job
(``scope(job="goal_review")``). Stopping one model call of a scope stops the whole scope: every later model call in
it raises :class:`AiStopped` at once, so a multi-step answer (classify, then answer) cannot go on after a stop and
nothing half-written is saved. :func:`cancel` sets the flags: one call by ``activity_id``, one request by
``request_id``, one job by ``job``, or everything that is stoppable.

``stoppable`` is true for ``generate`` and ``pull``. A single embedding takes well under a second and is not
stoppable on its own; the jobs that embed many notes are stopped as jobs (``services/ai_tasks.py``).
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

STOPPED_CODE = "ai_stopped"  # the "error" field of the API answer, like ai_status.ERROR_CODE
STOPPED_MESSAGE = "Stopped by you. Nothing was saved."
STOPPED_STATUS = 499  # "client closed request": the user ended it, it is neither a client mistake nor a server fault
STOPPABLE_KINDS = ("generate", "pull")


class AiStopped(Exception):
    """The user stopped this AI request (the X on the AI indicator, a Stop button, or the browser dropped the
    request). The message is written for the user. Code that catches ``Exception`` around a model call to fall back
    to something else must let this one through (``except AiStopped: raise``): a stop is not a failure to repair."""

    def __init__(self, message: str = STOPPED_MESSAGE):
        super().__init__(message)


class Scope:
    """Model requests that are stopped together: one HTTP request or one background job."""

    __slots__ = ("id", "job", "event", "interrupted")

    def __init__(self, request_id: Optional[str] = None, job: Optional[str] = None, event: Optional[threading.Event] = None):
        self.id = request_id
        self.job = job
        self.event = event or threading.Event()
        self.interrupted = False  # a model call of this scope was really cut off (not: stopped after it had finished)

    def cancel(self) -> None:
        self.event.set()


_scope: ContextVar[Optional[Scope]] = ContextVar("ai_activity_scope", default=None)


@contextmanager
def scope(request_id: Optional[str] = None, *, job: Optional[str] = None,
          event: Optional[threading.Event] = None) -> Iterator[Scope]:
    """Model requests tracked inside this block (same thread / context) share one cancel flag."""
    current = Scope(request_id, job, event)
    token = _scope.set(current)
    try:
        yield current
    finally:
        _scope.reset(token)


def current_scope() -> Optional[Scope]:
    return _scope.get()


def set_scope(value: Optional[Scope]):
    """For the ASGI middleware, which cannot use a ``with`` block around the app call. Returns the reset token."""
    return _scope.set(value)


def reset_scope(token) -> None:
    _scope.reset(token)


class Activity:
    """One tracked request: its id and its cancel flag."""

    __slots__ = ("id", "event", "_scope")

    def __init__(self, activity_id: int, event: threading.Event, owner: Optional[Scope]):
        self.id = activity_id
        self.event = event
        self._scope = owner

    @property
    def stopped(self) -> bool:
        return self.event.is_set()

    def check(self) -> None:
        """Raise AiStopped when the user stopped this request."""
        if self.event.is_set():
            if self._scope is not None:
                self._scope.interrupted = True
            raise AiStopped()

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
          model: Optional[str] = None) -> Iterator[Activity]:
    """Mark one model request as running for the duration of the ``with`` block and yield its :class:`Activity`.

    ``feature`` defaults to the one set with :func:`for_feature`; an embedding without one is the search index,
    a pull is a model download. A stoppable request (``generate``, ``pull``) inside a scope that was already stopped
    raises :class:`AiStopped` before it starts."""
    global _last_finished_at, _last_embedding_model
    owner = _scope.get()
    stoppable = kind in STOPPABLE_KINDS
    event = owner.event if owner is not None else threading.Event()
    token = next(_ids)
    activity = Activity(token, event, owner)
    if stoppable:
        activity.check()
    feature = feature or _feature.get() or {"embed": "search_index", "pull": "model_download"}.get(kind)
    with _lock:
        _active[token] = {"id": token, "kind": kind, "started": time.monotonic(), "started_at": time.time(),
                          "feature": feature, "provider": provider, "model": model, "event": event,
                          "stoppable": stoppable, "request_id": owner.id if owner else None,
                          "job": owner.job if owner else None}
        if kind == "embed" and model:
            _last_embedding_model = model
    try:
        yield activity
    except AiStopped:
        if owner is not None:
            owner.interrupted = True  # a model call was really cut off: the request must not answer as if it worked
        raise
    finally:
        with _lock:
            _active.pop(token, None)
            _last_finished_at = time.time()


def cancel(*, activity_id: Optional[int] = None, request_id: Optional[str] = None, job: Optional[str] = None,
           everything: bool = False) -> List[Dict[str, Any]]:
    """Set the cancel flag of the matching running requests and return them (as in :func:`snapshot`).

    ``activity_id``: that request (and with it its scope). ``request_id``: every request of that HTTP request.
    ``job``: every request of that background job. ``everything``: all stoppable requests. A request that is not
    stoppable on its own (an embedding) is only stopped through its job."""
    with _lock:
        hit = []
        for entry in _active.values():
            if activity_id is not None:
                match = entry["id"] == activity_id and entry["stoppable"]
            elif request_id is not None:
                match = entry["request_id"] == request_id and entry["stoppable"]
            elif job is not None:
                match = entry["job"] == job
            else:
                match = everything and entry["stoppable"]
            if match:
                entry["event"].set()
                hit.append(dict(entry))
    now = time.monotonic()
    return [_public(entry, now) for entry in hit]


def _title(kind: str, label: Optional[str], provider: Optional[str]) -> str:
    """One line for people: "Goals · Claude", "Search index · Ollama"."""
    what = label or KIND_LABELS.get(kind, kind).capitalize()
    return f"{what} · {provider}" if provider else what


def last_embedding_model() -> Optional[str]:
    """The model of the most recent embedding request (in memory, ``None`` before the first one)."""
    return _last_embedding_model


def _public(entry: Dict[str, Any], now: float) -> Dict[str, Any]:
    label = feature_label(entry["feature"])
    return {
        "id": entry["id"],
        "kind": entry["kind"],
        "label": KIND_LABELS.get(entry["kind"], entry["kind"]),
        "seconds": round(now - entry["started"], 1),
        "feature": entry["feature"],
        "feature_label": label,
        "provider": entry["provider"],
        "model": entry["model"],
        "started_at": entry["started_at"],
        "title": _title(entry["kind"], label, entry["provider"]),
        "stoppable": entry["stoppable"],
        "stopping": entry["event"].is_set(),
        "job": entry["job"],
    }


def snapshot() -> Dict[str, Any]:
    """``{"busy", "active": [{id, kind, label, seconds, feature, feature_label, provider, model, started_at, title,
    stoppable, stopping, job}], "last_finished_at"}``. ``active`` is sorted longest-running first. ``job`` names the
    background job a request belongs to (``goal_review``, ``goal_check``, ``reindex``), else ``None``."""
    now = time.monotonic()
    with _lock:
        entries = [dict(entry) for entry in _active.values()]
        finished = _last_finished_at
    running = [_public(entry, now) for entry in entries]
    running.sort(key=lambda item: -item["seconds"])
    return {"busy": bool(running), "active": running, "last_finished_at": finished}
