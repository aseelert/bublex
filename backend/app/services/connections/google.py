"""
Google sign-in for the notebook connection (#280)
=================================================

The person makes an OAuth client of the type "Desktop app" in their own Google project. The sign-in page opens in their
browser; Google sends the answer to a small listener that runs on 127.0.0.1 for at most five minutes, on a free port, and
takes exactly one answer that carries the right ``state`` (PKCE, RFC 8252). So the browser has to run on the computer
Bublex runs on. Refresh token and client secret are in ``secret_store``.
"""
from __future__ import annotations

import base64
import hashlib
import hmac
import secrets
import threading
import time
from http.server import BaseHTTPRequestHandler, HTTPServer
from typing import Any, Dict, Optional
from urllib.parse import parse_qs, urlencode, urlsplit

from app.services.connections import store
from app.services.connections.http import ConnectionProblem, call

SCOPE = "https://www.googleapis.com/auth/notebook"
AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth"
TOKEN_URL = "https://oauth2.googleapis.com/token"
SECRET, REFRESH = "google-secret", "google-notebook"
WAIT = 300
settings = store.Store("google")

_lock = threading.Lock()
_access: Dict[str, Any] = {}
_attempt: Optional["_Attempt"] = None
_problem = ""

_PAGE = "<!doctype html><meta charset=utf-8><title>Bublex</title><body style='font:16px system-ui;margin:4em auto;max-width:30em'><p>{}</p>"


def status() -> Dict[str, Any]:
    cfg = settings.load()
    return {"client_id": cfg.get("client_id", ""), "signed_in": bool(cfg.get("client_id")) and store.has_token(REFRESH),
            "waiting": _attempt is not None, "problem": _problem}


class _Attempt:
    def __init__(self, client_id: str, secret: str) -> None:
        self.client_id, self.secret = client_id, secret
        self.state, self.verifier = secrets.token_urlsafe(32), secrets.token_urlsafe(64)
        self.closed = False
        self.server = HTTPServer(("127.0.0.1", 0), self._handler())
        self.server.timeout = 1
        self.redirect = f"http://127.0.0.1:{self.server.server_port}"
        challenge = base64.urlsafe_b64encode(hashlib.sha256(self.verifier.encode()).digest()).rstrip(b"=").decode()
        self.url = AUTH_URL + "?" + urlencode({
            "client_id": client_id, "redirect_uri": self.redirect, "response_type": "code", "scope": SCOPE, "state": self.state,
            "code_challenge": challenge, "code_challenge_method": "S256", "access_type": "offline", "prompt": "consent"})
        threading.Thread(target=self._wait, name="google-sign-in", daemon=True).start()

    def _wait(self) -> None:
        end = time.monotonic() + WAIT
        while not self.closed and time.monotonic() < end:
            self.server.handle_request()
        self.server.server_close()
        _finish(self, "" if self.closed else "The sign-in took longer than five minutes. Start again.")

    def _handler(self):
        attempt = self

        class Handler(BaseHTTPRequestHandler):
            timeout = 5  # a connection that says nothing must not keep the real answer waiting

            def do_GET(self):  # noqa: N802
                query = parse_qs(urlsplit(self.path).query)
                if attempt.closed or not hmac.compare_digest((query.get("state") or [""])[0].encode(), attempt.state.encode()):
                    return self._answer(404, "Nothing here.")
                text = attempt.take(query)
                self._answer(200, text)

            def _answer(self, code: int, text: str) -> None:
                body = _PAGE.format(text).encode()
                self.send_response(code)
                self.send_header("Content-Type", "text/html; charset=utf-8")
                self.send_header("Content-Length", str(len(body)))
                self.send_header("Referrer-Policy", "no-referrer")
                self.end_headers()
                self.wfile.write(body)

            def log_message(self, *args) -> None:
                """The address holds the code: never log it."""

        return Handler

    def take(self, query: Dict[str, Any]) -> str:
        problem = ""
        try:
            if not query.get("code"):
                raise ConnectionProblem("Google did not allow the sign-in, or it was cancelled.")
            out = _token({"grant_type": "authorization_code", "code": query["code"][0], "redirect_uri": self.redirect, "code_verifier": self.verifier}, self.client_id, self.secret)
            if SCOPE not in str(out.get("scope") or SCOPE).split():
                raise ConnectionProblem("The permission for NotebookLM was not ticked on the Google page. Sign in again and tick it.")
            if not out.get("refresh_token"):
                raise ConnectionProblem("Google sent no lasting sign-in. Start again.")
            with _lock:
                if _attempt is self:  # not cancelled or replaced meanwhile
                    settings.update(lambda d: d.update(client_id=self.client_id))
                    store.set_token(SECRET, self.secret) if self.secret else store.delete_token(SECRET)
                    store.set_token(REFRESH, out["refresh_token"])
                    _keep(out)
        except ConnectionProblem as exc:
            problem = str(exc)
        except Exception:  # noqa: BLE001 - for example a locked credential store; the page must still say something
            problem = "The sign-in could not be saved on this computer."
        _finish(self, problem)
        self.closed = True
        return problem or "You are signed in. Close this page and go back to Bublex."


def _finish(attempt: _Attempt, problem: str) -> None:
    global _attempt, _problem
    with _lock:
        if _attempt is attempt:
            _attempt, _problem = None, problem


def start(client_id: str, secret: str) -> Dict[str, str]:
    global _attempt, _problem
    client_id, secret = client_id.strip(), secret.strip()
    if not client_id.endswith(".apps.googleusercontent.com") or len(client_id.split()) != 1:
        raise ConnectionProblem("Enter the client ID of your Google project. It ends in .apps.googleusercontent.com.")
    if not secret and client_id == settings.load().get("client_id"):
        secret = store.get_token(SECRET) or ""
    if not secret:  # Google asks for it at the very end, after the person has allowed everything
        raise ConnectionProblem("The client secret is missing. Choose the file from Google again, or enter the secret.")
    cancel()
    try:
        attempt = _Attempt(client_id, secret)
    except OSError:
        raise ConnectionProblem("Bublex cannot open the local address Google answers to.") from None
    with _lock:
        _attempt, _problem = attempt, ""
    return {"url": attempt.url}


def cancel() -> None:
    global _attempt, _problem
    with _lock:
        if _attempt:
            _attempt.closed = True
        _attempt, _problem = None, ""


def sign_out() -> None:
    """Forget the sign-in here. Google lists the app under third-party access until it is removed there."""
    cancel()
    with _lock:
        _access.clear()
        store.delete_token(REFRESH)
        store.delete_token(SECRET)


def _token(data: Dict[str, str], client_id: str, secret: str) -> Dict[str, Any]:
    data = {**data, "client_id": client_id, **({"client_secret": secret} if secret else {})}
    out = call("Google", "POST", TOKEN_URL, hosts=["oauth2.googleapis.com"], data=data, accept=(400, 401)) or {}
    error = str(out.get("error") or "")[:60]
    if error in ("invalid_grant", "unauthorized_client"):
        raise ConnectionProblem("The Google sign-in has expired. Sign in again.", "auth", error)
    if error == "invalid_client":
        raise ConnectionProblem("Google does not accept the client ID or secret. The client has to be of the type Desktop app.", "auth", error)
    if error or not out.get("access_token"):
        raise ConnectionProblem(f"Google refused the sign-in ({error or 'no token'}).", "other", error)
    return out


def _keep(out: Dict[str, Any]) -> str:
    _access.update(token=out["access_token"], until=time.monotonic() + max(60, int(out.get("expires_in") or 3600)) - 60)
    return out["access_token"]


def access_token() -> str:
    with _lock:
        if _access and time.monotonic() < _access["until"]:
            return _access["token"]
        cfg, refresh = settings.load(), store.get_token(REFRESH)
        if not cfg.get("client_id") or not refresh:
            raise ConnectionProblem("Sign in to Google first (Settings → Connected tools → NotebookLM).", "auth")
        out = _token({"grant_type": "refresh_token", "refresh_token": refresh}, cfg["client_id"], store.get_token(SECRET) or "")
        return _keep(out)


def request(method: str, url: str, *, hosts, params: Optional[Dict[str, Any]] = None, json: Any = None) -> Any:
    """One Google call; an access token withdrawn early is replaced once."""
    for attempt in (0, 1):
        try:
            return call("Google", method, url, hosts=hosts, params=params, json=json, headers={"Authorization": f"Bearer {access_token()}"})
        except ConnectionProblem as problem:
            if problem.kind != "auth" or attempt or problem.code == "invalid_grant":
                raise
            with _lock:
                _access.clear()
