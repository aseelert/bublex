"""
Login: one owner password, sessions, script tokens and recovery
===============================================================

Bublex is a single-user tool. On the computer it runs on it needs no login (the request guard keeps other
web pages out). As soon as it can be reached from somewhere else, it must ask who is there. This module
holds everything about that; ``app/middleware/request_guard.py`` enforces it for every request and
``app/api/auth.py`` is the API.

When a login is required (``required_for``)
-------------------------------------------
* ``BUBLEX_LOGIN=required``: always (a container image sets this).
* The switch **Require login** in Settings -> Security is on.
* The request does not come from this computer: the peer address is not loopback, or a proxy header
  (``X-Forwarded-*``, ``Forwarded``, ``X-Real-IP``) is present, or the ``Host`` name is not a local one.
  This rule needs no setting, so an install that is opened to the network by accident is not open.
* ``BUBLEX_LOGIN=off`` switches all of it off (for people with their own access control in front, and for
  the tests). It is logged as a warning at start.

Where it is stored
------------------
In its own small SQLite file, ``~/.bublex/auth.db`` (``BUBLEX_AUTH_DB`` overrides), readable only by the
user, NOT in ``notes.db``: restoring or importing a notes database must not change who can log in, the
password hash must not travel in notes backups, and the database browser must not show it.

* Password: scrypt (N=2**15, r=8, p=3, 16 byte salt), parameters stored with the hash.
* Session and script tokens: 32 random bytes; only their SHA-256 is stored.
* Recovery codes and the setup code: random, stored as SHA-256, each usable once.
* Second factor (TOTP, RFC 6238, issue #96): the shared secret in base32 (an authenticator app needs the
  plain secret, so it cannot be hashed; the file is readable only by the user). Codes are checked with
  ``pyotp``; a code works once (the last used time step is stored), one step of clock drift either way is
  accepted.
* Nothing here is ever logged except the setup code, which exists so that the owner can read it in the log.

Second factor (optional)
------------------------
Switched on in Settings -> Security with a QR code and one confirmed code. Then the login asks for a
6-digit code after the password: ``POST /api/auth/login`` with the right password answers ``401`` with
``code: second_factor_required`` and a short-lived login ticket; ``POST /api/auth/login/code`` with the
ticket and the code starts the session. Wrong codes count as wrong tries for the slow-down, and a right
password alone never clears earlier wrong tries. Script tokens, the local helper token, the calendar feed
token and the MCP token are not affected: they are checked as before.

Recovery without e-mail (Bublex is an offline tool)
---------------------------------------------------
1. A recovery code (shown once when the password is set) plus a new password. It also removes the second
   factor (the usual reason to need it is a lost phone).
2. ``./scripts/bublex.sh reset-password`` (``python -m app.auth_cli reset-password``) on the computer or in
   the container: removes the password, the second factor and every session and prints a new setup code.
3. A file named ``RESET_PASSWORD`` in the data folder: the same reset at the next start or login attempt.
   For a NAS without a shell.
All three need access to the machine or a secret only the owner has. That is honest: whoever can do 2 or 3
can read ``notes.db`` anyway. The login protects the network path, not the disk.
"""
from __future__ import annotations

import base64
import hashlib
import hmac
import ipaddress
import logging
import os
import secrets
import sqlite3
import sys
import threading
import time
import unicodedata
from pathlib import Path
from typing import Any, Callable, Dict, List, Optional, Tuple

from cryptography.exceptions import InvalidKey
from cryptography.hazmat.primitives.kdf.scrypt import Scrypt

from app import branding

logger = logging.getLogger(__name__)

COOKIE_NAME = "bublex_session"
SESSION_IDLE_SECONDS = 30 * 86400      # a session ends 30 days after its last use ...
SESSION_MAX_SECONDS = 180 * 86400      # ... and at the latest 180 days after login
TOUCH_EVERY_SECONDS = 300              # "last used" is written at most every 5 minutes
CACHE_SECONDS = 15                     # how long a checked token is trusted without a new look at the file
MIN_PASSWORD_LENGTH = 12
MAX_PASSWORD_LENGTH = 256
TOKEN_PREFIX = "bbx_"
RECOVERY_CODE_COUNT = 8
SCRYPT_N_LOG2, SCRYPT_R, SCRYPT_P = 15, 8, 3
RESET_FILE_NAME = "RESET_PASSWORD"
FORWARD_HEADERS = ("x-forwarded-for", "x-forwarded-host", "x-forwarded-proto", "forwarded", "x-real-ip")
LOCAL_HOSTNAMES = frozenset({"localhost", "127.0.0.1", "::1"})
# Reachable without a login while one is required: the health check and the calls the login page itself needs.
PUBLIC_PATHS = frozenset({"/health", "/api/auth/status", "/api/auth/login", "/api/auth/login/code", "/api/auth/setup", "/api/auth/recover", "/api/auth/logout"})
FEED_PATH = "/api/calendar/feed.ics"


class AuthError(Exception):
    """A request that cannot be done; the message is safe to show to the user."""


# --------------------------------------------------------------------------- storage

_SCHEMA = """
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS sessions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    kind TEXT NOT NULL,                 -- 'session' (browser) or 'token' (script)
    token_hash TEXT NOT NULL UNIQUE,
    name TEXT,
    created_at REAL NOT NULL,
    last_seen_at REAL NOT NULL,
    expires_at REAL,                    -- NULL: a script token, valid until deleted
    user_agent TEXT,
    ip TEXT
);
CREATE TABLE IF NOT EXISTS recovery_codes (id INTEGER PRIMARY KEY AUTOINCREMENT, code_hash TEXT NOT NULL UNIQUE, used_at REAL);
"""
_ready: set = set()
_lock = threading.Lock()
_cache: Dict[str, Tuple[float, Dict[str, Any]]] = {}      # token hash -> (checked at, row)
_switch_cache: Optional[Tuple[float, bool]] = None
_now: Callable[[], float] = time.time                      # replaced by the tests


def db_path() -> Path:
    custom = branding.env("AUTH_DB")
    return Path(os.path.expanduser(custom)) if custom else branding.data_path("auth.db")


def _private(path: Path) -> None:
    if os.name == "posix":
        try:
            os.chmod(path, 0o600 if path.is_file() else 0o700)
        except OSError:
            pass


def _connect() -> sqlite3.Connection:
    path = db_path()
    key = str(path)
    if key not in _ready or not path.exists():
        with _lock:
            path.parent.mkdir(parents=True, exist_ok=True)
            conn = sqlite3.connect(key, timeout=5)
            try:
                conn.executescript(_SCHEMA)
                conn.commit()
            finally:
                conn.close()
            _private(path)
            _ready.add(key)
    conn = sqlite3.connect(key, timeout=5)
    conn.row_factory = sqlite3.Row
    return conn


def _get(key: str) -> Optional[str]:
    if not db_path().exists():           # nothing was ever set: do not create the file just to read it
        return None
    conn = _connect()
    try:
        row = conn.execute("SELECT value FROM settings WHERE key = ?", (key,)).fetchone()
        return row["value"] if row else None
    finally:
        conn.close()


def _set(key: str, value: Optional[str]) -> None:
    conn = _connect()
    try:
        with conn:
            if value is None:
                conn.execute("DELETE FROM settings WHERE key = ?", (key,))
            else:
                conn.execute("INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", (key, value))
    finally:
        conn.close()


def forget_cache() -> None:
    """Drop what is remembered in this process (after any change, and in the tests)."""
    global _switch_cache
    _cache.clear()
    _switch_cache = None


def _sha(value: str) -> str:
    return hashlib.sha256(value.encode("utf-8")).hexdigest()


def _same(a: str, b: str) -> bool:
    return hmac.compare_digest(a.encode("utf-8"), b.encode("utf-8"))


# --------------------------------------------------------------------------- when is a login required

def env_mode() -> str:
    """``required``, ``off`` or ``auto`` (``BUBLEX_LOGIN``)."""
    value = (branding.env("LOGIN", "") or "").strip().lower()
    if value in ("required", "on", "1", "true", "yes"):
        return "required"
    if value in ("off", "0", "false", "no"):
        return "off"
    return "auto"


def is_loopback(host: Optional[str]) -> bool:
    """Is this peer address this computer? Anything that is not clearly loopback counts as remote."""
    if not host:
        return False
    try:
        address = ipaddress.ip_address(host.strip("[]"))
    except ValueError:
        return False
    mapped = getattr(address, "ipv4_mapped", None)
    return bool((mapped or address).is_loopback)


_proxies_cache: Tuple[str, list] = ("", [])


def trusted_proxies() -> list:
    """Networks from ``BUBLEX_TRUSTED_PROXIES`` (comma separated addresses or ranges such as ``172.31.250.2`` or ``10.0.0.0/8``).

    Only a proxy listed here is believed when it says who the browser is. Entries that are not an address are ignored with a warning."""
    global _proxies_cache
    raw = (branding.env("TRUSTED_PROXIES", "") or "").strip()
    if raw == _proxies_cache[0]:
        return _proxies_cache[1]
    networks = []
    for item in raw.split(","):
        item = item.strip()
        if not item:
            continue
        try:
            networks.append(ipaddress.ip_network(item, strict=False))
        except ValueError:
            logger.warning("BUBLEX_TRUSTED_PROXIES: %r is not an address or range; ignored.", item)
    _proxies_cache = (raw, networks)
    return networks


def _address(value: Optional[str]):
    try:
        address = ipaddress.ip_address((value or "").strip().strip("[]"))
    except ValueError:
        return None
    return getattr(address, "ipv4_mapped", None) or address


def is_trusted_proxy(host: Optional[str]) -> bool:
    address = _address(host)
    return address is not None and any(address in network for network in trusted_proxies())


def client_address(peer: Optional[str], headers: Any) -> Optional[str]:
    """The address of the browser, for the slow-down of wrong tries and the session list.

    Normally the peer of the connection. Behind a proxy that would be the proxy for everybody, so one person's
    wrong tries would slow down all. When the peer is listed in ``BUBLEX_TRUSTED_PROXIES`` the address comes from
    ``X-Forwarded-For``: the last entry that is not itself a trusted proxy, which is the one our proxy wrote.
    Entries further left come from the client and are never believed. Without a usable entry the peer is kept."""
    if not is_trusted_proxy(peer):
        return peer
    entries = [item.strip() for item in (headers.get("x-forwarded-for") or "").split(",") if item.strip()]
    for entry in reversed(entries):
        address = _address(entry)
        if address is None:
            break   # not an address: stop, never skip over it to something the client wrote
        if not any(address in network for network in trusted_proxies()):
            return str(address)
    return peer


def _host_name(host_header: Optional[str]) -> str:
    value = (host_header or "").strip().lower()
    if value.startswith("["):                      # [::1]:8000
        return value[1:].split("]", 1)[0]
    return value.rsplit(":", 1)[0] if value.count(":") == 1 else value


def is_remote(client_host: Optional[str], headers: Any) -> bool:
    """Does this request come from somewhere else than this computer (see the module docstring)?"""
    if not is_loopback(client_host):
        return True
    if any(headers.get(name) for name in FORWARD_HEADERS):
        return True
    return _host_name(headers.get("host")) not in LOCAL_HOSTNAMES


def switch_on() -> bool:
    """The switch *Require login* (Settings -> Security). Remembered for a moment; changes here take effect at once."""
    global _switch_cache
    now = time.monotonic()
    if _switch_cache is not None and now - _switch_cache[0] < 2:
        return _switch_cache[1]
    value = _get("login_switch") == "1"
    _switch_cache = (now, value)
    return value


def required_for(client_host: Optional[str], headers: Any) -> Tuple[bool, Optional[str]]:
    """(login required?, why): ``env``, ``switch`` or ``remote``."""
    mode = env_mode()
    if mode == "off":
        return False, None
    if mode == "required":
        return True, "env"
    if switch_on():
        return True, "switch"
    if is_remote(client_host, headers):
        return True, "remote"
    return False, None


def is_public(path: str) -> bool:
    return path in PUBLIC_PATHS


# --------------------------------------------------------------------------- password

def _normalise(password: Any) -> bytes:
    if not isinstance(password, str):
        raise AuthError("A password is required.")
    return unicodedata.normalize("NFKC", password).encode("utf-8")


def validate_password(password: Any) -> None:
    if not isinstance(password, str) or len(password) < MIN_PASSWORD_LENGTH:
        raise AuthError(f"The password needs at least {MIN_PASSWORD_LENGTH} characters.")
    if len(password) > MAX_PASSWORD_LENGTH:
        raise AuthError(f"The password can have at most {MAX_PASSWORD_LENGTH} characters.")


def hash_password(password: str) -> str:
    salt = os.urandom(16)
    key = Scrypt(salt=salt, length=32, n=2 ** SCRYPT_N_LOG2, r=SCRYPT_R, p=SCRYPT_P).derive(_normalise(password))
    return "scrypt${}${}${}${}${}".format(SCRYPT_N_LOG2, SCRYPT_R, SCRYPT_P, base64.b64encode(salt).decode(), base64.b64encode(key).decode())


def verify_hash(password: Any, stored: Optional[str]) -> bool:
    try:
        scheme, n_log2, r, p, salt, key = (stored or "").split("$")
        if scheme != "scrypt" or not (10 <= int(n_log2) <= 20 and 1 <= int(r) <= 16 and 1 <= int(p) <= 16):
            return False
        Scrypt(salt=base64.b64decode(salt), length=32, n=2 ** int(n_log2), r=int(r), p=int(p)).verify(_normalise(password), base64.b64decode(key))
        return True
    except (InvalidKey, AuthError, ValueError, TypeError):
        return False


def password_set() -> bool:
    return bool(_get("password_hash"))


def verify_password(password: Any) -> bool:
    return verify_hash(password, _get("password_hash"))


def set_password(password: str, keep_token: Optional[str] = None) -> None:
    """Store a new password. Every browser session except ``keep_token`` ends; script tokens stay."""
    validate_password(password)
    hashed = hash_password(password)
    conn = _connect()
    try:
        with conn:
            for key, value in (("password_hash", hashed), ("password_set_at", str(_now()))):
                conn.execute("INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", (key, value))
            conn.execute("DELETE FROM settings WHERE key = 'setup_code_hash'")
            conn.execute("DELETE FROM sessions WHERE kind = 'session' AND token_hash != ?", (_sha(keep_token) if keep_token else "",))
    finally:
        conn.close()
    _setup_file().unlink(missing_ok=True)
    forget_cache()
    ensure_local_token()


def set_switch(enabled: bool) -> None:
    if enabled and not password_set():
        raise AuthError("Set a password first.")
    _set("login_switch", "1" if enabled else "0")
    forget_cache()
    if enabled:
        ensure_local_token()


# --------------------------------------------------------------------------- sessions and script tokens

def _create(kind: str, name: Optional[str], lifetime: Optional[float], user_agent: Optional[str], ip: Optional[str]) -> str:
    token = (TOKEN_PREFIX if kind == "token" else "") + secrets.token_urlsafe(32)
    now = _now()
    conn = _connect()
    try:
        with conn:
            conn.execute(
                "INSERT INTO sessions (kind, token_hash, name, created_at, last_seen_at, expires_at, user_agent, ip) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
                (kind, _sha(token), (name or "")[:80] or None, now, now, (now + lifetime) if lifetime else None, (user_agent or "")[:200] or None, (ip or "")[:64] or None),
            )
    finally:
        conn.close()
    return token


def create_session(user_agent: Optional[str] = None, ip: Optional[str] = None) -> str:
    return _create("session", None, SESSION_MAX_SECONDS, user_agent, ip)


def create_api_token(name: str) -> str:
    name = (name or "").strip()
    if not name:
        raise AuthError("Give the token a name, so you know later what uses it.")
    return _create("token", name, None, None, None)


def check_token(token: Optional[str]) -> Optional[Dict[str, Any]]:
    """The session or script token row for a presented token, or None (unknown, expired, idle too long)."""
    if not token or len(token) > 200:
        return None
    hashed = _sha(token)
    now = _now()
    cached = _cache.get(hashed)
    if cached and time.monotonic() - cached[0] < CACHE_SECONDS:
        row = cached[1]
    else:
        if not db_path().exists():
            return None
        conn = _connect()
        try:
            found = conn.execute("SELECT * FROM sessions WHERE token_hash = ?", (hashed,)).fetchone()
            row = dict(found) if found else None
            if row and row["kind"] == "session" and (now > (row["expires_at"] or 0) or now - row["last_seen_at"] > SESSION_IDLE_SECONDS):
                with conn:
                    conn.execute("DELETE FROM sessions WHERE id = ?", (row["id"],))
                row = None
            if row and now - row["last_seen_at"] > TOUCH_EVERY_SECONDS:
                with conn:
                    conn.execute("UPDATE sessions SET last_seen_at = ? WHERE id = ?", (now, row["id"]))
                row["last_seen_at"] = now
        finally:
            conn.close()
        if row is None:
            _cache.pop(hashed, None)
            return None
        if len(_cache) > 500:
            _cache.clear()
        _cache[hashed] = (time.monotonic(), row)
    if row["kind"] == "session" and now > (row["expires_at"] or 0):
        return None
    return row


def list_sessions(kind: str, current_token: Optional[str] = None) -> List[Dict[str, Any]]:
    if not db_path().exists():
        return []
    current = _sha(current_token) if current_token else None
    conn = _connect()
    try:
        rows = conn.execute("SELECT * FROM sessions WHERE kind = ? ORDER BY last_seen_at DESC", (kind,)).fetchall()
    finally:
        conn.close()
    return [
        {"id": r["id"], "name": r["name"], "created_at": r["created_at"], "last_seen_at": r["last_seen_at"], "expires_at": r["expires_at"],
         "user_agent": r["user_agent"], "ip": r["ip"], "current": r["token_hash"] == current}
        for r in rows
    ]


def delete_session(row_id: int, kind: str) -> bool:
    conn = _connect()
    try:
        with conn:
            done = conn.execute("DELETE FROM sessions WHERE id = ? AND kind = ?", (row_id, kind)).rowcount
    finally:
        conn.close()
    forget_cache()
    return bool(done)


def delete_token_value(token: Optional[str]) -> None:
    """End the session this token belongs to (logout)."""
    if not token or not db_path().exists():
        return
    conn = _connect()
    try:
        with conn:
            conn.execute("DELETE FROM sessions WHERE token_hash = ?", (_sha(token),))
    finally:
        conn.close()
    forget_cache()


def delete_other_sessions(keep_token: Optional[str]) -> int:
    conn = _connect()
    try:
        with conn:
            done = conn.execute("DELETE FROM sessions WHERE kind = 'session' AND token_hash != ?", (_sha(keep_token) if keep_token else "",)).rowcount
    finally:
        conn.close()
    forget_cache()
    return done


# --------------------------------------------------------------------------- the token for helpers on this computer

def _local_token_file() -> Path:
    return db_path().parent / "local-api.token"


def ensure_local_token() -> Optional[str]:
    """A token in a file only this user can read, for ``scripts/bublex.sh`` and other helpers on this computer.

    Whoever can read that file can read ``notes.db`` too, so it gives no new access."""
    path = _local_token_file()
    try:
        value = path.read_text(encoding="utf-8").strip()
        if len(value) >= 40:
            return value
    except OSError:
        pass
    value = "bbl_" + secrets.token_urlsafe(32)
    try:
        path.parent.mkdir(parents=True, exist_ok=True)
        fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
        with os.fdopen(fd, "w", encoding="utf-8") as handle:
            handle.write(value)
        return value
    except OSError as exc:
        logger.warning("Could not write the local helper token (%s); scripts on this computer will be asked to log in.", type(exc).__name__)
        return None


def check_local_token(presented: Optional[str]) -> bool:
    if not presented or not presented.startswith("bbl_"):
        return False
    try:
        expected = _local_token_file().read_text(encoding="utf-8").strip()
    except OSError:
        return False
    return len(expected) >= 40 and _same(presented, expected)


# --------------------------------------------------------------------------- setup code, recovery codes, reset

_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"   # no 0/O/1/I: codes are typed by hand


def _code(groups: int, size: int) -> str:
    return "-".join("".join(secrets.choice(_ALPHABET) for _ in range(size)) for _ in range(groups))


def _clean_code(code: Any) -> str:
    return "".join(ch for ch in str(code or "").upper() if ch.isalnum())


def _setup_file() -> Path:
    return db_path().parent / "setup-code.txt"


def setup_code_path() -> str:
    """Where the setup code file is, as the setup page shows it (in a container: the path inside the container).
    The home folder is written as ``~``: a stranger who opens the page must not read the user name."""
    path = _setup_file()
    from app import container

    if container.in_container():
        return str(path)    # inside a container the home folder is the data folder: the full path says more
    try:
        return "~/" + str(path.relative_to(Path.home()))
    except ValueError:
        return str(path)


def setup_code_command() -> str:
    """The command that prints the setup code on the machine where Bublex runs. Never the code itself: the code
    proves that somebody can reach that machine, so the page that asks for it only says where to look."""
    import shlex

    path = _setup_file()
    from app import container

    if container.in_container():
        return f"{container.engine()} compose exec bublex cat {shlex.quote(str(path))}"
    try:
        return "cat ~/" + shlex.quote(str(path.relative_to(Path.home())))   # no user name in what a stranger may read
    except ValueError:
        return "cat " + shlex.quote(str(path))


def ensure_setup_code(announce: bool = True) -> Optional[str]:
    """The code that allows setting the first password from another computer; None when a password exists.

    It is written to ``setup-code.txt`` next to ``auth.db`` and, once, to the log (``docker logs``)."""
    if password_set():
        return None
    stored = _get("setup_code_hash")
    try:
        existing = _setup_file().read_text(encoding="utf-8").strip()
    except OSError:
        existing = ""
    if stored and existing and _same(_sha(_clean_code(existing)), stored):
        return existing
    code = _code(3, 4)
    _set("setup_code_hash", _sha(_clean_code(code)))
    try:
        fd = os.open(_setup_file(), os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
        with os.fdopen(fd, "w", encoding="utf-8") as handle:
            handle.write(code + "\n")
    except OSError as exc:
        logger.warning("Could not write %s (%s); the setup code is only in this log.", _setup_file(), type(exc).__name__)
    if announce:
        message = f"Bublex has no password yet. Setup code: {code}  (also in {_setup_file()}). Open Bublex and enter it to set the password."
        logger.warning(message)
        # The app log is a file; a container shows what is printed (docker logs), so say it there as well.
        print(message, file=sys.stderr, flush=True)
    return code


def verify_setup_code(code: Any) -> bool:
    stored = _get("setup_code_hash")
    return bool(stored) and _same(_sha(_clean_code(code)), stored)


def new_recovery_codes() -> List[str]:
    """Replace all recovery codes; the plain codes are returned once and never again."""
    codes = [_code(2, 5) for _ in range(RECOVERY_CODE_COUNT)]
    conn = _connect()
    try:
        with conn:
            conn.execute("DELETE FROM recovery_codes")
            conn.executemany("INSERT INTO recovery_codes (code_hash) VALUES (?)", [(_sha(_clean_code(c)),) for c in codes])
    finally:
        conn.close()
    return codes


def recovery_codes_left() -> int:
    if not db_path().exists():
        return 0
    conn = _connect()
    try:
        return conn.execute("SELECT COUNT(*) FROM recovery_codes WHERE used_at IS NULL").fetchone()[0]
    finally:
        conn.close()


def use_recovery_code(code: Any) -> bool:
    cleaned = _clean_code(code)
    if len(cleaned) != 10 or not db_path().exists():
        return False
    conn = _connect()
    try:
        with conn:
            done = conn.execute("UPDATE recovery_codes SET used_at = ? WHERE code_hash = ? AND used_at IS NULL", (_now(), _sha(cleaned))).rowcount
    finally:
        conn.close()
    return bool(done)


def reset() -> str:
    """Remove the password, the second factor, every session, script token and recovery code; returns the new setup code.

    The switch *Require login* stays as it is: after a reset Bublex asks for the setup code, it is not open."""
    conn = _connect()
    try:
        with conn:
            conn.execute("DELETE FROM settings WHERE key IN ('password_hash', 'password_set_at', 'setup_code_hash')")
            conn.execute(f"DELETE FROM settings WHERE key IN ({','.join('?' for _ in TOTP_KEYS)})", TOTP_KEYS)
            conn.execute("DELETE FROM sessions")
            conn.execute("DELETE FROM recovery_codes")
    finally:
        conn.close()
    _setup_file().unlink(missing_ok=True)
    forget_cache()
    forget_login_tickets()
    return ensure_setup_code(announce=False) or ""


def reset_file() -> Path:
    from app import config

    return Path(config.DATA_DIR) / RESET_FILE_NAME


def apply_reset_file() -> bool:
    """Do the reset when ``RESET_PASSWORD`` lies in the data folder. The file is removed first: if that fails
    nothing is reset (otherwise every request would reset again)."""
    path = reset_file()
    try:
        if not path.exists():
            return False
        path.unlink()
    except OSError as exc:
        logger.error("Found %s but could not remove it (%s); the password was NOT reset.", path, type(exc).__name__)
        return False
    code = reset()
    message = f"Password reset by the file {path}. Every session ended. New setup code: {code}  (also in {_setup_file()})."
    logger.warning(message)
    print(message, file=sys.stderr, flush=True)
    return True


# --------------------------------------------------------------------------- second factor (TOTP)

TOTP_KEYS = ("totp_secret", "totp_enabled_at", "totp_last_step", "totp_pending", "totp_pending_at")
TOTP_ISSUER = "Bublex"
TOTP_ACCOUNT = "owner"                  # no user or host name: it is shown in the authenticator app only
TOTP_PENDING_SECONDS = 15 * 60          # the QR code of Settings -> Security is valid this long
TOTP_STEP = 30
LOGIN_TICKET_SECONDS = 5 * 60           # between the password and the code
LOGIN_TICKET_TRIES = 5                  # wrong codes per ticket; then the password is asked again
_tickets_lock = threading.Lock()


def _totp(secret: str):
    import pyotp

    return pyotp.TOTP(secret, interval=TOTP_STEP)


def _clean_totp(code: Any) -> str:
    return "".join(ch for ch in str(code or "") if ch.isdigit())


def totp_enabled() -> bool:
    return bool(_get("totp_secret"))


def totp_enabled_at() -> Optional[float]:
    value = _get("totp_enabled_at")
    try:
        return float(value) if value else None
    except ValueError:
        return None


def _matching_step(secret: str, code: Any) -> Optional[int]:
    """The time step whose code is ``code`` (now, or one step before or after for clock drift), else None."""
    cleaned = _clean_totp(code)
    if len(cleaned) != 6:
        return None
    totp = _totp(secret)
    current = int(_now() // TOTP_STEP)
    for step in (current, current - 1, current + 1):
        if _same(cleaned, totp.generate_otp(step)):
            return step
    return None


def start_totp() -> Dict[str, str]:
    """A new secret for Settings -> Security: the QR code and the key to type in. Nothing changes for the login
    until ``confirm_totp`` gets a right code from the app. Starting again replaces an unconfirmed secret."""
    import pyotp
    import segno

    if not password_set():
        raise AuthError("Set a password first.")
    secret = pyotp.random_base32()          # 160 bits, as RFC 4226 recommends
    uri = _totp(secret).provisioning_uri(name=TOTP_ACCOUNT, issuer_name=TOTP_ISSUER)
    conn = _connect()
    try:
        with conn:
            for key, value in (("totp_pending", secret), ("totp_pending_at", str(_now()))):
                conn.execute("INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", (key, value))
    finally:
        conn.close()
    qr = segno.make(uri, error="m").svg_data_uri(scale=6, border=2, dark="#111111", light="#ffffff")
    return {"secret": secret, "otpauth_uri": uri, "qr_svg": qr}


def confirm_totp(code: Any) -> bool:
    """Switch the second factor on when ``code`` matches the secret of ``start_totp``. False: wrong or expired."""
    pending = _get("totp_pending")
    try:
        started = float(_get("totp_pending_at") or 0)
    except ValueError:
        started = 0
    if not pending or _now() - started > TOTP_PENDING_SECONDS:
        return False
    step = _matching_step(pending, code)
    if step is None:
        return False
    conn = _connect()
    try:
        with conn:
            for key, value in (("totp_secret", pending), ("totp_enabled_at", str(_now())), ("totp_last_step", str(step))):
                conn.execute("INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", (key, value))
            conn.execute("DELETE FROM settings WHERE key IN ('totp_pending', 'totp_pending_at')")
    finally:
        conn.close()
    forget_login_tickets()
    return True


def disable_totp() -> bool:
    """Remove the second factor (and an unconfirmed one). True when one was on."""
    was_on = totp_enabled()
    if db_path().exists():
        conn = _connect()
        try:
            with conn:
                conn.execute(f"DELETE FROM settings WHERE key IN ({','.join('?' for _ in TOTP_KEYS)})", TOTP_KEYS)
        finally:
            conn.close()
    forget_login_tickets()
    return was_on


def verify_totp(code: Any) -> bool:
    """A right code of the second factor. Each code works once: the step used is stored, older ones are refused."""
    secret = _get("totp_secret")
    if not secret:
        return False
    step = _matching_step(secret, code)
    if step is None:
        return False
    with _tickets_lock:          # not ``_lock``: ``_connect`` may take that one
        try:
            last = int(_get("totp_last_step") or -1)
        except ValueError:
            last = -1
        if step <= last:
            return False
        _set("totp_last_step", str(step))
    return True


class _Ticket:
    __slots__ = ("expires", "ip", "tries")

    def __init__(self, expires: float, ip: Optional[str]) -> None:
        self.expires, self.ip, self.tries = expires, ip, 0


_tickets: Dict[str, _Ticket] = {}


def new_login_ticket(ip: Optional[str]) -> str:
    """After the right password, while the second factor is on: proves the password step for a few minutes.
    Kept in memory only (a restart asks for the password again); only its SHA-256 is kept."""
    ticket = secrets.token_urlsafe(32)
    now = _now()
    with _tickets_lock:
        for key in [k for k, t in _tickets.items() if t.expires < now]:
            del _tickets[key]
        if len(_tickets) > 1000:
            _tickets.clear()
        _tickets[_sha(ticket)] = _Ticket(now + LOGIN_TICKET_SECONDS, ip)
    return ticket


def login_ticket_valid(ticket: Optional[str], ip: Optional[str]) -> bool:
    if not ticket or len(ticket) > 200:
        return False
    with _tickets_lock:
        found = _tickets.get(_sha(ticket))
        if found is None or found.expires < _now() or found.ip != ip:
            return False
    return True


def login_ticket_failed(ticket: Optional[str]) -> None:
    """A wrong code with this ticket; after ``LOGIN_TICKET_TRIES`` the ticket ends and the password is asked again."""
    if not ticket:
        return
    with _tickets_lock:
        found = _tickets.get(_sha(ticket))
        if found is not None:
            found.tries += 1
            if found.tries >= LOGIN_TICKET_TRIES:
                del _tickets[_sha(ticket)]


def spend_login_ticket(ticket: Optional[str]) -> None:
    if ticket:
        with _tickets_lock:
            _tickets.pop(_sha(ticket), None)


def forget_login_tickets() -> None:
    with _tickets_lock:
        _tickets.clear()


# --------------------------------------------------------------------------- calendar feed token

def feed_token(create: bool = True) -> Optional[str]:
    """Calendar apps cannot log in, so the subscription address carries its own token."""
    value = _get("feed_token")
    if value or not create:
        return value
    value = secrets.token_urlsafe(24)
    _set("feed_token", value)
    return value


def new_feed_token() -> str:
    value = secrets.token_urlsafe(24)
    _set("feed_token", value)
    return value


def check_feed_token(presented: Optional[str]) -> bool:
    expected = feed_token(create=False)
    return bool(presented) and bool(expected) and _same(presented, expected)


# --------------------------------------------------------------------------- slowing down guessing

class Limiter:
    """Wrong passwords, setup codes and recovery codes slow the next try down; nothing is locked for good.

    Per address: the 5th failure within 15 minutes waits 30 s, each further one doubles (at most 15 minutes).
    All addresses together: more than 30 failures within 15 minutes wait 60 s (guessing from many addresses)."""

    WINDOW = 900
    FREE = 4
    GLOBAL_FREE = 30

    def __init__(self) -> None:
        self._failures: Dict[str, List[float]] = {}
        self._lock = threading.Lock()

    def _recent(self, key: str, now: float) -> List[float]:
        items = [t for t in self._failures.get(key, []) if now - t < self.WINDOW]
        if items:
            self._failures[key] = items
        else:
            self._failures.pop(key, None)
        return items

    def retry_after(self, ip: Optional[str]) -> int:
        """Seconds to wait before the next try from this address (0 = go ahead)."""
        now = _now()
        with self._lock:
            waits = []
            own = self._recent(ip or "?", now)
            if len(own) > self.FREE:
                waits.append(own[-1] + min(30 * 2 ** (len(own) - self.FREE - 1), self.WINDOW) - now)
            everyone = self._recent("*", now)
            if len(everyone) > self.GLOBAL_FREE:
                waits.append(everyone[-1] + 60 - now)
        return max(0, int(max(waits, default=0) + 0.999))

    def failed(self, ip: Optional[str]) -> None:
        now = _now()
        with self._lock:
            for key in (ip or "?", "*"):
                self._failures.setdefault(key, []).append(now)
                if len(self._failures[key]) > 200:
                    del self._failures[key][:-200]
            if len(self._failures) > 5000:           # a flood of addresses must not eat the memory
                self._failures = {"*": self._failures.get("*", [])}

    def succeeded(self, ip: Optional[str]) -> None:
        with self._lock:
            self._failures.pop(ip or "?", None)

    def clear(self) -> None:
        with self._lock:
            self._failures.clear()


limiter = Limiter()


# --------------------------------------------------------------------------- one request

def cookie_token(cookie_header: Optional[str]) -> Optional[str]:
    for part in (cookie_header or "").split(";"):
        name, _, value = part.strip().partition("=")
        if name == COOKIE_NAME and value:
            return value
    return None


def bearer(authorization: Optional[str]) -> Optional[str]:
    scheme, _, value = (authorization or "").strip().partition(" ")
    return value.strip() or None if scheme.lower() == "bearer" else None


def request_authenticated(cookie_header: Optional[str], authorization: Optional[str]) -> bool:
    """Does this request carry a valid browser session, script token or local helper token?"""
    presented = bearer(authorization)
    if presented:
        if check_local_token(presented):
            return True
        row = check_token(presented)
        return bool(row) and row["kind"] == "token"       # a session token only counts as the cookie
    row = check_token(cookie_token(cookie_header))
    return bool(row) and row["kind"] == "session"


def startup() -> None:
    """Called once when the backend starts: the reset file, the helper token, and what the log should say."""
    mode = env_mode()
    if mode == "off":
        logger.warning("BUBLEX_LOGIN=off: Bublex never asks for a login, also for requests from other computers. Only use this behind your own access control.")
        return
    try:
        apply_reset_file()
        if mode == "required" or password_set():
            ensure_local_token()
        if mode == "required" and not password_set():
            ensure_setup_code()
    except Exception:  # noqa: BLE001 - the app must start; requests then fail closed in the request guard
        logger.exception("Login storage is not usable (%s)", db_path())
