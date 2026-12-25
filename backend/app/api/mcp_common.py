"""Shared MCP plumbing: error contract, name resolution, list envelope, annotations and toolsets.

This module must not import app.api.mcp (mcp imports this module).

Error contract (tools/call)
    A tool that fails returns a normal JSON-RPC result with ``isError: true`` and one text block that says what to
    do next ("No account named 'Acmee'. Did you mean: Acme Retail (id 3)?"). The text is written by Bublex; the text
    of an unexpected exception is never sent to the client (it is logged on the server). JSON-RPC ``-32602`` is
    kept for malformed requests only: unknown tool, missing ``name``, ``arguments`` that is not an object, an
    unknown toolset.

Names instead of ids
    ``account`` (name or id) and ``assignees`` (people by name or id) on the create/update tools for notes,
    activities and opportunities, ``account`` on the matching list tools and ``person_names`` as a filter on the
    list tools. A name must match exactly one record, otherwise the error lists the candidates. Ids keep working.

List envelope
    Every list tool returns ``{items, total, skip, has_more, next_skip, entity}`` plus tool specific extras.

Annotations and toolsets
    ``tools/list`` marks every tool with readOnlyHint and destructiveHint, and the tools that change data also with
    idempotentHint (derived from the tool kind), and can return a subset: ``?toolset=read|core|write|admin|all``
    (comma separated to combine), header ``X-Bublex-Toolset`` or ``params.toolset``. The default ``all`` is what
    existing clients get. ``tools/call`` is never restricted by the toolset: a toolset only shortens the list. What
    is not offered at all is decided on the server, by the feature switches (``mcp_features``), among them
    ``mcp_admin_tools`` for the tools in ``ADMIN_SWITCH_TOOLS`` and every delete tool.

Size
    ``listed_spec`` is the definition a client receives and ``spec_tokens`` its size as a rough token count
    (characters / 4). Settings and Admin show these numbers, and ``test_mcp_quality`` keeps a budget.
"""
from __future__ import annotations

import difflib
from typing import Any, Callable, Dict, Iterable, List, Optional, Set, Tuple

from fastapi import HTTPException
from sqlalchemy.orm import Session

from app.api.mcp_overview import _fold, best_matches
from app.models.account import Account as AccountModel
from app.models.customer import Customer as CustomerModel
from app.models.person import Person as PersonModel

MAX_PAGE = 100


class InvalidParams(Exception):
    """A malformed request (JSON-RPC -32602): the caller must change the request itself."""


# --------------------------------------------------------------------------- error text


def error_text(exc: BaseException) -> str:
    """The text a client may see for a failed tool. Only text written for people; never the raw exception."""
    try:
        from pydantic import ValidationError

        if isinstance(exc, ValidationError):
            parts = []
            for item in exc.errors()[:3]:
                where = ".".join(str(p) for p in item.get("loc", ()))
                parts.append(f"{where}: {item.get('msg', 'invalid')}" if where else str(item.get("msg", "invalid")))
            return "Invalid value: " + "; ".join(parts)
    except Exception:  # noqa: BLE001
        pass
    if isinstance(exc, HTTPException):
        if exc.status_code < 500 and isinstance(exc.detail, str) and exc.detail.strip():
            return exc.detail.strip()[:600]
        return "The request was refused by Bublex."
    if isinstance(exc, ValueError):
        return (str(exc).strip() or "Invalid value in the arguments.")[:600]
    if isinstance(exc, KeyError):
        key = exc.args[0] if exc.args else ""
        if isinstance(key, str) and key.isidentifier():
            return f"Missing required argument: {key}."
        return "A required argument is missing; check the tool's input schema."
    if isinstance(exc, TypeError):
        return "An argument has the wrong type; check the tool's input schema."
    return "The tool failed on the server (details are in the Bublex log). Try again, or use another tool."


def tool_error_result(text: str) -> Dict[str, Any]:
    return {"content": [{"type": "text", "text": text}], "isError": True}


# --------------------------------------------------------------------------- argument check

_BOOL_TEXT = {"true", "false"}


def _matches(kind: str, value: Any) -> bool:
    if kind == "integer":
        return (isinstance(value, int) and not isinstance(value, bool)) or (isinstance(value, str) and value.strip().lstrip("-").isdigit())
    if kind == "number":
        if isinstance(value, (int, float)) and not isinstance(value, bool):
            return True
        try:
            float(str(value))
            return isinstance(value, str)
        except ValueError:
            return False
    if kind == "boolean":
        return isinstance(value, bool) or (isinstance(value, str) and value.lower() in _BOOL_TEXT)
    if kind == "string":
        return isinstance(value, str)
    if kind == "array":
        return isinstance(value, list)
    if kind == "object":
        return isinstance(value, dict)
    if kind == "null":
        return value is None
    return True


def validate_arguments(schema: Dict[str, Any], args: Dict[str, Any]) -> Optional[str]:
    """None when the arguments fit the tool schema, else a sentence that says what to change."""
    missing = [key for key in schema.get("required") or [] if args.get(key) is None]
    if missing:
        return "Missing required argument(s): " + ", ".join(missing) + "."
    props = schema.get("properties") or {}
    for key, value in args.items():
        spec = props.get(key)
        if not spec or value is None:
            continue
        kinds = spec.get("type")
        kinds = [kinds] if isinstance(kinds, str) else list(kinds or [])
        if kinds and not any(_matches(kind, value) for kind in kinds):
            got = type(value).__name__
            return f"Argument '{key}' must be {' or '.join(kinds)} (got {got})."
        if "enum" in spec and value not in spec["enum"]:
            allowed = ", ".join(str(v) for v in spec["enum"] if v is not None)
            return f"Argument '{key}' must be one of: {allowed}."
    return None


# --------------------------------------------------------------------------- names -> records


def _as_id(value: Any) -> Optional[int]:
    if isinstance(value, bool):
        return None
    if isinstance(value, int):
        return value
    if isinstance(value, str) and value.strip().isdigit():
        return int(value.strip())
    return None


def _describe_person(person: PersonModel) -> str:
    role = person.role.name if getattr(person, "role", None) else person.role_type
    return f"{person.name} (id {person.id}" + (f", {role}" if role else "") + ")"


def _describe(row: Any) -> str:
    return f"{row.name} (id {row.id})"


def resolve_one(db: Session, model: Any, value: Any, label: str, plural: str, describe: Callable[[Any], str] = _describe) -> Any:
    """One active row by id or by name; an error that lists the candidates when the name is not unambiguous."""
    row_id = _as_id(value)
    if row_id is not None:
        row = db.get(model, row_id)
        if row is not None:
            return row
        if not isinstance(value, str):
            raise ValueError(f"No {label} with id {row_id}. Use bublex_find to look up the right id.")
    text = str(value).strip()
    if not text:
        raise ValueError(f"The {label} name is empty.")
    rows = db.query(model).filter(model.archived_at.is_(None)).all()
    top, _ = best_matches(text, rows, limit=6)
    if len(top) == 1:
        return top[0]
    if len(top) > 1:
        raise ValueError(
            f"'{text}' matches {len(top)} {plural}: {', '.join(describe(r) for r in top)}. "
            f"Use a fuller name or pass the id."
        )
    folded = {_fold(r.name)[0]: r for r in rows}
    close = [folded[name] for name in difflib.get_close_matches(_fold(text)[0], list(folded), n=3, cutoff=0.5)]
    if close:
        raise ValueError(f"No {label} named '{text}'. Did you mean: {', '.join(describe(r) for r in close)}?")
    raise ValueError(f"No {label} named '{text}'. Use bublex_find or bublex_list_{plural.replace(' ', '_')} to look it up.")


def resolve_account(db: Session, value: Any) -> AccountModel:
    return resolve_one(db, AccountModel, value, "account", "accounts")


def resolve_people(db: Session, values: Iterable[Any]) -> List[PersonModel]:
    people: List[PersonModel] = []
    for value in values:
        person = resolve_one(db, PersonModel, value, "person", "people", _describe_person)
        if person.id not in {p.id for p in people}:
            people.append(person)
    return people


def resolve_customers(db: Session, values: Iterable[Any]) -> List[CustomerModel]:
    rows: List[CustomerModel] = []
    for value in values:
        row = resolve_one(db, CustomerModel, value, "customer contact", "customers")
        if row.id not in {c.id for c in rows}:
            rows.append(row)
    return rows


def apply_names(db: Session, args: Dict[str, Any], person_key: str = "assigned_person_ids") -> Dict[str, Any]:
    """Turn ``account`` / ``assignees`` / ``person_names`` into ``account_id`` and ``person_key`` (ids win nothing:
    a name and an id for the same thing must agree, lists are merged). Returns a new dict."""
    args = dict(args)
    account = args.pop("account", None)
    if account not in (None, ""):
        row = resolve_account(db, account)
        given = args.get("account_id")
        if given not in (None, "") and _as_id(given) != row.id:
            raise ValueError(
                f"account '{account}' is {row.name} (id {row.id}) but account_id {given} was also given. Pass only one of them."
            )
        args["account_id"] = row.id
    names: Optional[List[Any]] = None
    for key in ("assignees", "person_names"):
        if key in args:
            value = args.pop(key)
            if value is None:
                continue
            if isinstance(value, (str, int)):
                value = [value]
            if not isinstance(value, list):
                raise ValueError(f"{key} must be a list of names.")
            names = (names or []) + list(value)
    if names is not None:
        ids = [p.id for p in resolve_people(db, names)]
        existing = args.get(person_key)
        if isinstance(existing, int):
            existing = [existing]
        merged = list(dict.fromkeys([*(existing or []), *ids]))
        if merged or person_key == "assigned_person_ids":
            args[person_key] = merged
    return args


# --------------------------------------------------------------------------- tool sets

NAME_ACCOUNT_TOOLS = {
    "bublex_create_note", "bublex_update_note", "bublex_create_action_item", "bublex_update_action_item",
    "bublex_create_opportunity", "bublex_update_opportunity", "bublex_list_notes", "bublex_list_action_items",
    "bublex_list_opportunities", "bublex_list_people", "bublex_list_customers", "bublex_search_notes",
    "bublex_create_review_deck", "bublex_import_contacts", "bublex_create_note_from_chat", "bublex_create_notebook_sources",
}
ASSIGNEE_TOOLS = {"bublex_create_note", "bublex_update_note", "bublex_create_action_item", "bublex_update_action_item"}
PERSON_NAME_FILTER_TOOLS = {"bublex_list_notes", "bublex_list_action_items", "bublex_list_accounts"}

# tool -> key of its rows before the envelope
LIST_KEYS: Dict[str, str] = {
    "bublex_list_accounts": "accounts", "bublex_list_notes": "notes", "bublex_search_notes": "notes",
    "bublex_list_action_items": "action_items", "bublex_list_people": "people", "bublex_list_customers": "customers",
    "bublex_list_tags": "tags", "bublex_list_roles": "roles", "bublex_list_clusters": "clusters",
    "bublex_list_opportunities": "opportunities", "bublex_list_backups": "backups", "bublex_list_note_links": "links",
    "bublex_list_recurring_action_items": "recurring_action_items", "bublex_list_product_highlights": "product_highlights",
    "bublex_list_note_templates": "note_templates", "bublex_list_saved_views": "saved_views",
    "bublex_list_playbooks": "playbooks", "bublex_list_linkedin_contacts": "contacts",
    "bublex_list_linkedin_outreaches": "outreaches", "bublex_list_webhooks": "webhooks",
    "bublex_list_goals": "goals", "bublex_list_goal_suggestions": "suggestions", "bublex_list_archive": "archive",
}
FIELD_TOOLS = {
    "bublex_list_accounts", "bublex_list_notes", "bublex_list_action_items", "bublex_list_people",
    "bublex_list_customers", "bublex_list_opportunities",
}
DETAIL_TOOLS = {"bublex_list_accounts", "bublex_list_notes", "bublex_list_action_items", "bublex_list_people", "bublex_list_customers"}

# The read core (about 16 tools): what answers most questions and prepares a call.
READ_CORE = [
    "bublex_find", "bublex_get_account_overview", "bublex_get_person_overview", "bublex_get_customer_overview",
    "bublex_list_accounts", "bublex_list_people", "bublex_list_notes", "bublex_get_note", "bublex_search_notes",
    "bublex_list_action_items", "bublex_list_opportunities", "bublex_get_notifications",
    "bublex_check_duplicates", "bublex_suggest_note_metadata", "bublex_get_note_lineage", "bublex_get_meeting_brief",
]
# Day-to-day writes on top of the read core.
CORE_WRITE = [
    "bublex_get_formatting_guide", "bublex_create_note", "bublex_update_note", "bublex_create_action_item",
    "bublex_create_action_items", "bublex_update_action_item", "bublex_create_account", "bublex_update_account",
    "bublex_create_customer", "bublex_update_customer", "bublex_create_note_link", "bublex_create_opportunity",
    "bublex_update_opportunity",
]
# Settings, storage, backups, import/export and everything that deletes: not needed for daily work.
ADMIN_TOOLS = {
    "bublex_get_storage_info", "bublex_get_index_health", "bublex_get_ai_activity", "bublex_stop_ai_task", "bublex_reindex_notes",
    "bublex_list_backups", "bublex_get_update_status", "bublex_get_attachment_storage", "bublex_update_attachment_storage",
    "bublex_get_auto_archive_status", "bublex_update_auto_archive_settings", "bublex_run_auto_archive",
    "bublex_restore_auto_archived", "bublex_export_account", "bublex_import_account", "bublex_preview_account_import",
    "bublex_run_email_watcher", "bublex_get_email_capture_status", "bublex_get_voice_status", "bublex_get_sponsorship", "bublex_transcribe_audio",
    "bublex_import_personal_sources", "bublex_get_personal_sources", "bublex_get_account_matches", "bublex_delete_tag",
    "bublex_list_note_templates", "bublex_create_note_template", "bublex_update_note_template", "bublex_delete_note_template",
}
# Delete, import and maintenance: offered only while the switch ``mcp_admin_tools`` is on (Settings → Admin → Features).
# Every delete tool belongs to it as well (by kind, see ``mcp_features``). Read-only status tools, stopping a running
# AI task and bublex_get_sponsorship are NOT here: they stay reachable when the switch is off.
ADMIN_SWITCH_TOOLS = {
    "bublex_reindex_notes", "bublex_run_auto_archive", "bublex_restore_auto_archived",
    "bublex_update_auto_archive_settings", "bublex_update_attachment_storage", "bublex_update_goal_settings",
    "bublex_export_account", "bublex_import_account", "bublex_preview_account_import",
    "bublex_export_share", "bublex_preview_share_import", "bublex_import_share",
    "bublex_preview_csv_import", "bublex_import_csv", "bublex_import_contacts",
    "bublex_create_webhook", "bublex_update_webhook", "bublex_test_webhook",
}
ADMIN_TOOLS |= ADMIN_SWITCH_TOOLS
TOOLSETS = ("read", "core", "write", "admin", "all")

# kind "write" tools that remove or replace data
DESTRUCTIVE_WRITES = {"bublex_merge_notes"}
OPEN_WORLD = {"bublex_get_account_news", "bublex_get_update_status", "bublex_sync_tasks", "bublex_create_note_from_chat", "bublex_search_company_pages",
              "bublex_create_notebook_sources"}
_IDEMPOTENT_WRITES = {
    "bublex_archive", "bublex_restore", "bublex_stack_note", "bublex_unstack_note", "bublex_set_account_health",
    "bublex_dismiss_notification", "bublex_restore_notification", "bublex_snooze_notification",
    "bublex_restore_auto_archived", "bublex_reindex_notes", "bublex_run_auto_archive", "bublex_stop_ai_task",
}


def annotations_for(name: str, kind: str) -> Dict[str, Any]:
    """MCP tool annotations derived from the tool kind (read | write | delete)."""
    read = kind == "read"
    delete = kind == "delete"
    out = {"readOnlyHint": read, "destructiveHint": delete or name in DESTRUCTIVE_WRITES}
    if not read:  # the MCP spec gives idempotentHint a meaning only for tools that change something
        out["idempotentHint"] = delete or "_update_" in name or name in _IDEMPOTENT_WRITES
    if name in OPEN_WORLD:  # reaches outside this computer (git remote, public feeds)
        out["openWorldHint"] = True
    return out


def is_admin_tool(name: str, kind: str) -> bool:
    return name in ADMIN_TOOLS or kind == "delete"


def listed_spec(tool: Dict[str, Any], kind: str) -> Dict[str, Any]:
    """One tool as tools/list sends it: with annotations, and without an empty ``required`` list."""
    schema = tool.get("inputSchema") or {}
    if "required" in schema and not schema["required"]:
        schema = {k: v for k, v in schema.items() if k != "required"}
    return {**tool, "inputSchema": schema, "annotations": annotations_for(tool["name"], kind)}


def spec_tokens(spec: Dict[str, Any]) -> int:
    """About how many tokens one listed tool costs a model: characters of the compact JSON / 4. An estimate (models
    count differently), good for comparing tools and switches."""
    import json

    return -(-len(json.dumps(spec, separators=(",", ":"), ensure_ascii=False)) // 4)


def toolset_names(spec: Optional[str], tools: List[Dict[str, Any]], kind_of: Callable[[str], str]) -> Set[str]:
    parts = [p.strip().lower() for p in str(spec or "all").split(",") if p.strip()] or ["all"]
    unknown = [p for p in parts if p not in TOOLSETS]
    if unknown:
        raise InvalidParams(f"Unknown toolset '{unknown[0]}'. Use one of: {', '.join(TOOLSETS)} (comma separated to combine).")
    all_names = {t["name"] for t in tools}
    names: Set[str] = set()
    for part in parts:
        if part == "read":
            names |= set(READ_CORE)
        elif part == "core":
            names |= set(READ_CORE) | set(CORE_WRITE)
        elif part == "write":
            names |= {n for n in all_names if not is_admin_tool(n, kind_of(n))}
        elif part == "admin":
            names |= {n for n in all_names if is_admin_tool(n, kind_of(n))}
        else:
            names |= all_names
    return names & all_names


# --------------------------------------------------------------------------- schema and handler wiring

_ACCOUNT_PROP = {
    "type": "string",
    "description": "Account name or id, instead of account_id; must match one account.",
}
_ASSIGNEES_PROP = {
    "type": "array",
    "items": {"type": ["string", "integer"]},
    "description": "People by name or id, added to assigned_person_ids.",
}
_PERSON_NAMES_PROP = {
    "type": "array",
    "items": {"type": "string"},
    "description": "People by name, added to person_ids.",
}
_FIELDS_PROP = {"type": "array", "items": {"type": "string"}, "description": "Only these fields per row (id always)."}
_DETAIL_PROP = {"type": "boolean", "default": False, "description": "Full rows with every field; default compact rows."}
_SKIP_PROP = {"type": "integer", "minimum": 0, "default": 0}

NEEDS_ACCOUNT: Set[str] = set()


def augment_schemas(tools: List[Dict[str, Any]]) -> None:
    """Add the name arguments, paging and projection arguments to the tool schemas (in place, idempotent)."""
    for tool in tools:
        name = tool["name"]
        schema = tool["inputSchema"]
        props = schema["properties"]
        if name in NAME_ACCOUNT_TOOLS and "account" not in props:
            props["account"] = dict(_ACCOUNT_PROP)
            if "account_id" in (schema.get("required") or []):
                schema["required"] = [k for k in schema["required"] if k != "account_id"]
                NEEDS_ACCOUNT.add(name)
        if name in ASSIGNEE_TOOLS and "assignees" not in props:
            props["assignees"] = dict(_ASSIGNEES_PROP)
        if name in PERSON_NAME_FILTER_TOOLS and "person_names" not in props:
            props["person_names"] = dict(_PERSON_NAMES_PROP)
        if name in FIELD_TOOLS and "fields" not in props:
            props["fields"] = dict(_FIELDS_PROP)
        if name in DETAIL_TOOLS and "detail" not in props:
            props["detail"] = dict(_DETAIL_PROP)
        if name in LIST_KEYS and name != "bublex_search_notes":
            if "skip" not in props:
                props["skip"] = dict(_SKIP_PROP)
            if "limit" not in props:
                props["limit"] = {"type": "integer", "minimum": 1, "maximum": MAX_PAGE, "default": 100}


def _name_wrapper(name: str, handler: Callable[[Session, Dict[str, Any]], Dict[str, Any]]):
    person_key = "person_ids" if name.startswith("bublex_list_") or name == "bublex_search_notes" else "assigned_person_ids"

    def run(db: Session, args: Dict[str, Any]) -> Dict[str, Any]:
        args = apply_names(db, args, person_key)
        if name in NEEDS_ACCOUNT and args.get("account_id") in (None, ""):
            raise ValueError("Pass account (name) or account_id.")
        return handler(db, args)

    run.__name__ = getattr(handler, "__name__", name)
    return run


def _envelope_wrapper(name: str, key: str, handler: Callable[[Session, Dict[str, Any]], Dict[str, Any]], default_limit: int):
    def run(db: Session, args: Dict[str, Any]) -> Dict[str, Any]:
        result = handler(db, args)
        rows = result.get(key) if isinstance(result, dict) else None
        if not isinstance(rows, list):
            return result
        result = {k: v for k, v in result.items() if k not in (key, "count", "truncated")}
        total, skip = result.pop("total", None), result.pop("skip", None)
        result.pop("has_more", None)
        result.pop("next_skip", None)
        if total is None:  # the handler returned everything: page here
            skip = _clamp_skip(args.get("skip"))
            limit = _clamp_limit(args.get("limit"), default_limit)
            total = len(rows)
            rows = rows[skip:skip + limit]
        skip = skip or 0
        fields = args.get("fields")
        if isinstance(fields, list) and fields and name in FIELD_TOOLS:
            wanted = ["id", *[f for f in fields if isinstance(f, str)]]
            rows = [{k: row[k] for k in wanted if k in row} if isinstance(row, dict) else row for row in rows]
        end = skip + len(rows)
        return {"items": rows, "total": total, "skip": skip, "has_more": end < total,
                "next_skip": end if end < total else None, "entity": key, **result}

    run.__name__ = getattr(handler, "__name__", name)
    return run


def _clamp_skip(value: Any) -> int:
    try:
        return max(0, int(value))
    except (TypeError, ValueError):
        return 0


def _clamp_limit(value: Any, default: int) -> int:
    try:
        parsed = int(value)
    except (TypeError, ValueError):
        parsed = default
    return max(1, min(parsed, MAX_PAGE))


def wrap_handlers(tools: List[Dict[str, Any]], handlers: Dict[str, Callable]) -> None:
    """Wrap the handlers: name resolution first, then the list envelope. Call once, after augment_schemas."""
    by_name = {t["name"]: t for t in tools}
    for name in list(handlers):
        if name not in by_name:
            continue
        handler = handlers[name]
        if getattr(handler, "_mcp_wrapped", False):
            continue
        if name in NAME_ACCOUNT_TOOLS | ASSIGNEE_TOOLS | PERSON_NAME_FILTER_TOOLS:
            handler = _name_wrapper(name, handler)
        if name in LIST_KEYS:
            props = by_name[name]["inputSchema"]["properties"]
            default = int((props.get("limit") or {}).get("default") or 100)
            handler = _envelope_wrapper(name, LIST_KEYS[name], handler, default)
        handler._mcp_wrapped = True  # type: ignore[attr-defined]
        handlers[name] = handler


# --------------------------------------------------------------------------- short descriptions

MAX_DESCRIPTION = 300


def shorten_descriptions(tools: List[Dict[str, Any]], limit: int = MAX_DESCRIPTION) -> None:
    """Cut long tool descriptions at a sentence end (argument details live in the input schema, the formatting rules in
    bublex_get_formatting_guide). The start of the text says what the tool does; a pointer sentence to the formatting
    guide is kept."""
    for tool in tools:
        text = tool["description"]
        if len(text) <= limit:
            continue
        sentences = [x.strip() for x in text.split(". ") if x.strip()]
        pointer = next((x for x in sentences if "bublex_get_formatting_guide" in x), None)
        out = ""
        for sentence in sentences:
            if sentence == pointer:
                continue
            candidate = (out + " " + sentence.rstrip(".") + ".").strip()
            if len(candidate) > limit and out:
                break
            out = candidate
        if len(out) > limit + 60:  # a single very long first sentence: cut at the last clause break
            head = out[:limit + 60]
            cut = max(head.rfind("; "), head.rfind(", "), head.rfind(" ("))
            out = (head[:cut] if cut > limit // 2 else head.rsplit(" ", 1)[0]).rstrip(",;: ") + "."
        tool["description"] = (out + (" " + pointer.rstrip(".") + "." if pointer else "")).strip()
