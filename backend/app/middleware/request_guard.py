"""
Request guard (BL-001)
======================

Protects the local API against web pages the user happens to visit. Any page can make the browser send
requests to ``http://localhost:8000`` (``fetch``, forms, ``text/plain`` POSTs that need no CORS
preflight), so the backend checks every request itself. Rules, in this order:

1. **Host allowlist** (all routes, ``403``): the ``Host`` header must be ``localhost``, ``127.0.0.1``,
   ``[::1]`` or listed in ``BUBLEX_ALLOWED_HOSTS`` (comma separated). Stops DNS rebinding, where an
   attacker's domain is pointed at 127.0.0.1 so the browser treats the API as same-origin.
   ``BUBLEX_ALLOWED_HOSTS=*`` accepts every name, but only while ``BUBLEX_LOGIN=required`` (``any_host``).
2. **Origin allowlist** (``403``): a request that carries an ``Origin`` header must come from an allowed
   origin when it changes data (any method except GET, HEAD, OPTIONS), when it goes to ``/mcp`` or when
   it reads ``/api/mcp-settings`` (the token). Allowed: ``CORS_ORIGINS`` from ``config.py``,
   ``http(s)://localhost|127.0.0.1|[::1]`` on the frontend/backend ports (5173, 3000, 4173, 8000 plus
   ``FRONTEND_PORT``/``BACKEND_PORT``), the origin that matches the request's own ``Host`` and any
   host listed in ``BUBLEX_ALLOWED_HOSTS``. Requests without ``Origin`` (curl, scripts, MCP clients)
   are not browser cross-site requests and pass. This needs no token for the UI.
3. **/mcp only**: ``Authorization: Bearer <token>`` (``401`` + ``WWW-Authenticate: Bearer`` + a JSON-RPC
   style error body) unless the feature flag ``mcp_token_required`` is off, then ``POST`` must have
   ``Content-Type: application/json`` (``415``). CORS preflights (``OPTIONS``) are left to the CORS layer.
4. **Login** (``401`` + ``{"code": "login_required"}``), only when one is required for this request
   (``services/auth_service.required_for``: the switch in Settings, ``BUBLEX_LOGIN=required``, or a request that
   does not come from this computer). Then every route needs a browser session (cookie), a script token or
   the local helper token (``Authorization: Bearer``), except the health check, the few ``/api/auth`` calls the
   login page needs, the files of the web interface (they are the login page) and the calendar feed, which
   takes its own ``?token=``. ``/mcp`` keeps its MCP token; with ``mcp_token_required`` switched off it needs a
   script token instead, so it is never open while a login is required. If the login storage cannot be read
   the answer is ``503``: fail closed.
5. Every response gets ``X-Content-Type-Options: nosniff`` unless a route already set it.

The token is never logged. This is a pure ASGI middleware (no body is read here).
"""
from __future__ import annotations

import json
import logging
import os
from typing import Optional, Set
from urllib.parse import parse_qs, urlsplit

from starlette.concurrency import run_in_threadpool
from starlette.datastructures import Headers
from starlette.types import ASGIApp, Message, Receive, Scope, Send

from app.config import CORS_ORIGINS
from app import branding

logger = logging.getLogger(__name__)

LOCAL_HOSTNAMES = frozenset({"localhost", "127.0.0.1", "::1"})
DEFAULT_PORTS = (5173, 3000, 4173, 8000)  # Vite dev, alternative dev, Vite preview, backend
SAFE_METHODS = frozenset({"GET", "HEAD", "OPTIONS"})
MCP_PATH = "/mcp"
MCP_SETTINGS_PATH = "/api/mcp-settings"
JSON_RPC_UNAUTHORIZED = -32001


def _hostname(value: str) -> Optional[str]:
    """Lower-case host name of a Host header or origin (no port, no IPv6 brackets), or None."""
    try:
        host = urlsplit("//" + value).hostname
    except ValueError:
        return None
    return host.rstrip(".") if host else None


def extra_hosts() -> Set[str]:
    """Hosts added with ``BUBLEX_ALLOWED_HOSTS`` (comma separated, ports ignored)."""
    result = set()
    for item in branding.env("ALLOWED_HOSTS", "").split(","):
        item = item.strip().lower()
        if item and item != "*":
            name = _hostname(item)
            if name:
                result.add(name)
    return result


_warned_any_host = False


def any_host() -> bool:
    """``BUBLEX_ALLOWED_HOSTS=*``: accept every Host name. Honoured only with ``BUBLEX_LOGIN=required``.

    The Host check exists because a local Bublex has no login: without it any web page could reach the API by
    DNS rebinding. With a login forced by the installation every request needs a session or token, which a
    rebinding page does not have (cookies belong to the real host name), so the name no longer has to be known
    in advance. A container cannot know under which name or address it will be reached; the image sets both.
    Without the forced login the ``*`` is ignored."""
    global _warned_any_host
    if "*" not in [item.strip() for item in branding.env("ALLOWED_HOSTS", "").split(",")]:
        return False
    from app.services import auth_service

    if auth_service.env_mode() == "required":
        return True
    if not _warned_any_host:
        _warned_any_host = True
        logger.warning("BUBLEX_ALLOWED_HOSTS=* is ignored: it needs BUBLEX_LOGIN=required. List the host names instead.")
    return False


def allowed_hostnames() -> Set[str]:
    return set(LOCAL_HOSTNAMES) | extra_hosts()


def host_allowed(host_header: Optional[str]) -> bool:
    if not host_header:
        return False
    name = _hostname(host_header.strip().lower())
    return bool(name) and (name in allowed_hostnames() or any_host())


def _configured_ports() -> Set[int]:
    ports = set(DEFAULT_PORTS)
    for name in ("FRONTEND_PORT", "BACKEND_PORT"):
        raw = os.getenv(name, "").strip()
        if raw.isdigit():
            ports.add(int(raw))
    return ports


def origin_allowed(origin: str, host_header: Optional[str] = None) -> bool:
    """Is ``origin`` one of ours? ``Origin: null`` (sandboxed frames, file://) is not."""
    origin = origin.strip().rstrip("/").lower()
    if origin in {o.rstrip("/").lower() for o in CORS_ORIGINS}:
        return True
    try:
        parts = urlsplit(origin)
        port = parts.port
    except ValueError:
        return False
    if parts.scheme not in ("http", "https") or not parts.hostname or parts.path or parts.query or parts.fragment:
        return False
    name = parts.hostname.rstrip(".")
    if name in extra_hosts():
        return True  # explicitly trusted host, any port
    local = name in LOCAL_HOSTNAMES
    if not local and not any_host():
        return False
    if port is None:
        port = 443 if parts.scheme == "https" else 80
    if local and port in _configured_ports():
        return True
    # With every Host name accepted, only the page's own origin is ours (below): never another site.
    # Same origin as the request's own Host (for example the backend on a custom port).
    if host_header:
        try:
            host_parts = urlsplit("//" + host_header.strip().lower())
            return host_parts.hostname == name and (host_parts.port or port) == port
        except ValueError:
            return False
    return False


def _apply_forwarded_scheme(scope: Scope, headers: Headers) -> None:
    """Behind a trusted proxy that did the HTTPS: treat the request as https.

    The proxy talks plain HTTP to Bublex, so without this every address Bublex builds itself (the redirect that adds or
    removes a trailing slash, links in answers) would say ``http://`` and the browser would leave HTTPS. Only a
    proxy listed in ``BUBLEX_TRUSTED_PROXIES`` is believed; from anyone else the header changes nothing."""
    if scope.get("scheme") not in ("http", "ws"):
        return
    proto = (headers.get("x-forwarded-proto") or "").split(",")[0].strip().lower()
    if proto != "https":
        return
    client = scope.get("client")
    try:
        from app.services import auth_service

        if client and auth_service.is_trusted_proxy(client[0]):
            scope["scheme"] = "https" if scope["scheme"] == "http" else "wss"
    except Exception:  # noqa: BLE001 - a wrong setting must not stop requests
        return


def _json_response(status: int, body: dict, headers: Optional[dict] = None):
    raw = json.dumps(body).encode("utf-8")
    all_headers = [(b"content-type", b"application/json"), (b"content-length", str(len(raw)).encode()), (b"x-content-type-options", b"nosniff")]
    for key, value in (headers or {}).items():
        all_headers.append((key.lower().encode(), value.encode()))

    async def respond(send: Send) -> None:
        await send({"type": "http.response.start", "status": status, "headers": all_headers})
        await send({"type": "http.response.body", "body": raw})

    return respond


def _token_state(authorization: Optional[str]) -> str:
    """``off`` (flag off), ``ok``, ``missing`` or ``invalid``. Runs in a worker thread (SQLite)."""
    from app import features
    from app.database import SessionLocal
    from app.services import mcp_token

    db = SessionLocal()
    try:
        try:
            required = features.is_enabled(db, "mcp_token_required")
        except Exception:  # noqa: BLE001 - fail closed
            db.rollback()
            required = True
        if not required:
            return "off"
        presented = mcp_token.bearer_from_header(authorization)
        if presented is None:
            return "missing"
        return "ok" if mcp_token.verify_token(db, presented) else "invalid"
    finally:
        db.close()


class RequestGuardMiddleware:
    """See the module docstring."""

    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] not in ("http", "websocket"):
            await self.app(scope, receive, send)
            return
        headers = Headers(scope=scope)
        method = scope.get("method", "GET").upper()
        path = scope.get("path", "")
        is_mcp = path.rstrip("/") == MCP_PATH
        _apply_forwarded_scheme(scope, headers)

        host = headers.get("host")
        if not host_allowed(host):
            logger.warning("Rejected request with Host %r (%s %s)", host, method, path)
            await self._reject(scope, receive, send, 403, {"detail": "Host not allowed. Add it to BUBLEX_ALLOWED_HOSTS to use another host name."})
            return

        origin = headers.get("origin")
        if origin is not None and (method not in SAFE_METHODS or is_mcp or path == MCP_SETTINGS_PATH):
            if not origin_allowed(origin, host):
                logger.warning("Rejected cross-site request: Origin %r (%s %s)", origin, method, path)
                await self._reject(scope, receive, send, 403, {"detail": "Cross-site request blocked: this Origin is not allowed."})
                return

        # Login. A CORS preflight carries no credentials and is answered by the CORS layer.
        login_required = False
        if method != "OPTIONS":
            from app import frontend_static
            from app.services import auth_service

            client = scope.get("client")
            try:
                login_required, _why = auth_service.required_for(client[0] if client else None, headers)
                if login_required and not is_mcp and not auth_service.is_public(path) and not frontend_static.serves(path):
                    allowed = False
                    if path == auth_service.FEED_PATH:
                        presented = parse_qs(scope.get("query_string", b"").decode("latin-1")).get("token", [None])[0]
                        allowed = await run_in_threadpool(auth_service.check_feed_token, presented)
                    if not allowed:
                        allowed = await run_in_threadpool(auth_service.request_authenticated, headers.get("cookie"), headers.get("authorization"))
                    if not allowed:
                        await self._reject(scope, receive, send, 401, {"detail": "Login required.", "code": "login_required"}, {"Cache-Control": "no-store"})
                        return
            except Exception:  # noqa: BLE001 - the login storage is not readable: fail closed
                logger.exception("Could not check the login")
                await self._reject(scope, receive, send, 503, {"detail": "Could not check the login right now. Try again in a few seconds."}, {"Retry-After": "5"})
                return

        if is_mcp and method != "OPTIONS":
            try:
                state = await run_in_threadpool(_token_state, headers.get("authorization"))
                if state == "off" and login_required:
                    # The MCP token is switched off, but a login is required: a script token (or session) instead.
                    from app.services import auth_service

                    ok = await run_in_threadpool(auth_service.request_authenticated, headers.get("cookie"), headers.get("authorization"))
                    state = "ok" if ok else "missing"
            except Exception:  # noqa: BLE001 - for example while a database restore swaps the file: fail closed
                logger.exception("Could not verify the MCP token")
                body = {"jsonrpc": "2.0", "id": None, "error": {"code": -32000, "message": "Could not verify the MCP token right now. Try again in a few seconds."}}
                await self._reject(scope, receive, send, 503, body, {"Retry-After": "5"})
                return
            if state in ("missing", "invalid"):
                what = "needs a bearer token" if state == "missing" else "did not accept this token"
                message = (
                    f"Unauthorized: the Bublex MCP endpoint {what}. Open Bublex > Settings > MCP, copy the token "
                    "and send it as the header 'Authorization: Bearer <token>' (the Claude Code, Claude Desktop and "
                    "Bob snippets on that page already contain it). If you regenerated the token, update your MCP clients."
                )
                body = {"jsonrpc": "2.0", "id": None, "error": {"code": JSON_RPC_UNAUTHORIZED, "message": message}}
                await self._reject(scope, receive, send, 401, body, {"WWW-Authenticate": "Bearer"})
                return
            if method == "POST":
                media_type = headers.get("content-type", "").split(";")[0].strip().lower()
                if media_type != "application/json":
                    body = {"jsonrpc": "2.0", "id": None, "error": {"code": -32600, "message": "Content-Type must be application/json."}}
                    await self._reject(scope, receive, send, 415, body)
                    return

        async def send_with_headers(message: Message) -> None:
            if message["type"] == "http.response.start":
                response_headers = Headers(raw=message.get("headers", []))
                if "x-content-type-options" not in response_headers:
                    message = dict(message)
                    message["headers"] = list(message.get("headers", [])) + [(b"x-content-type-options", b"nosniff")]
            await send(message)

        await self.app(scope, receive, send_with_headers)

    @staticmethod
    async def _reject(scope: Scope, receive: Receive, send: Send, status: int, body: dict, headers: Optional[dict] = None) -> None:
        if scope["type"] == "websocket":
            await send({"type": "websocket.close", "code": 1008})
            return
        await _json_response(status, body, headers)(send)
