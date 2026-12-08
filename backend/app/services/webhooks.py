"""
Outgoing webhooks
=================

A person can register URLs that Bublex calls when something happens (feature flag ``webhooks``, default off):

* ``note.created``              a note was created (REST or MCP)
* ``activity.completed``        an activity's status became *completed*
* ``opportunity.stage_changed`` the pipeline stage of an opportunity changed

The list lives in a small JSON file next to the database (``webhooks.json``, ``BUBLEX_WEBHOOKS_CONFIG``
overrides the path), so this feature needs no database change. The signing secret of each webhook is kept in
the credential store (``secret_store``), never in that file, the database or a log.

Delivery: a ``POST`` with a JSON body, in a background thread, up to ``ATTEMPTS`` tries with a short pause.
Headers: ``X-Bublex-Event``, ``X-Bublex-Delivery`` (uuid), ``X-Bublex-Timestamp`` (unix seconds) and
``X-Bublex-Signature: sha256=<hex>``, the HMAC-SHA256 of ``"<timestamp>.<body>"`` with the secret.

Safety (Bublex is local first): only http/https; hosts that resolve to loopback or the local network are
"local" and normal; anything that resolves to a public address is "external" (the UI warns that data leaves
this computer); link-local, unspecified and multicast addresses (cloud metadata services) are always
refused; redirects are never followed. Payloads carry ids and titles only, never note text, and a sensitive
note's title is left out.
"""
from __future__ import annotations

import hashlib
import hmac
import ipaddress
import json
import logging
import os
import secrets
import socket
import threading
import time
import uuid
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Callable, Dict, List, Optional, Tuple
from urllib.parse import urlsplit

from app import branding
from app.config import DATABASE_URL
from app.services import secret_store

logger = logging.getLogger(__name__)

FLAG = "webhooks"
EVENTS: Dict[str, str] = {
    "note.created": "A note was created",
    "activity.completed": "An activity was completed",
    "opportunity.stage_changed": "The stage of an opportunity changed",
}
ATTEMPTS = 3
RETRY_PAUSE = (1.0, 3.0)  # seconds before attempt 2 and 3
TIMEOUT = 8.0
MAX_WEBHOOKS = 20
_lock = threading.Lock()
_last: Dict[str, Dict[str, Any]] = {}  # webhook id -> last delivery result (memory only)
_executor = ThreadPoolExecutor(max_workers=4, thread_name_prefix="webhook")


# ── storage ─────────────────────────────────────────────────────────────────
def config_path() -> Path:
    override = branding.env("WEBHOOKS_CONFIG")
    if override:
        return Path(override).expanduser()
    if DATABASE_URL.startswith("sqlite:///") and ":memory:" not in DATABASE_URL:
        db_file = Path(DATABASE_URL[len("sqlite:///"):])
        base = db_file.parent.parent if db_file.parent.name == "structured" else db_file.parent
        return base / "webhooks.json"
    return Path("webhooks.json")


def load() -> List[Dict[str, Any]]:
    p = config_path()
    if not p.exists():
        return []
    try:
        data = json.loads(p.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        logger.warning("webhooks file unreadable; treating it as empty")
        return []
    return [w for w in data.get("webhooks", []) if isinstance(w, dict) and w.get("id")]


def save(hooks: List[Dict[str, Any]]) -> None:
    p = config_path()
    p.parent.mkdir(parents=True, exist_ok=True)
    p.write_text(json.dumps({"webhooks": hooks}, indent=1, ensure_ascii=False), encoding="utf-8")


def _secret_name(hook_id: str) -> str:
    return f"webhook-{hook_id}"


def new_secret() -> str:
    return "whsec_" + secrets.token_urlsafe(32)


def set_secret(hook_id: str, value: str) -> None:
    secret_store.set_secret(config_path().parent, _secret_name(hook_id), value)


def get_secret(hook_id: str) -> Optional[str]:
    return secret_store.get_secret(config_path().parent, _secret_name(hook_id))


def public_view(hook: Dict[str, Any]) -> Dict[str, Any]:
    """What the API shows: never the secret, only whether one is set."""
    out = {k: hook.get(k) for k in ("id", "name", "url", "events", "enabled", "created_at")}
    out["secret_set"] = get_secret(hook["id"]) is not None
    out["last_delivery"] = _last.get(hook["id"]) or hook.get("last_delivery")
    try:
        _, external, _ = classify_url(hook["url"])
    except ValueError:
        external = None
    out["external"] = external
    out["warning"] = EXTERNAL_WARNING if external else None
    return out


# ── URL safety ──────────────────────────────────────────────────────────────
EXTERNAL_WARNING = (
    "This address is outside this computer and your local network: the event data (ids and titles, never note text) "
    "is sent over the internet. Use https and a receiver you trust."
)


def _addresses(host: str, port: int) -> List[str]:
    return sorted({ai[4][0] for ai in socket.getaddrinfo(host, port, proto=socket.IPPROTO_TCP)})


def classify_url(url: str, resolve: Optional[Callable[[str], List[str]]] = None) -> Tuple[str, bool, str]:
    """Validate a webhook URL. Returns (normalised url, external, host). Raises ValueError with a readable reason."""
    parts = urlsplit((url or "").strip())
    if parts.scheme not in ("http", "https") or not parts.hostname:
        raise ValueError("the URL must start with http:// or https:// and name a host")
    if parts.username or parts.password:
        raise ValueError("put no user name or password in the URL")
    host = parts.hostname
    try:
        port = parts.port or (443 if parts.scheme == "https" else 80)
        addresses = (resolve or (lambda h: _addresses(h, port)))(host)
    except (OSError, ValueError):
        raise ValueError("the host does not resolve")
    if not addresses:
        raise ValueError("the host does not resolve")
    external = False
    for a in addresses:
        ip = ipaddress.ip_address(a.split("%", 1)[0])
        if ip.is_link_local or ip.is_unspecified or ip.is_multicast:
            raise ValueError("link-local, unspecified and multicast addresses are refused")
        if ip.is_global:
            external = True
    return url.strip(), external, host


# ── payloads ────────────────────────────────────────────────────────────────
def note_payload(note: Any) -> Dict[str, Any]:
    sensitive = bool(getattr(note, "is_sensitive", False))
    return {"id": note.id, "account_id": note.account_id, "title": None if sensitive else note.title,
            "is_sensitive": sensitive, "meeting_type": getattr(note, "meeting_type", None)}


def activity_payload(item: Any) -> Dict[str, Any]:
    return {"id": item.id, "account_id": item.account_id, "title": item.title,
            "status": getattr(item.status, "value", item.status)}


def opportunity_payload(opp: Any, previous_stage: Optional[str]) -> Dict[str, Any]:
    return {"id": opp.id, "account_id": opp.account_id, "title": opp.title, "stage": opp.stage,
            "previous_stage": previous_stage, "outcome": opp.outcome}


# ── delivery ────────────────────────────────────────────────────────────────
def sign(secret: str, timestamp: str, body: bytes) -> str:
    return "sha256=" + hmac.new(secret.encode(), timestamp.encode() + b"." + body, hashlib.sha256).hexdigest()


def _post(url: str, body: bytes, headers: Dict[str, str], timeout: float) -> int:
    import httpx

    with httpx.Client(timeout=timeout, follow_redirects=False) as client:
        return client.post(url, content=body, headers=headers).status_code


def deliver(hook: Dict[str, Any], event: str, data: Dict[str, Any], attempts: int = ATTEMPTS) -> Dict[str, Any]:
    """Send one event to one webhook (blocking, with the light retry). Returns and remembers the result.
    The secret and the body are never logged."""
    delivery_id = str(uuid.uuid4())
    body = json.dumps({"event": event, "delivery": delivery_id, "created_at": datetime.now(timezone.utc).isoformat(), "data": data},
                      ensure_ascii=False).encode("utf-8")
    result: Dict[str, Any] = {"event": event, "at": datetime.now(timezone.utc).isoformat(), "ok": False, "status": None, "error": None, "attempts": 0}
    try:
        classify_url(hook["url"])  # checked again right before sending
    except ValueError as exc:
        result["error"] = str(exc)
        _remember(hook["id"], result)
        return result
    secret = get_secret(hook["id"])
    for attempt in range(1, attempts + 1):
        timestamp = str(int(time.time()))
        headers = {"Content-Type": "application/json", "User-Agent": "Bublex-Webhook", "X-Bublex-Event": event,
                   "X-Bublex-Delivery": delivery_id, "X-Bublex-Timestamp": timestamp}
        if secret:
            headers["X-Bublex-Signature"] = sign(secret, timestamp, body)
        result["attempts"] = attempt
        try:
            status = _post(hook["url"], body, headers, TIMEOUT)
            result.update(status=status, ok=200 <= status < 300, error=None if 200 <= status < 300 else f"HTTP {status}")
        except Exception as exc:  # network error: only the type is kept, a message could contain the URL
            result.update(status=None, ok=False, error=type(exc).__name__)
        if result["ok"] or attempt == attempts:
            break
        time.sleep(RETRY_PAUSE[min(attempt - 1, len(RETRY_PAUSE) - 1)])
    _remember(hook["id"], result)
    logger.info("webhook %s event=%s ok=%s status=%s attempts=%s", hook["id"], event, result["ok"], result["status"], result["attempts"])
    return result


def _remember(hook_id: str, result: Dict[str, Any]) -> None:
    with _lock:
        _last[hook_id] = result


def _submit(fn: Callable[..., Any], *args: Any) -> None:
    _executor.submit(fn, *args)


def emit(db: Any, event: str, data: Dict[str, Any]) -> None:
    """Fire ``event`` to every enabled webhook that listens to it. Never raises and never blocks the request."""
    try:
        from app.features import is_enabled

        if not is_enabled(db, FLAG):
            return
        for hook in load():
            if hook.get("enabled", True) and event in (hook.get("events") or []):
                _submit(deliver, hook, event, data)
    except Exception:  # a webhook problem must never break saving a note
        logger.warning("webhook emit failed for %s", event, exc_info=True)
