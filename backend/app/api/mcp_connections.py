"""
MCP tools of the connected tools (#274 to #280)
===============================================

One or two tools per connection. Each one belongs to the feature switch of its connection (``TOOL_FLAGS``), so with the
switch off it is neither listed nor callable, and every handler asks the REST function, which checks the switch again.
Accounts, tokens and sign-ins of outside services are never handled over MCP: a person sets them up in Settings.
"""
import os
from datetime import date
from typing import Any, Callable, Dict, List, Optional, Tuple

from fastapi import HTTPException
from sqlalchemy.orm import Session


def _schema(properties: Dict[str, Any], required: Optional[List[str]] = None) -> Dict[str, Any]:
    return {"type": "object", "properties": properties, "required": required or [], "additionalProperties": False}


def _call(fn: Callable[[], Any]) -> Any:
    try:
        return fn()
    except HTTPException as exc:
        raise ValueError(str(exc.detail)) from None


def _date(args: Dict[str, Any], key: str) -> Optional[date]:
    value = args.get(key)
    if not value:
        return None
    try:
        return date.fromisoformat(str(value))
    except ValueError:
        raise ValueError(f"{key} must be a date as YYYY-MM-DD") from None


def _create_review_deck(db: Session, args: Dict[str, Any]) -> Dict[str, Any]:
    from app.api.review_deck import content_for
    from app.services import account_export_transport as files
    from app.services import review_deck as svc

    if not args.get("account_id"):
        raise ValueError("Pass account (name) or account_id.")
    content = _call(lambda: content_for(db, int(args["account_id"]), _date(args, "since"), _date(args, "until"), args.get("include") or []))
    content = svc.keep_lines(content, drop=args.get("exclude"))
    if args.get("dry_run", True):
        return {"dry_run": True, **content}
    try:
        path = files.unique_path(files.export_folder(db), content["filename"])
        files.write_private(path, svc.render(content, args.get("title")))
    except OSError as exc:
        raise ValueError(f"Could not write the file: {exc.strerror or 'file error'}") from None
    return {"dry_run": False, "account": content["account"], "filename": os.path.basename(path), "path": path,
            "lines": sum(len(s["lines"]) for s in content["sections"])}


def _import_contacts(db: Session, args: Dict[str, Any]) -> Dict[str, Any]:
    from app.api.contacts_import import ContactChoice, apply_choices, preview_text

    out = _call(lambda: preview_text(db, str(args.get("vcard") or "")))
    account_id = args.get("account_id")
    chosen = []
    for row in out["contacts"]:
        if row["status"] == "new" and args.get("create_new", True):
            account = account_id or (row["account"] or {}).get("id")
            chosen.append({**row, "account_ids": [account] if account else []})
        elif row["status"] == "update" and row["fill"] and row["sure"]:
            chosen.append({"name": row["name"], "customer_id": row["customer"]["id"], **row["fill"]})
    if args.get("dry_run", True) or not chosen:
        return {"dry_run": True, "would_write": len(chosen), "counts": out["counts"], "contacts": out["contacts"][:100], "more": max(0, len(out["contacts"]) - 100)}
    fields = set(ContactChoice.model_fields)
    return {"dry_run": False, **_call(lambda: apply_choices(db, [ContactChoice(**{k: v for k, v in c.items() if k in fields}) for c in chosen]))}


def _sync_tasks(db: Session, args: Dict[str, Any]) -> Dict[str, Any]:
    from app.api.task_sync import preview_sync, run_sync

    if args.get("dry_run", True):
        return {"dry_run": True, **_call(lambda: preview_sync(db))}
    return {"dry_run": False, **_call(lambda: run_sync(db))}


def _create_note_from_chat(db: Session, args: Dict[str, Any]) -> Dict[str, Any]:
    from app.api.chat_capture import ChatImportIn, import_chat, preview_chat

    if args.get("dry_run", True):
        return {"dry_run": True, **_call(lambda: preview_chat(db, str(args.get("chat") or "")))}
    body = ChatImportIn(input=args.get("chat") or "", account_id=args.get("account_id"), title=args.get("title") or "", is_sensitive=bool(args.get("is_sensitive")))
    return {"dry_run": False, **_call(lambda: import_chat(db, body))}


_ACCOUNT = {"account": {"type": "string", "description": "Account name or id"}, "account_id": {"type": "integer"}}

CONNECTION_TOOLS: List[Dict[str, Any]] = [
    {"name": "bublex_create_review_deck",
     "description": "PowerPoint file for a customer review of one account: customer notes (titles), done and open activities, opportunities, people. "
     "The dry run (default) returns every line with its id; show it to the user, then call with dry_run=false to write the file into the account-exports folder. Never has sensitive notes.",
     "inputSchema": _schema({**_ACCOUNT, "since": {"type": "string", "description": "YYYY-MM-DD, default 90 days ago"}, "until": {"type": "string"},
                             "include": {"type": "array", "items": {"type": "string", "enum": ["internal_notes", "goals", "stages", "amounts"]}},
                             "exclude": {"type": "array", "items": {"type": "string"}, "description": "Line ids to leave out"},
                             "title": {"type": "string"}, "dry_run": {"type": "boolean", "default": True}})},
    {"name": "bublex_import_contacts",
     "description": "Customer contacts from vCard text: creates new ones (account by company name, or account) and fills empty fields of known ones; values that differ are never changed. The dry run (default) only shows what would happen.",
     "inputSchema": _schema({"vcard": {"type": "string"}, **_ACCOUNT, "create_new": {"type": "boolean", "default": True}, "dry_run": {"type": "boolean", "default": True}}, ["vcard"])},
    {"name": "bublex_sync_tasks",
     "description": "Sync open activities with the task app the user chose (Todoist, Microsoft To Do). The dry run (default) lists the changes; a real sync works only after the user started it in Settings.",
     "inputSchema": _schema({"dry_run": {"type": "boolean", "default": True}})},
    {"name": "bublex_create_note_from_chat",
     "description": "Save a Slack or Teams chat as a note: its text, or the link of a message (needs the user's sign-in). The dry run (default) shows the note; the same chat is not saved twice.",
     "inputSchema": _schema({"chat": {"type": "string"}, **_ACCOUNT, "title": {"type": "string"}, "is_sensitive": {"type": "boolean"}, "dry_run": {"type": "boolean", "default": True}}, ["chat"])},
]
CONNECTION_HANDLERS: Dict[str, Callable[[Session, Dict[str, Any]], Any]] = {
    "bublex_create_review_deck": _create_review_deck,
    "bublex_import_contacts": _import_contacts,
    "bublex_sync_tasks": _sync_tasks,
    "bublex_create_note_from_chat": _create_note_from_chat,
}
TOOL_FLAGS: Dict[str, Tuple[str, ...]] = {
    "bublex_create_review_deck": ("review_deck",),
    "bublex_import_contacts": ("contacts_import",),
    "bublex_sync_tasks": ("task_sync",),
    "bublex_create_note_from_chat": ("chat_capture",),
}
