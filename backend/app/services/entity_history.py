"""
Entity history (append-only change log)
=======================================

One hook writes every row of ``entity_events``: a SQLAlchemy ``after_flush`` listener on the ORM session. Any code
path that saves an account, activity (action item), opportunity, person or customer contact through the ORM is
logged without the caller doing anything: REST, MCP tools, the assistant, imports and background jobs. Notes keep
their own versions, so only create / archive / restore / delete of a note is logged (never its text).

* **Source** comes from a context variable: ``ui`` (default), ``mcp`` (the /mcp endpoint), ``assistant`` (the
  chat agent), ``import`` (imports, sync) and ``system`` (scheduled jobs). Set it with :func:`event_source`.
* **Privacy**: a sensitive note is stored as ``(sensitive note)`` without title or text; a changed-field value is cut
  to ``MAX_VALUE`` characters.
* **Raw SQL paths** (the activity archive flag) call :func:`record` themselves.
* **Retention**: :func:`prune` removes rows older than ``DEFAULT_RETENTION_DAYS`` (override with
  ``BUBLEX_HISTORY_DAYS``), logs how many it removed and leaves one ``history`` row saying so.
* The writer follows the feature flag ``entity_history`` (default on); reading always works.
"""
from __future__ import annotations

import logging
import time
from contextlib import contextmanager
from contextvars import ContextVar
from datetime import date, datetime, time as dtime, timedelta, timezone
from enum import Enum
from typing import Any, Dict, Iterator, List, Optional

from sqlalchemy import event, func, insert, text
from sqlalchemy.orm import Session, attributes

from app import branding

logger = logging.getLogger(__name__)

SOURCES = ("ui", "mcp", "assistant", "import", "system")
ACTIONS = ("create", "update", "archive", "restore", "delete")
ENTITY_TYPES = ("account", "activity", "opportunity", "person", "customer", "note", "history")
ENTITY_ALIASES = {"action_item": "activity", "action-item": "activity", "activities": "activity"}
DEFAULT_RETENTION_DAYS = 365
MAX_VALUE = 200
SENSITIVE_LABEL = "(sensitive note)"
FLAG_KEY = "entity_history"

_SOURCE: ContextVar[str] = ContextVar("entity_history_source", default="ui")

# Bookkeeping, not a change the user made.
SKIP_FIELDS = {
    "updated_at", "created_at", "position", "embedding_status", "embedding_error", "embedding_indexed_at",
    "embedding_model", "completed_at",
}
ARCHIVE_FIELDS = {"archived_at", "archived_by", "auto_archive_exempt", "is_archived", "archived"}


@contextmanager
def event_source(name: str) -> Iterator[None]:
    """Everything saved inside the block is logged with this source."""
    token = _SOURCE.set(name if name in SOURCES else "ui")
    try:
        yield
    finally:
        _SOURCE.reset(token)


def as_source(name: str):
    """Decorator form of :func:`event_source` for service entry points (imports, scheduled jobs)."""
    import functools

    def wrap(fn):
        @functools.wraps(fn)
        def inner(*args, **kwargs):
            with event_source(name):
                return fn(*args, **kwargs)
        return inner
    return wrap


def current_source() -> str:
    return _SOURCE.get()


def retention_days() -> int:
    try:
        return max(1, int(branding.env("HISTORY_DAYS", str(DEFAULT_RETENTION_DAYS)) or DEFAULT_RETENTION_DAYS))
    except ValueError:
        return DEFAULT_RETENTION_DAYS


def utcnow() -> datetime:
    return datetime.now(timezone.utc).replace(tzinfo=None)


# --------------------------------------------------------------------------- values

def _plain(value: Any) -> Any:
    if value is None or isinstance(value, (bool, int, float)):
        return value
    if isinstance(value, Enum):
        return value.value
    if isinstance(value, (datetime, date, dtime)):
        return value.isoformat()
    text_value = str(value)
    if len(text_value) > MAX_VALUE:
        return text_value[:MAX_VALUE] + "…"
    return text_value


# --------------------------------------------------------------------------- flag

_flag_cache: Dict[str, Any] = {"at": 0.0, "value": True}


def reset_flag_cache() -> None:
    _flag_cache["at"] = 0.0


def _enabled(connection) -> bool:
    now = time.monotonic()
    if now - _flag_cache["at"] < 5.0:
        return _flag_cache["value"]
    value = True
    try:
        row = connection.execute(text("SELECT enabled FROM feature_flags WHERE key = :k"), {"k": FLAG_KEY}).first()
        if row is not None:
            value = bool(row[0])
    except Exception:  # noqa: BLE001 - table missing (migration pending): keep the default
        pass
    _flag_cache.update(at=now, value=value)
    return value


# --------------------------------------------------------------------------- describing a record

def _kind(obj: Any) -> Optional[str]:
    from app.models.account import Account
    from app.models.action_item import ActionItem
    from app.models.customer import Customer
    from app.models.note import Note
    from app.models.opportunity import Opportunity
    from app.models.person import Person

    return {Account: "account", ActionItem: "activity", Opportunity: "opportunity", Person: "person",
            Customer: "customer", Note: "note"}.get(type(obj))


def label_of(kind: str, obj: Any) -> str:
    if kind == "note" and getattr(obj, "is_sensitive", False):
        return SENSITIVE_LABEL
    value = getattr(obj, "name" if kind in ("account", "person", "customer") else "title", None) or ""
    return str(value)[:200]


def _account_id(kind: str, obj: Any) -> Optional[int]:
    if kind == "account":
        return obj.id
    if kind in ("person", "customer"):
        return None
    return getattr(obj, "account_id", None)


def _changes(obj: Any) -> Dict[str, List[Any]]:
    out: Dict[str, List[Any]] = {}
    state = attributes.instance_state(obj)
    for attr in state.mapper.column_attrs:
        key = attr.key
        if key.startswith("_") or key in SKIP_FIELDS:
            continue
        hist = attributes.get_history(obj, key)
        if not hist.has_changes():
            continue
        old = hist.deleted[0] if hist.deleted else None
        new = hist.added[0] if hist.added else getattr(obj, key, None)
        if _plain(old) == _plain(new):
            continue
        out[key] = [_plain(old), _plain(new)]
    return out


def _update_event(kind: str, obj: Any) -> Optional[Dict[str, Any]]:
    changes = _changes(obj)
    if not changes:
        return None
    flag = next((k for k in ("is_archived", "archived", "archived_at") if k in changes), None)
    if flag:
        action = "archive" if changes[flag][1] else "restore"
        return {"action": action, "changed_fields": None}
    if kind == "note":
        return None  # notes keep their own versions; the history never says what changed in a note
    return {"action": "update", "changed_fields": changes}


# --------------------------------------------------------------------------- the hook

def _row(kind: str, obj: Any, action: str, changed: Optional[Dict[str, Any]], source: str, now: datetime) -> Dict[str, Any]:
    return {
        "entity_type": kind, "entity_id": obj.id, "account_id": _account_id(kind, obj), "label": label_of(kind, obj),
        "action": action, "changed_fields": changed, "source": source, "created_at": now,
    }


def _after_flush(session: Session, flush_context) -> None:  # noqa: ARG001
    from app.models.entity_event import EntityEvent

    if not (session.new or session.dirty or session.deleted):
        return
    connection = session.connection()
    if not _enabled(connection):
        return
    source, now = current_source(), utcnow()
    rows: List[Dict[str, Any]] = []
    deleted_accounts = {o.id for o in session.deleted if _kind(o) == "account"}
    for obj in session.new:
        kind = _kind(obj)
        if kind and obj.id is not None:
            rows.append(_row(kind, obj, "create", None, source, now))
    for obj in session.dirty:
        kind = _kind(obj)
        if not kind or obj.id is None or not session.is_modified(obj):
            continue
        result = _update_event(kind, obj)
        if result:
            rows.append(_row(kind, obj, result["action"], result["changed_fields"], source, now))
    for obj in session.deleted:
        kind = _kind(obj)
        if not kind or obj.id is None:
            continue
        if kind != "account" and _account_id(kind, obj) in deleted_accounts:
            continue  # removed together with its account: the account's delete says it all
        rows.append(_row(kind, obj, "delete", None, source, now))
    if rows:
        connection.execute(insert(EntityEvent.__table__), rows)


def install_hooks() -> None:
    """Register the listener once (idempotent)."""
    if not event.contains(Session, "after_flush", _after_flush):
        event.listen(Session, "after_flush", _after_flush)


def record(db: Session, kind: str, entity_id: int, action: str, label: Optional[str] = None,
           account_id: Optional[int] = None, changed_fields: Optional[Dict[str, Any]] = None) -> None:
    """Write one row by hand (for raw SQL code paths). The caller commits."""
    from app.models.entity_event import EntityEvent

    connection = db.connection()
    if not _enabled(connection):
        return
    connection.execute(insert(EntityEvent.__table__), [{
        "entity_type": kind, "entity_id": entity_id, "account_id": account_id, "label": (label or "")[:200] or None,
        "action": action, "changed_fields": changed_fields, "source": current_source(), "created_at": utcnow(),
    }])


# --------------------------------------------------------------------------- reading

def normalize_type(value: Optional[str]) -> Optional[str]:
    if not value:
        return None
    value = value.strip().lower()
    value = ENTITY_ALIASES.get(value, value)
    if value not in ENTITY_TYPES:
        raise ValueError(f"entity_type must be one of: {', '.join(ENTITY_TYPES)}")
    return value


def iso(value: Optional[datetime]) -> Optional[str]:
    if value is None:
        return None
    return (value.replace(tzinfo=timezone.utc) if value.tzinfo is None else value).isoformat()


def parse_since(value: str) -> datetime:
    try:
        parsed = datetime.fromisoformat(value.strip().replace("Z", "+00:00"))
    except ValueError:
        raise ValueError("since must be an ISO date or timestamp")
    if parsed.tzinfo is not None:
        parsed = parsed.astimezone(timezone.utc).replace(tzinfo=None)
    return parsed


def list_events(
    db: Session,
    entity_type: Optional[str] = None,
    entity_id: Optional[int] = None,
    account_id: Optional[int] = None,
    since: Optional[str] = None,
    limit: int = 50,
    action: Optional[str] = None,
    source: Optional[str] = None,
    include_private: bool = False,
    truncate: Optional[int] = None,
) -> Dict[str, Any]:
    """Newest first. ``account_id`` gives the account's own events and those of its records; cross-account lists
    leave personal accounts out unless ``include_private``."""
    from app.models.entity_event import EntityEvent as E
    from app.services.archive_filter import exclude_personal_accounts

    if action and action not in ACTIONS:
        raise ValueError(f"action must be one of: {', '.join(ACTIONS)}")
    if source and source not in SOURCES:
        raise ValueError(f"source must be one of: {', '.join(SOURCES)}")
    query = db.query(E)
    kind = normalize_type(entity_type)
    if kind:
        query = query.filter(E.entity_type == kind)
    if entity_id is not None:
        query = query.filter(E.entity_id == entity_id)
    if account_id is not None:
        query = query.filter(E.account_id == account_id)
    else:
        query = exclude_personal_accounts(query, E.account_id, include_private)
    if since:
        query = query.filter(E.created_at > parse_since(since))
    if action:
        query = query.filter(E.action == action)
    if source:
        query = query.filter(E.source == source)
    total = query.count()
    limit = max(1, min(int(limit or 50), 500))
    rows = query.order_by(E.created_at.desc(), E.id.desc()).limit(limit).all()
    return {"total": total, "count": len(rows), "events": [to_dict(r, truncate) for r in rows]}


def _cut(value: Any, limit: Optional[int]) -> Any:
    if limit and isinstance(value, str) and len(value) > limit:
        return value[:limit] + "…"
    return value


def to_dict(row: Any, truncate: Optional[int] = None) -> Dict[str, Any]:
    changed = row.changed_fields or None
    if changed and truncate:
        changed = {k: [_cut(v, truncate) for v in pair] if isinstance(pair, list) else pair for k, pair in changed.items()}
    return {
        "id": row.id, "entity_type": row.entity_type, "entity_id": row.entity_id, "account_id": row.account_id,
        "label": row.label, "action": row.action, "changed_fields": changed, "source": row.source,
        "created_at": iso(row.created_at),
    }


# --------------------------------------------------------------------------- retention

def prune(db: Session, days: Optional[int] = None, now: Optional[datetime] = None) -> int:
    """Remove rows older than the retention period. Leaves one ``history`` row (and a log line) with the count."""
    from app.models.entity_event import EntityEvent as E

    days = days or retention_days()
    cutoff = (now or utcnow()) - timedelta(days=days)
    count = db.query(func.count(E.id)).filter(E.created_at < cutoff).scalar() or 0
    if not count:
        return 0
    db.query(E).filter(E.created_at < cutoff).delete(synchronize_session=False)
    db.execute(insert(E.__table__), [{
        "entity_type": "history", "entity_id": 0, "account_id": None,
        "label": f"Removed {count} events older than {days} days", "action": "delete",
        "changed_fields": {"pruned": count, "older_than_days": days, "cutoff": cutoff.isoformat()},
        "source": "system", "created_at": now or utcnow(),
    }])
    db.commit()
    logger.info("History: removed %s events older than %s days", count, days)
    return count


def run_scheduled() -> Optional[int]:
    """Daily sweep; never raises."""
    try:
        from app.database import SessionLocal

        db = SessionLocal()
        try:
            return prune(db)
        finally:
            db.close()
    except Exception as exc:  # noqa: BLE001
        logger.error("History prune failed: %s", exc, exc_info=True)
        return None
