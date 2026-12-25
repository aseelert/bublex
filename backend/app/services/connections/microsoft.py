"""
Microsoft sign-in for one connected tool
========================================

The device code flow: Bublex shows a short code, the person enters it on microsoft.com and signs in there. Bublex never
sees the password. Each tool has its own sign-in with only the permissions it needs, so signing out of one leaves the
others. The refresh token is kept in ``secret_store``; access tokens live in memory.

The person registers an app in their own Microsoft tenant (public client, *Allow public client flows*), because Bublex
has no server and no app of its own.
"""
from __future__ import annotations

import re
import threading
import time
from typing import Any, Dict, Optional, Tuple

from app.services.connections import store
from app.services.connections.http import ConnectionProblem, call

SERVICE = "Microsoft"
LOGIN = "login.microsoftonline.com"
GRAPH = "graph.microsoft.com"
SCOPES = {"task_sync": "Tasks.ReadWrite", "chat_capture": "Chat.Read", "company_search": "Files.Read.All"}
# Asked for only when the person ticks it, because many organisations let only an administrator approve these.
WIDE = {"chat_capture": "ChannelMessage.Read.All", "company_search": "Sites.Read.All"}
DEFAULT_TENANT = {"task_sync": "common"}
_TENANT = re.compile(r"^[A-Za-z0-9][A-Za-z0-9.-]{0,250}$")
_CLIENT = re.compile(r"^[0-9a-fA-F]{8}(-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}$")

settings = store.Store("microsoft")
_lock = threading.Lock()
_pending: Dict[str, Dict[str, Any]] = {}
_access: Dict[str, Tuple[str, float]] = {}


def _config(feature: str) -> Dict[str, Any]:
    return settings.load().get(feature) or {}


def _scopes(feature: str, wide: bool) -> str:
    return " ".join(filter(None, [SCOPES[feature], WIDE.get(feature) if wide else "", "offline_access"]))


def status(feature: str) -> Dict[str, Any]:
    mine = _config(feature)
    other = next((v for v in settings.load().values() if isinstance(v, dict) and v.get("client_id")), {})
    pending = _pending.get(feature)
    return {
        "client_id": mine.get("client_id") or other.get("client_id") or "",
        "tenant": mine.get("tenant") or other.get("tenant") or DEFAULT_TENANT.get(feature, "organizations"),
        "signed_in": store.has_token(f"microsoft-{feature}"),
        "scope": SCOPES[feature],
        "wide_scope": WIDE.get(feature),
        "wide": bool(mine.get("wide")),
        "pending": {k: pending[k] for k in ("user_code", "verification_uri")} if pending and pending["until"] > time.time() else None,
    }


def _post(tenant: str, path: str, data: Dict[str, str]) -> Dict[str, Any]:
    out = call(SERVICE, "POST", f"https://{LOGIN}/{tenant}/oauth2/v2.0/{path}", hosts=[LOGIN], data=data, accept=(400, 401))
    return out if isinstance(out, dict) else {}


def start(feature: str, client_id: str, tenant: str, wide: bool = False) -> Dict[str, Any]:
    client_id, tenant = client_id.strip(), tenant.strip() or DEFAULT_TENANT.get(feature, "organizations")
    if not _CLIENT.match(client_id):
        raise ConnectionProblem("The application (client) ID has the form 00000000-0000-0000-0000-000000000000.")
    if not _TENANT.match(tenant):
        raise ConnectionProblem("The tenant is an ID, a domain such as contoso.example, or the word common or organizations.")
    out = _post(tenant, "devicecode", {"client_id": client_id, "scope": _scopes(feature, wide)})
    if not out.get("device_code"):
        raise ConnectionProblem(_explain(out), "auth", str(out.get("error") or ""))
    uri = str(out.get("verification_uri") or "")
    if not re.match(r"^https://([a-z0-9-]+\.)*microsoft(online)?\.com/", uri + "/"):
        raise ConnectionProblem("Microsoft sent an unexpected sign-in address.")
    settings.update(lambda d: d.update({feature: {"client_id": client_id, "tenant": tenant, "wide": wide}}))
    _pending[feature] = {"device_code": out["device_code"], "user_code": out.get("user_code"), "verification_uri": uri,
                         "until": time.time() + int(out.get("expires_in") or 900), "client_id": client_id, "tenant": tenant}
    return {"user_code": out.get("user_code"), "verification_uri": uri, "interval": max(5, int(out.get("interval") or 5))}


def poll(feature: str) -> Dict[str, Any]:
    """``{"state": "waiting" | "signed_in"}``; a refusal or an expired code raises."""
    pending = _pending.get(feature)
    if not pending or pending["until"] < time.time():
        _pending.pop(feature, None)
        raise ConnectionProblem("The code has expired. Start the sign-in again.", "auth")
    out = _post(pending["tenant"], "token", {"grant_type": "urn:ietf:params:oauth:grant-type:device_code",
                                             "client_id": pending["client_id"], "device_code": pending["device_code"]})
    if out.get("error") in ("authorization_pending", "slow_down"):
        return {"state": "waiting"}
    if _pending.get(feature) is not pending:  # signed out or started again meanwhile
        raise ConnectionProblem("This sign-in was cancelled.", "auth")
    _pending.pop(feature, None)
    if not out.get("access_token") or not out.get("refresh_token"):
        raise ConnectionProblem(_explain(out), "auth", str(out.get("error") or ""))
    _keep(feature, out)
    return {"state": "signed_in"}


def sign_out(feature: str) -> None:
    """Forget the sign-in here. The app stays listed in the person's Microsoft account until they remove it there."""
    with _lock:
        _pending.pop(feature, None)
        _access.pop(feature, None)
        store.delete_token(f"microsoft-{feature}")


def _keep(feature: str, out: Dict[str, Any]) -> str:
    _access[feature] = (out["access_token"], time.time() + int(out.get("expires_in") or 3600) - 120)
    if out.get("refresh_token"):
        store.set_token(f"microsoft-{feature}", out["refresh_token"])
    return out["access_token"]


def access_token(feature: str) -> str:
    with _lock:
        token, until = _access.get(feature, ("", 0.0))
        if token and until > time.time():
            return token
        refresh, cfg = store.get_token(f"microsoft-{feature}"), _config(feature)
        if not refresh or not cfg.get("client_id"):
            raise ConnectionProblem("Sign in to Microsoft first (Settings → Connected tools).", "auth")
        out = _post(cfg["tenant"], "token", {"grant_type": "refresh_token", "client_id": cfg["client_id"],
                                             "refresh_token": refresh, "scope": _scopes(feature, bool(cfg.get("wide")))})
        if not out.get("access_token"):
            raise ConnectionProblem(_explain(out), "auth", str(out.get("error") or ""))
        return _keep(feature, out)


def graph(feature: str, method: str, path: str, *, params: Optional[Dict[str, Any]] = None, json: Any = None) -> Any:
    """One Microsoft Graph call. ``path`` starts with a slash, or is a full ``@odata.nextLink``."""
    url = path if path.startswith("https://") else f"https://{GRAPH}/v1.0{path}"
    for attempt in (0, 1):
        try:
            return call(SERVICE, method, url, hosts=[GRAPH], params=params, json=json,
                        headers={"Authorization": f"Bearer {access_token(feature)}"})
        except ConnectionProblem as problem:
            if problem.kind != "auth" or attempt:
                raise
            _access.pop(feature, None)  # an access token that was withdrawn early: one fresh one


def _explain(out: Dict[str, Any]) -> str:
    error = str(out.get("error") or "")
    texts = {
        "authorization_declined": "The sign-in was declined.",
        "expired_token": "The code has expired. Start the sign-in again.",
        "invalid_grant": "The Microsoft sign-in has ended. Sign in again.",
        "invalid_client": "Microsoft does not accept this app. In its registration set Allow public client flows to Yes.",
        "unauthorized_client": "This app may not be used with this kind of account. Check the tenant and the supported account types.",
        "invalid_request": "Microsoft does not know this app or tenant. Check the application ID and the tenant.",
        "consent_required": "Your organisation has to approve the permissions of this app first.",
        "interaction_required": "Microsoft asks you to sign in again.",
    }
    return texts.get(error, f"Microsoft refused the sign-in{' (' + error[:60] + ')' if error else ''}.")
