"""
Login API
=========

The rules (when a login is required, what is stored where, how recovery works) are in
``app/services/auth_service.py``; ``app/middleware/request_guard.py`` enforces the login for all other routes.

Open while a login is required (the login page needs them):
    GET  /api/auth/status       what the page has to show: login, first setup, or nothing
    POST /api/auth/setup        first password, with the setup code            {setup_code, password}
    POST /api/auth/login        {password} -> session cookie
    POST /api/auth/recover      new password with a recovery code              {recovery_code, password}
    POST /api/auth/logout       ends this session

Like every other route (behind the login when one is required):
    POST   /api/auth/password            set the first password, or change it  {current_password?, password}
    PUT    /api/auth/require-login       the switch                           {enabled, password}
    POST   /api/auth/recovery-codes      new recovery codes                    {password}
    GET    /api/auth/sessions            browser sessions; DELETE /{id}; POST /api/auth/sessions/end-others
    GET    /api/auth/tokens              script tokens; POST {name, password}; DELETE /{id}
    POST   /api/auth/feed-token          new calendar feed token               {password}

Every step that gives more access than the caller already has (switch, tokens, codes) asks for the password
again. Passwords, codes and tokens are never logged. Wrong tries are slowed down (``auth_service.Limiter``):
``429`` with ``Retry-After``.

Not available over MCP, on purpose: an assistant must not read or change who can log in.
"""
from __future__ import annotations

import logging
from typing import Any, Dict, Optional

from fastapi import APIRouter, HTTPException, Request, Response
from pydantic import BaseModel, Field

from app import container
from app.services import auth_service as auth

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/auth")


class PasswordBody(BaseModel):
    password: str = Field(..., max_length=1024)


class SetupBody(PasswordBody):
    setup_code: str = Field(..., max_length=64)


class RecoverBody(PasswordBody):
    recovery_code: str = Field(..., max_length=64)


class ChangePasswordBody(PasswordBody):
    current_password: Optional[str] = Field(None, max_length=1024)


class SwitchBody(PasswordBody):
    enabled: bool


class TokenBody(PasswordBody):
    name: str = Field(..., max_length=80)


def _peer(request: Request) -> Optional[str]:
    return request.client.host if request.client else None


def _ip(request: Request) -> Optional[str]:
    """The browser's address (through a trusted proxy: the one the proxy reports)."""
    return auth.client_address(_peer(request), request.headers)


def _token(request: Request) -> Optional[str]:
    return auth.cookie_token(request.headers.get("cookie"))


def _slow_down(request: Request) -> None:
    wait = auth.limiter.retry_after(_ip(request))
    if wait:
        raise HTTPException(status_code=429, detail=f"Too many wrong tries. Try again in {wait} seconds.", headers={"Retry-After": str(wait)})


def _wrong(request: Request, what: str) -> HTTPException:
    auth.limiter.failed(_ip(request))
    logger.warning("Login: wrong %s from %s", what, _ip(request))
    return HTTPException(status_code=401, detail=f"Wrong {what}.")


def _confirm(request: Request, password: str) -> None:
    """The password again, for steps that give more access."""
    _slow_down(request)
    if not auth.verify_password(password):
        raise _wrong(request, "password")
    auth.limiter.succeeded(_ip(request))


def _bad(exc: auth.AuthError) -> HTTPException:
    return HTTPException(status_code=400, detail=str(exc))


def _start_session(request: Request, response: Response) -> None:
    token = auth.create_session(request.headers.get("user-agent"), _ip(request))
    secure = request.url.scheme == "https" or request.headers.get("x-forwarded-proto", "").split(",")[0].strip().lower() == "https"
    response.set_cookie(auth.COOKIE_NAME, token, max_age=auth.SESSION_MAX_SECONDS, httponly=True, samesite="lax", secure=secure, path="/")


def _status(request: Request, authenticated: Optional[bool] = None) -> Dict[str, Any]:
    required, reason = auth.required_for(_peer(request), request.headers)
    if required:
        auth.apply_reset_file()
    has_password = auth.password_set()
    if authenticated is None:
        authenticated = auth.request_authenticated(request.headers.get("cookie"), request.headers.get("authorization"))
    setup_needed = required and not has_password
    if setup_needed:
        auth.ensure_setup_code()
    inside = authenticated or not required          # may this caller see details?
    return {
        "login_required": required,
        "reason": reason,
        "password_set": has_password,
        "setup_needed": setup_needed,
        "setup_code_command": auth.setup_code_command() if setup_needed else None,
        "setup_code_path": auth.setup_code_path() if setup_needed else None,
        "setup_code_in_container": container.in_container() if setup_needed else None,
        "authenticated": bool(authenticated),
        "switch_on": auth.switch_on() if inside else None,
        "switch_fixed": auth.env_mode() != "auto",
        "recovery_codes_left": auth.recovery_codes_left() if inside else None,
        "min_password_length": auth.MIN_PASSWORD_LENGTH,
        "retry_after": auth.limiter.retry_after(_ip(request)) if not authenticated else 0,
    }


@router.get("/status")
def status(request: Request):
    """What the web interface has to show: the login page, the first setup, or the app."""
    return _status(request)


@router.post("/setup")
def setup(body: SetupBody, request: Request, response: Response):
    """Set the first password with the setup code (from the log or ``setup-code.txt``). Returns the recovery codes once."""
    if auth.password_set():
        raise HTTPException(status_code=409, detail="A password is already set. Log in instead.")
    _slow_down(request)
    if not auth.verify_setup_code(body.setup_code):
        raise _wrong(request, "setup code")
    try:
        auth.set_password(body.password)
    except auth.AuthError as exc:
        raise _bad(exc)
    auth.limiter.succeeded(_ip(request))
    codes = auth.new_recovery_codes()
    _start_session(request, response)
    logger.warning("Login: the first password was set from %s", _ip(request))
    return {**_status(request, authenticated=True), "recovery_codes": codes}


@router.post("/login")
def login(body: PasswordBody, request: Request, response: Response):
    if not auth.password_set():
        raise HTTPException(status_code=409, detail="No password is set yet.")
    _slow_down(request)
    if not auth.verify_password(body.password):
        raise _wrong(request, "password")
    auth.limiter.succeeded(_ip(request))
    _start_session(request, response)
    return _status(request, authenticated=True)


@router.post("/recover")
def recover(body: RecoverBody, request: Request, response: Response):
    """Forgot the password: one recovery code and a new password. Every other session ends."""
    _slow_down(request)
    try:
        auth.validate_password(body.password)
    except auth.AuthError as exc:
        raise _bad(exc)
    if not auth.use_recovery_code(body.recovery_code):
        raise _wrong(request, "recovery code")
    auth.set_password(body.password)
    auth.limiter.succeeded(_ip(request))
    _start_session(request, response)
    logger.warning("Login: the password was replaced with a recovery code from %s", _ip(request))
    return _status(request, authenticated=True)


@router.post("/logout")
def logout(request: Request, response: Response):
    """Ends the browser session of this request. A script token sent as ``Authorization: Bearer`` ends itself,
    so a program (the Mac app) can give its token back when it signs out."""
    auth.delete_token_value(_token(request))
    presented = auth.bearer(request.headers.get("authorization"))
    if presented and presented.startswith(auth.TOKEN_PREFIX):
        auth.delete_token_value(presented)
    response.delete_cookie(auth.COOKIE_NAME, path="/")
    return {"authenticated": False}


@router.post("/password")
def change_password(body: ChangePasswordBody, request: Request, response: Response):
    """Set the first password (returns recovery codes once) or change it (needs the current one)."""
    first = not auth.password_set()
    if not first:
        _confirm(request, body.current_password or "")
    try:
        auth.set_password(body.password, keep_token=_token(request))
    except auth.AuthError as exc:
        raise _bad(exc)
    result = _status(request)
    if first:
        result["recovery_codes"] = auth.new_recovery_codes()
        result["recovery_codes_left"] = auth.RECOVERY_CODE_COUNT
    return result


@router.put("/require-login")
def require_login(body: SwitchBody, request: Request, response: Response):
    """The switch *Require login*. Switching it on keeps the caller logged in."""
    if auth.env_mode() != "auto":
        raise HTTPException(status_code=409, detail="This is fixed by the BUBLEX_LOGIN setting of this installation.")
    _confirm(request, body.password)
    try:
        auth.set_switch(body.enabled)
    except auth.AuthError as exc:
        raise _bad(exc)
    logger.warning("Login: 'Require login' switched %s from %s", "on" if body.enabled else "off", _ip(request))
    authenticated = auth.request_authenticated(request.headers.get("cookie"), request.headers.get("authorization"))
    if body.enabled and not authenticated:
        _start_session(request, response)
        authenticated = True
    return _status(request, authenticated=authenticated)


@router.post("/recovery-codes")
def recovery_codes(body: PasswordBody, request: Request):
    """New recovery codes; the old ones stop working."""
    _confirm(request, body.password)
    return {"recovery_codes": auth.new_recovery_codes()}


@router.get("/sessions")
def sessions(request: Request):
    return {"sessions": auth.list_sessions("session", _token(request))}


@router.post("/sessions/end-others")
def end_other_sessions(request: Request):
    return {"ended": auth.delete_other_sessions(_token(request))}


@router.delete("/sessions/{session_id}")
def end_session(session_id: int):
    if not auth.delete_session(session_id, "session"):
        raise HTTPException(status_code=404, detail="Session not found.")
    return {"ended": 1}


@router.get("/tokens")
def tokens():
    return {"tokens": [{k: t[k] for k in ("id", "name", "created_at", "last_seen_at")} for t in auth.list_sessions("token")]}


@router.post("/tokens", status_code=201)
def create_token(body: TokenBody, request: Request):
    """A token for a script (``Authorization: Bearer ...``). Shown once."""
    _confirm(request, body.password)
    try:
        value = auth.create_api_token(body.name)
    except auth.AuthError as exc:
        raise _bad(exc)
    return {"token": value, "name": body.name.strip()}


@router.delete("/tokens/{token_id}")
def delete_token(token_id: int):
    if not auth.delete_session(token_id, "token"):
        raise HTTPException(status_code=404, detail="Token not found.")
    return {"deleted": 1}


@router.post("/feed-token")
def new_feed_token(body: PasswordBody, request: Request):
    """A new token for the calendar subscription address; calendars subscribed with the old address stop updating."""
    _confirm(request, body.password)
    auth.new_feed_token()
    return {"regenerated": True}
