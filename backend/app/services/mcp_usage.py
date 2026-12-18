"""
How often each MCP tool is called
=================================

A small local counter, so that "which tools are really used?" has an answer before a tool is hidden or removed.
Per tool: the number of calls, how many of them failed, and when it was last used. Nothing else is kept: no
arguments, no results, no error text, no account or note. The numbers stay on this computer, in
``mcp_usage.json`` in the Bublex data folder (``BUBLEX_MCP_USAGE_FILE`` overrides the path); they are shown in
Settings → MCP and are not sent anywhere. No MCP tool reads them.

Counts are kept in memory and written at most once a minute and when the backend stops.
"""
import atexit
import json
import logging
import os
import threading
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, Optional

from app import branding

logger = logging.getLogger(__name__)

FLUSH_SECONDS = 60.0
_lock = threading.Lock()
_state: Optional[Dict[str, Any]] = None
_dirty = False
_last_flush = 0.0


def usage_path() -> Path:
    return Path(branding.env("MCP_USAGE_FILE") or branding.data_path("mcp_usage.json")).expanduser()


def _now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def _load() -> Dict[str, Any]:
    global _state
    if _state is None:
        try:
            data = json.loads(usage_path().read_text(encoding="utf-8"))
        except (OSError, ValueError):
            data = {}
        tools = data.get("tools") if isinstance(data, dict) else None
        _state = {"since": (data.get("since") if isinstance(data, dict) else None) or _now(),
                  "tools": tools if isinstance(tools, dict) else {}}
    return _state


def _write_locked() -> None:
    global _dirty, _last_flush
    _last_flush = time.monotonic()
    if not _dirty or _state is None:
        return
    path = usage_path()
    try:
        path.parent.mkdir(parents=True, exist_ok=True)
        tmp = path.with_suffix(".tmp")
        tmp.write_text(json.dumps(_state, indent=1), encoding="utf-8")
        os.replace(tmp, path)
        _dirty = False
    except OSError as exc:  # counting is a convenience: a full disk or a read-only folder must never break a tool call
        logger.warning("MCP usage counts could not be written: %s", exc)


def record(name: str, failed: bool = False) -> None:
    """Count one call of the tool ``name`` (the bublex_* name, after the old synaptik_* names were mapped)."""
    global _dirty
    with _lock:
        row = _load()["tools"].setdefault(name, {"calls": 0, "errors": 0, "last_used": None})
        row["calls"] = int(row.get("calls") or 0) + 1
        if failed:
            row["errors"] = int(row.get("errors") or 0) + 1
        row["last_used"] = _now()
        _dirty = True
        if time.monotonic() - _last_flush >= FLUSH_SECONDS:
            _write_locked()


def snapshot() -> Dict[str, Any]:
    """``{since, tools: {name: {calls, errors, last_used}}}``: a copy."""
    with _lock:
        state = _load()
        return {"since": state["since"], "tools": {name: dict(row) for name, row in state["tools"].items()}}


def reset() -> Dict[str, Any]:
    """Forget every count and start again from now."""
    global _state, _dirty
    with _lock:
        _state = {"since": _now(), "tools": {}}
        _dirty = True
        _write_locked()
    return snapshot()


def flush() -> None:
    with _lock:
        _write_locked()


atexit.register(flush)
