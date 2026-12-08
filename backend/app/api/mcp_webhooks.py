"""
MCP tools for outgoing webhooks (feature flag ``webhooks``, default off)
=======================================================================

* ``bublex_list_webhooks``   the webhooks and the events (never a secret)
* ``bublex_create_webhook``  create one; the signing secret is NOT returned (a person reads it once in Settings -> Webhooks
                             by rotating it), an assistant never handles signing secrets
* ``bublex_update_webhook``  name, url, events, enabled
* ``bublex_delete_webhook``
* ``bublex_test_webhook``    send a ``webhook.test`` event

Not in MCP on purpose: ``POST /webhooks/{hook_id}/rotate-secret`` (shows a secret).
"""
from typing import Any, Callable, Dict, List

from fastapi import HTTPException
from sqlalchemy.orm import Session

from app.features import is_enabled
from app.services import webhooks as svc

ENDPOINT_TOOLS: Dict[str, str] = {
    "GET /webhooks": "bublex_list_webhooks",
    "POST /webhooks": "bublex_create_webhook",
    "PUT /webhooks/{hook_id}": "bublex_update_webhook",
    "DELETE /webhooks/{hook_id}": "bublex_delete_webhook",
    "POST /webhooks/{hook_id}/test": "bublex_test_webhook",
}
ENDPOINTS_NOT_IN_MCP = {"POST /webhooks/{hook_id}/rotate-secret": "returns a signing secret; an assistant never handles secrets"}


def _schema(properties: Dict[str, Any], required: List[str] = None) -> Dict[str, Any]:
    return {"type": "object", "properties": properties, "required": required or [], "additionalProperties": False}


def _guard(db: Session, fn: Callable[[], Any]) -> Any:
    if not is_enabled(db, svc.FLAG):
        raise ValueError("Webhooks are switched off (Settings -> Admin -> Features)")
    try:
        return fn()
    except HTTPException as exc:
        raise ValueError(str(exc.detail))


def _list(db: Session, args: Dict[str, Any]) -> Dict[str, Any]:
    from app.api.webhooks import list_webhooks

    return list_webhooks(db)


def _create(db: Session, args: Dict[str, Any]) -> Dict[str, Any]:
    from app.api.webhooks import WebhookCreate, create_hook

    def run():
        out = create_hook(WebhookCreate(**{k: v for k, v in args.items() if k in ("name", "url", "events", "enabled")}))
        return {"webhook": out["webhook"], "note": "The signing secret is not shown over MCP; a person rotates it in Settings -> Webhooks to read it once."}

    return _guard(db, run)


def _update(db: Session, args: Dict[str, Any]) -> Dict[str, Any]:
    from app.api.webhooks import WebhookUpdate, update_hook

    return _guard(db, lambda: {"webhook": update_hook(args["webhook_id"], WebhookUpdate(**{k: v for k, v in args.items() if k in ("name", "url", "events", "enabled")}))})


def _delete(db: Session, args: Dict[str, Any]) -> Dict[str, Any]:
    from app.api.webhooks import delete_hook

    _guard(db, lambda: delete_hook(args["webhook_id"]))
    return {"deleted": True, "resource": "webhook", "id": args["webhook_id"]}


def _test(db: Session, args: Dict[str, Any]) -> Dict[str, Any]:
    from app.api.webhooks import test_hook

    return _guard(db, lambda: test_hook(args["webhook_id"]))


_EVENTS = {"type": "array", "items": {"type": "string", "enum": list(svc.EVENTS)}, "minItems": 1}
WEBHOOK_TOOLS: List[Dict[str, Any]] = [
    {"name": "bublex_list_webhooks", "description": "List the outgoing webhooks (url, events, enabled, last delivery, external warning; never a secret) and the events that exist.",
     "inputSchema": _schema({})},
    {"name": "bublex_create_webhook", "description": "Create an outgoing webhook called when a note is created, an activity is completed or an opportunity stage changes. "
     "Payloads carry ids and titles only. The signing secret is not returned. A URL on the internet is flagged external.",
     "inputSchema": _schema({"name": {"type": "string"}, "url": {"type": "string"}, "events": _EVENTS, "enabled": {"type": "boolean", "default": True}}, ["name", "url"])},
    {"name": "bublex_update_webhook", "description": "Change a webhook's name, url, events or enabled state.",
     "inputSchema": _schema({"webhook_id": {"type": "string"}, "name": {"type": "string"}, "url": {"type": "string"}, "events": _EVENTS, "enabled": {"type": "boolean"}}, ["webhook_id"])},
    {"name": "bublex_delete_webhook", "description": "Delete a webhook and its secret.", "inputSchema": _schema({"webhook_id": {"type": "string"}}, ["webhook_id"])},
    {"name": "bublex_test_webhook", "description": "Send a webhook.test event to a webhook now (one attempt) and return the result.",
     "inputSchema": _schema({"webhook_id": {"type": "string"}}, ["webhook_id"])},
]
WEBHOOK_HANDLERS = {
    "bublex_list_webhooks": _list, "bublex_create_webhook": _create, "bublex_update_webhook": _update,
    "bublex_delete_webhook": _delete, "bublex_test_webhook": _test,
}
