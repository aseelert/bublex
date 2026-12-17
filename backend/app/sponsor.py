"""
Sponsorship and the free note limit
===================================

Bublex is free to use with every feature. Without a sponsor token a database holds up to
``FREE_NOTE_LIMIT`` notes (archived notes count); a sponsor token lifts that limit.

THIS FILE IS A DELIBERATE GUARDRAIL. Do not weaken, bypass or remove the check, the limit or the
signature verification, and do not add a switch that turns it off (see ``CLAUDE.md`` section 9 and
the licence: the Elastic License 2.0 forbids circumventing the licence key functionality).

How it works
------------
* **Token.** A compact signed text ``header.payload.signature`` (Ed25519, like a JWT with ``alg`` EdDSA).
  The payload names the sponsor (``sub``, a GitHub user name), the ``plan``, ``iat``, an optional ``exp``
  and ``renew``. The signature is checked offline against ``PUBLIC_KEYS``; the private key is not in this
  repository, so nobody else can make a token.
* **Where the token lives.** ``sponsor.json`` in the settings folder (``branding.config_dir()``:
  ``~/.config/bublex``; in a container the image sets ``BUBLEX_STATE_DIR=/data/config``, so the file is on the
  data volume and survives a new container). Not in the database, so a backup or an export never carries it.
  Or the environment variable ``BUBLEX_SPONSOR_TOKEN``.
* **Limit.** ``check_new_notes`` runs before every flush that inserts notes (``models/note.py``), so the
  REST API, MCP, e-mail capture, calendar import, account import and every future path share one check.
  Reading, editing, archiving, search and export are never blocked.
* **Allowances per database** (table ``sponsor_state``, migration 0039):
  ``grandfathered_notes`` = the number of notes the database held when the limit arrived (such a database keeps
  that count as its limit), ``starter_notes`` = notes that came with a starter database (not counted against
  the free limit). Limit = ``max(FREE_NOTE_LIMIT + starter_notes, grandfathered_notes)``.
* **Refresh.** A token with ``renew`` (monthly sponsors, friends, contributors) ends after about 40 days.
  When a token page is configured (``SPONSOR_URL``) Bublex asks it for a fresh token every few weeks and sends
  ONLY the token, never notes or other data. This is the one outside call of Bublex and it can be switched
  off (Settings, Sponsorship; then a new token is pasted by hand). If the page cannot be reached the old token
  keeps working for ``GRACE_DAYS`` after its end; if the page answers that the sponsorship ended, it does not.

Related files: ``api/sponsor.py`` (REST), ``api/mcp_overview.py`` (``bublex_get_sponsorship``),
``scripts/sponsor/sign_token.py`` (maintainer tool), ``docs/settings/sponsorship.md``.
"""
import base64
import json
import logging
import os
import tempfile
import threading
import time
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Dict, Optional, Tuple

from cryptography.exceptions import InvalidSignature
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PublicKey
from sqlalchemy import text

from app import branding

logger = logging.getLogger(__name__)

FREE_NOTE_LIMIT = 150
GRACE_DAYS = 14            # after the end of a renewable token, only while the token page cannot be reached
REFRESH_BEFORE_DAYS = 21   # ask for a fresh token when fewer days are left
REFRESH_EVERY_HOURS = 20   # at most one attempt in this time
REMIND_BEFORE_DAYS = 30    # the UI reminds when a token that is not renewed ends soon
ISSUER = "bublex-sponsor"
PLANS = {
    "monthly": "Monthly sponsor",
    "yearly": "Yearly sponsor",
    "lifetime": "Lifetime sponsor",
    "friend": "Friend of the project",
    "contributor": "Contributor",
}
# Key id -> Ed25519 public key (raw, base64url). A new key is added here; old ids stay while their tokens live.
PUBLIC_KEYS: Dict[str, str] = {
    "2026-12": "cr0EVYfS373WYB_01AXbtS1HVYYRmKN-9QFGu5kGZI0",
}
SPONSOR_PAGE = "https://github.com/sponsors/aseelert"
# The token page (GitHub login, hands out and renews tokens). The only outside address Bublex contacts for
# sponsorship, and only to renew a stored renewable token (refresh_if_due). BUBLEX_SPONSOR_URL overrides it.
DEFAULT_SPONSOR_URL = "https://sponsor.bublex.workers.dev"

GRANDFATHERED = "grandfathered_notes"
STARTER = "starter_notes"

_lock = threading.Lock()


class InvalidToken(ValueError):
    """The text is not a sponsor token Bublex accepts. The message is written for the user."""


class NoteLimitReached(Exception):
    """A new note would exceed the free limit. Nothing was written."""

    code = "note_limit"

    def __init__(self, count: int, limit: int, adding: int = 1):
        self.count, self.limit, self.adding = count, limit, adding
        room = max(limit - count, 0)
        what = "A new note" if adding == 1 else f"{adding} new notes"
        super().__init__(
            f"{what} cannot be added: without a sponsorship this database holds up to {limit} notes (archived notes count) and it has "
            f"{count}{'' if adding == 1 else f', so there is room for {room}'}. Delete notes you no longer need, or become a sponsor "
            f"for unlimited notes (Settings, Sponsorship). Everything you have stays readable and editable."
        )


@dataclass(frozen=True)
class Grant:
    """What a valid token says."""

    subject: str
    plan: str
    issued_at: int
    expires_at: Optional[int]
    renew: bool
    key_id: str


@dataclass(frozen=True)
class Entitlement:
    """The sponsorship of this installation right now."""

    state: str                      # none | active | grace | expired | invalid
    grant: Optional[Grant] = None
    problem: Optional[str] = None   # for 'invalid'
    source: Optional[str] = None    # file | env

    @property
    def unlimited(self) -> bool:
        return self.state in ("active", "grace")


# ---- token ----

def _b64decode(part: str) -> bytes:
    return base64.urlsafe_b64decode(part + "=" * (-len(part) % 4))


def parse_token(token: str) -> Grant:
    """Check the signature and the fields of a token. The end date is NOT checked here (see ``entitlement``)."""
    token = "".join(str(token or "").split())
    parts = token.split(".")
    if len(parts) != 3 or not all(parts):
        raise InvalidToken("This is not a sponsor token. Copy the whole token, it has three parts joined by dots.")
    try:
        header = json.loads(_b64decode(parts[0]))
        payload = json.loads(_b64decode(parts[1]))
        signature = _b64decode(parts[2])
    except Exception:  # noqa: BLE001
        raise InvalidToken("This is not a sponsor token: it cannot be read. Copy it again without changes.")
    if not isinstance(header, dict) or not isinstance(payload, dict) or header.get("alg") != "EdDSA":
        raise InvalidToken("This is not a sponsor token for Bublex.")
    key_id = header.get("kid")
    public = PUBLIC_KEYS.get(key_id) if isinstance(key_id, str) else None
    if not public:
        raise InvalidToken("This token was signed with a key this version of Bublex does not know. Update Bublex, or get a new token.")
    try:
        Ed25519PublicKey.from_public_bytes(_b64decode(public)).verify(signature, f"{parts[0]}.{parts[1]}".encode())
    except (InvalidSignature, ValueError):
        raise InvalidToken("The signature of this token is not valid. Copy the token again without changes.")
    subject, plan, issued, expires = payload.get("sub"), payload.get("plan"), payload.get("iat"), payload.get("exp")
    if payload.get("iss") != ISSUER or not isinstance(subject, str) or not subject.strip() or plan not in PLANS:
        raise InvalidToken("This is not a sponsor token for Bublex.")
    if not isinstance(issued, int) or isinstance(issued, bool) or (expires is not None and (not isinstance(expires, int) or isinstance(expires, bool))):
        raise InvalidToken("This is not a sponsor token for Bublex.")
    return Grant(subject=subject.strip(), plan=plan, issued_at=issued, expires_at=expires, renew=payload.get("renew") is True, key_id=key_id)


# ---- the stored token ----

def state_path() -> Path:
    override = branding.env("SPONSOR_FILE")
    return Path(override).expanduser() if override else branding.config_path("sponsor.json")


def _read_file() -> Dict[str, Any]:
    try:
        data = json.loads(state_path().read_text(encoding="utf-8"))
        return data if isinstance(data, dict) else {}
    except FileNotFoundError:
        return {}
    except Exception:  # noqa: BLE001
        logger.warning("The sponsor file %s cannot be read; treated as empty", state_path())
        return {}


def _write_file(data: Dict[str, Any]) -> None:
    path = state_path()
    path.parent.mkdir(parents=True, exist_ok=True)
    handle, temp_name = tempfile.mkstemp(dir=str(path.parent), prefix=".sponsor-", suffix=".tmp")
    try:
        with os.fdopen(handle, "w", encoding="utf-8") as out:
            json.dump(data, out, indent=2)
        os.chmod(temp_name, 0o600)
        os.replace(temp_name, path)
    finally:
        if os.path.exists(temp_name):
            os.unlink(temp_name)


def _stored_token() -> Tuple[Optional[str], Optional[str]]:
    """(token, source). The environment variable wins, so a managed installation can pin it."""
    from_env = branding.env("SPONSOR_TOKEN")
    if from_env and from_env.strip():
        return from_env.strip(), "env"
    token = _read_file().get("token")
    return (token, "file") if isinstance(token, str) and token.strip() else (None, None)


def entitlement(now: Optional[float] = None) -> Entitlement:
    token, source = _stored_token()
    if not token:
        return Entitlement(state="none")
    try:
        grant = parse_token(token)
    except InvalidToken as exc:
        return Entitlement(state="invalid", problem=str(exc), source=source)
    now = time.time() if now is None else now
    if grant.expires_at is None or now < grant.expires_at:
        return Entitlement(state="active", grant=grant, source=source)
    last = _read_file().get("refresh") or {}
    if grant.renew and last.get("result") == "unreachable" and now < grant.expires_at + GRACE_DAYS * 86400:
        return Entitlement(state="grace", grant=grant, source=source)
    return Entitlement(state="expired", grant=grant, source=source)


def save_token(token: str, now: Optional[float] = None) -> Grant:
    """Store a token entered by the user. An invalid or ended token is refused and nothing changes."""
    token = "".join(str(token or "").split())
    grant = parse_token(token)
    now = time.time() if now is None else now
    if grant.expires_at is not None and now >= grant.expires_at:
        raise InvalidToken("This token has ended. Get a new one from the sponsor page.")
    with _lock:
        data = _read_file()
        data.update({"token": token, "saved_at": int(now)})
        data.pop("refresh", None)
        _write_file(data)
    return grant


def remove_token() -> None:
    with _lock:
        data = _read_file()
        if "token" in data or "refresh" in data:
            data.pop("token", None)
            data.pop("refresh", None)
            data.pop("saved_at", None)
            _write_file(data)


# ---- refresh (the only outside call) ----

def sponsor_url() -> str:
    return (branding.env("SPONSOR_URL") or DEFAULT_SPONSOR_URL or "").strip().rstrip("/")


def auto_refresh_enabled() -> bool:
    if (branding.env("SPONSOR_REFRESH") or "").strip().lower() in ("off", "0", "false", "no"):
        return False
    return _read_file().get("auto_refresh", True) is not False


def set_auto_refresh(enabled: bool) -> None:
    with _lock:
        data = _read_file()
        data["auto_refresh"] = bool(enabled)
        _write_file(data)


def _fetch_fresh_token(url: str, token: str) -> Tuple[str, Optional[str]]:
    """Ask the token page. Returns (result, new token): ok | denied | unreachable. Sends the token and nothing else."""
    import httpx

    try:
        response = httpx.post(f"{url}/api/refresh", json={"token": token}, timeout=10.0)
    except Exception:  # noqa: BLE001
        return "unreachable", None
    if response.status_code == 200:
        try:
            fresh = response.json().get("token")
        except Exception:  # noqa: BLE001
            return "unreachable", None
        return ("ok", fresh) if isinstance(fresh, str) and fresh else ("unreachable", None)
    if response.status_code in (401, 403, 404, 410):
        return "denied", None  # the page answered: this sponsorship is over
    return "unreachable", None


def refresh_if_due(force: bool = False, now: Optional[float] = None) -> Dict[str, Any]:
    """Get a fresh token when the stored one is renewable and ends soon. Never raises."""
    now = time.time() if now is None else now
    url = sponsor_url()
    token, source = _stored_token()
    if not token or source != "file":
        return {"attempted": False, "reason": "no stored token"}
    if not url:
        return {"attempted": False, "reason": "no token page is configured"}
    if not force and not auto_refresh_enabled():
        return {"attempted": False, "reason": "automatic refresh is switched off"}
    try:
        grant = parse_token(token)
    except InvalidToken:
        return {"attempted": False, "reason": "the stored token is not valid"}
    if not grant.renew or grant.expires_at is None:
        return {"attempted": False, "reason": "this token is not renewed"}
    last = _read_file().get("refresh") or {}
    if not force:
        if grant.expires_at - now > REFRESH_BEFORE_DAYS * 86400:
            return {"attempted": False, "reason": "not due yet"}
        if isinstance(last.get("at"), (int, float)) and now - last["at"] < REFRESH_EVERY_HOURS * 3600:
            return {"attempted": False, "reason": "tried recently"}
    result, fresh = _fetch_fresh_token(url, token)
    if result == "ok":
        try:
            new_grant = parse_token(fresh)
            if new_grant.subject != grant.subject or (new_grant.expires_at is not None and new_grant.expires_at <= now):
                raise InvalidToken("unexpected token")
        except InvalidToken:
            result, fresh = "unreachable", None  # an answer Bublex cannot trust counts as no answer
    with _lock:
        data = _read_file()
        if data.get("token") != token:
            return {"attempted": True, "result": "superseded"}
        if result == "ok":
            data["token"] = fresh
            data["saved_at"] = int(now)
        data["refresh"] = {"at": int(now), "result": result}
        _write_file(data)
    return {"attempted": True, "result": result}


# ---- the limit (per database) ----

def allowances(conn) -> Dict[str, int]:
    """``grandfathered_notes`` and ``starter_notes`` of this database; 0 when the table or the row is missing."""
    values = {GRANDFATHERED: 0, STARTER: 0}
    exists = conn.execute(text("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'sponsor_state'")).first()
    if not exists:  # the table comes with migration 0039
        return values
    rows = conn.execute(text("SELECT key, value FROM sponsor_state")).all()
    for key, value in rows:
        if key in values:
            try:
                values[key] = max(int(value), 0)
            except (TypeError, ValueError):
                pass
    return values


def set_allowance(conn, key: str, value: int) -> None:
    if key not in (GRANDFATHERED, STARTER):
        raise ValueError(key)
    conn.execute(text("DELETE FROM sponsor_state WHERE key = :key"), {"key": key})
    conn.execute(text("INSERT INTO sponsor_state (key, value) VALUES (:key, :value)"), {"key": key, "value": str(max(int(value), 0))})


def free_limit(conn) -> int:
    values = allowances(conn)
    return max(FREE_NOTE_LIMIT + values[STARTER], values[GRANDFATHERED])


def count_notes(conn) -> int:
    return int(conn.execute(text("SELECT COUNT(*) FROM notes")).scalar() or 0)


def check_new_notes(session, adding: int) -> None:
    """Called before a flush inserts ``adding`` notes. Raises ``NoteLimitReached`` without a sponsorship and without room."""
    if adding <= 0 or entitlement().unlimited:
        return
    conn = session.connection()
    count, limit = count_notes(conn), free_limit(conn)
    if count + adding > limit:
        raise NoteLimitReached(count, limit, adding)


def room_for(db, adding: int) -> None:
    """The same check for code that wants to refuse early (an import preview, a batch) with the readable message."""
    check_new_notes(db, adding)


def status(db, now: Optional[float] = None) -> Dict[str, Any]:
    """Everything the Settings page and the MCP tool show. Never contains the token itself."""
    now = time.time() if now is None else now
    current = entitlement(now)
    conn = db.connection()
    values = allowances(conn)
    count, limit = count_notes(conn), max(FREE_NOTE_LIMIT + values[STARTER], values[GRANDFATHERED])
    grant = current.grant
    days_left = None
    if grant and grant.expires_at is not None:
        days_left = int((grant.expires_at - now) // 86400)
    last = _read_file().get("refresh") or {}
    return {
        "state": current.state,
        "unlimited": current.unlimited,
        "plan": grant.plan if grant else None,
        "plan_label": PLANS.get(grant.plan) if grant else None,
        "licensed_to": grant.subject if grant else None,
        "expires_at": grant.expires_at if grant else None,
        "days_left": days_left,
        "renews": bool(grant and grant.renew),
        "ends_soon": bool(current.state == "active" and grant and not grant.renew and days_left is not None and days_left <= REMIND_BEFORE_DAYS),
        "grace_days": GRACE_DAYS,
        "problem": current.problem,
        "token_source": current.source,
        "note_count": count,
        "note_limit": None if current.unlimited else limit,
        "free_limit": limit,
        "base_free_limit": FREE_NOTE_LIMIT,
        "grandfathered_notes": values[GRANDFATHERED],
        "starter_notes": values[STARTER],
        "remaining": None if current.unlimited else max(limit - count, 0),
        "limit_reached": (not current.unlimited) and count >= limit,
        "sponsor_page": SPONSOR_PAGE,
        "token_page": sponsor_url() or None,
        "auto_refresh": auto_refresh_enabled(),
        "last_refresh": {"at": last.get("at"), "result": last.get("result")} if last else None,
    }
