"""
Webhooks API
============

Outgoing webhooks: Bublex calls a URL when something happens (see ``services/webhooks.py``). Behind the
feature flag ``webhooks`` (default off, 403 while off). The list is a small JSON file next to the database
and each signing secret is in the credential store, so there is no database change.

Endpoints:
    GET    /api/webhooks                  the webhooks (never with their secret), the events and the flag state
    POST   /api/webhooks                  create one; the response shows the signing secret ONCE
    PUT    /api/webhooks/{id}             change name, url, events or enabled
    POST   /api/webhooks/{id}/rotate-secret  new signing secret, shown once
    DELETE /api/webhooks/{id}             delete it and its secret
    POST   /api/webhooks/{id}/test        send a ``webhook.test`` event now and return the result
"""
from __future__ import annotations

import uuid
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from app.database import get_db
from app.features import is_enabled
from app.services import webhooks as svc

router = APIRouter()


def _require(db: Session) -> None:
    if not is_enabled(db, svc.FLAG):
        raise HTTPException(status_code=403, detail="Webhooks are switched off (Settings → Admin → Features).")


class WebhookCreate(BaseModel):
    name: str = Field(min_length=1, max_length=80)
    url: str = Field(min_length=8, max_length=500)
    events: List[str] = Field(default_factory=lambda: list(svc.EVENTS))
    enabled: bool = True


class WebhookUpdate(BaseModel):
    name: Optional[str] = Field(default=None, min_length=1, max_length=80)
    url: Optional[str] = Field(default=None, min_length=8, max_length=500)
    events: Optional[List[str]] = None
    enabled: Optional[bool] = None


def _check_events(events: List[str]) -> List[str]:
    unknown = [e for e in events if e not in svc.EVENTS]
    if unknown or not events:
        raise HTTPException(status_code=422, detail=f"events must be a non-empty list of: {', '.join(svc.EVENTS)}")
    return list(dict.fromkeys(events))


def _check_url(url: str) -> str:
    try:
        return svc.classify_url(url)[0]
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc))


def _find(hooks: List[Dict[str, Any]], hook_id: str) -> Dict[str, Any]:
    for h in hooks:
        if h["id"] == hook_id:
            return h
    raise HTTPException(status_code=404, detail="Webhook not found")


def create_hook(body: WebhookCreate) -> Dict[str, Any]:
    """Shared by REST and MCP. Returns (view, secret)."""
    hooks = svc.load()
    if len(hooks) >= svc.MAX_WEBHOOKS:
        raise HTTPException(status_code=422, detail=f"at most {svc.MAX_WEBHOOKS} webhooks")
    hook = {"id": uuid.uuid4().hex[:12], "name": body.name.strip(), "url": _check_url(body.url), "events": _check_events(body.events),
            "enabled": body.enabled, "created_at": datetime.now(timezone.utc).isoformat()}
    secret = svc.new_secret()
    svc.set_secret(hook["id"], secret)
    hooks.append(hook)
    svc.save(hooks)
    return {"webhook": svc.public_view(hook), "secret": secret}


def update_hook(hook_id: str, body: WebhookUpdate) -> Dict[str, Any]:
    hooks = svc.load()
    hook = _find(hooks, hook_id)
    if body.name is not None:
        hook["name"] = body.name.strip()
    if body.url is not None:
        hook["url"] = _check_url(body.url)
    if body.events is not None:
        hook["events"] = _check_events(body.events)
    if body.enabled is not None:
        hook["enabled"] = body.enabled
    svc.save(hooks)
    return svc.public_view(hook)


def delete_hook(hook_id: str) -> None:
    hooks = svc.load()
    _find(hooks, hook_id)
    svc.save([h for h in hooks if h["id"] != hook_id])
    svc.secret_store.delete_secret(svc.config_path().parent, svc._secret_name(hook_id))


def test_hook(hook_id: str) -> Dict[str, Any]:
    hook = _find(svc.load(), hook_id)
    return svc.deliver(hook, "webhook.test", {"message": "Test event from Bublex"}, attempts=1)


@router.get("/webhooks")
def list_webhooks(db: Session = Depends(get_db)):
    """The webhooks (never their secret), the events that exist and whether the feature is on."""
    enabled = is_enabled(db, svc.FLAG)
    return {"enabled": enabled, "events": [{"key": k, "label": v} for k, v in svc.EVENTS.items()],
            "webhooks": [svc.public_view(h) for h in svc.load()] if enabled else []}


@router.post("/webhooks", status_code=201)
def create_webhook(body: WebhookCreate, db: Session = Depends(get_db)):
    """Create a webhook. The signing secret is in this response only; it cannot be read again."""
    _require(db)
    return create_hook(body)


@router.put("/webhooks/{hook_id}")
def update_webhook(hook_id: str, body: WebhookUpdate, db: Session = Depends(get_db)):
    """Change a webhook's name, URL, events or enabled state."""
    _require(db)
    return update_hook(hook_id, body)


@router.post("/webhooks/{hook_id}/rotate-secret")
def rotate_webhook_secret(hook_id: str, db: Session = Depends(get_db)):
    """Make a new signing secret; shown once, the old one stops working."""
    _require(db)
    _find(svc.load(), hook_id)
    secret = svc.new_secret()
    svc.set_secret(hook_id, secret)
    return {"secret": secret}


@router.delete("/webhooks/{hook_id}")
def delete_webhook(hook_id: str, db: Session = Depends(get_db)):
    """Delete a webhook and its secret."""
    _require(db)
    delete_hook(hook_id)
    return {"message": "Webhook deleted"}


@router.post("/webhooks/{hook_id}/test")
def test_webhook(hook_id: str, db: Session = Depends(get_db)):
    """Send a ``webhook.test`` event now (one attempt) and return what happened."""
    _require(db)
    return test_hook(hook_id)
