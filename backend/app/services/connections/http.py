"""
Outbound calls of the connected tools
=====================================

Every call goes through :func:`call`: https only, to a host the caller names, no redirects (a redirect could carry the
token to another host), a time limit and a size limit. Problems become :class:`ConnectionProblem` with a text for people
that holds neither the token nor the address. Tests replace ``transport``.
"""
from __future__ import annotations

import time
from typing import Any, Dict, Iterable, Optional
from urllib.parse import urlsplit

import httpx

TIMEOUT = httpx.Timeout(30.0, connect=10.0)
MAX_BYTES = 20 * 1024 * 1024
MAX_WAIT = 10  # seconds a "slow down" answer is waited for, once
transport: Optional[httpx.BaseTransport] = None


class ConnectionProblem(ValueError):
    """``kind``: auth (sign in again), forbidden, missing, limit, offline or other."""

    def __init__(self, text: str, kind: str = "other", code: str = "") -> None:
        super().__init__(text)
        self.kind = kind
        self.code = code  # the service's own error code, for callers that react to one


def call(service: str, method: str, url: str, *, hosts: Iterable[str], headers: Optional[Dict[str, str]] = None,
         params: Optional[Dict[str, Any]] = None, json: Any = None, data: Optional[Dict[str, str]] = None,
         accept: Iterable[int] = ()) -> Any:
    """The JSON answer (None when it is empty). ``accept``: error statuses whose body is returned instead of raised."""
    parts = urlsplit(url)
    if parts.scheme != "https" or (parts.hostname or "") not in set(hosts) or parts.username or parts.port not in (None, 443):
        raise ConnectionProblem(f"{service}: this address is not allowed.")
    for attempt in (0, 1):
        try:
            with httpx.Client(timeout=TIMEOUT, follow_redirects=False, transport=transport, trust_env=transport is None) as client:
                with client.stream(method, url, headers=headers, params=params, json=json, data=data) as response:
                    body = b""
                    for chunk in response.iter_bytes():
                        body += chunk
                        if len(body) > MAX_BYTES:
                            raise ConnectionProblem(f"{service} sent too much data.")
        except httpx.HTTPError as exc:
            raise ConnectionProblem(f"{service} cannot be reached ({type(exc).__name__}).", "offline") from None
        wait = _seconds(response.headers.get("retry-after"))
        if response.status_code == 429 and attempt == 0 and wait <= MAX_WAIT:
            time.sleep(wait)
            continue
        break
    status = response.status_code
    if status < 300 or status in set(accept):
        if not body.strip():
            return None
        try:
            return httpx.Response(200, content=body).json()
        except ValueError:
            raise ConnectionProblem(f"{service} sent an answer Bublex does not understand.") from None
    raise _problem(service, status, wait, body)


def _seconds(value: Optional[str]) -> float:
    try:
        return max(0.0, float(value or 1))
    except ValueError:
        return MAX_WAIT + 1


def _problem(service: str, status: int, wait: float, body: bytes) -> ConnectionProblem:
    code = ""
    try:
        error = httpx.Response(200, content=body).json()
        error = error.get("error", error) if isinstance(error, dict) else {}
        details = error.get("details") if isinstance(error, dict) else None
        reason = next((d["reason"] for d in details if isinstance(d, dict) and d.get("reason")), "") if isinstance(details, list) else ""  # Google
        code = str(reason or error.get("code") or error.get("status") or "")[:80] if isinstance(error, dict) else str(error)[:80]
    except ValueError:
        pass
    if status == 401:
        return ConnectionProblem(f"{service} did not accept the sign-in. Sign in again or enter a new token.", "auth", code)
    if status == 403:
        return ConnectionProblem(f"{service} does not allow this for your account. The permission may be missing.", "forbidden", code)
    if status in (404, 410):
        return ConnectionProblem(f"{service} does not find this, or your account may not see it.", "missing", code)
    if status == 429:
        return ConnectionProblem(f"{service} asks to wait. Try again in {int(wait)} seconds.", "limit", code)
    if 300 <= status < 400:
        return ConnectionProblem(f"{service} sent Bublex to another address. Check the address and the sign-in.")
    if status >= 500:
        return ConnectionProblem(f"{service} has a problem right now (error {status}). Try again later.", "offline", code)
    return ConnectionProblem(f"{service} refused the request (error {status}{', ' + code if code else ''}).", "other", code)
