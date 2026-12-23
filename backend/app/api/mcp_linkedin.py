"""
MCP tools for LinkedIn outreach
===============================

Same behaviour as ``api/linkedin.py`` (the handlers call its functions); every tool fails with a
clear message while the feature flag ``linkedin_outreach`` is off.

* ``bublex_list_linkedin_contacts``        contacts of an account with status, TL;DR and their outreaches
* ``bublex_create_linkedin_contact``       add a person to track
* ``bublex_update_linkedin_contact``       status, name, title, LinkedIn URL, notes, linked customer contact
* ``bublex_update_linkedin_contact_info``  save pasted info about a person; the local model writes the TL;DR
* ``bublex_delete_linkedin_contact``       its outreaches are kept, unlinked
* ``bublex_list_linkedin_outreaches``      logged outreach messages (``account_id`` optional)
* ``bublex_create_linkedin_outreach``      log a message you wrote or sent yourself (no AI needed)
* ``bublex_update_linkedin_outreach``      change the message text
* ``bublex_delete_linkedin_outreach``
* ``bublex_get_linkedin_options``          prompts, templates and products you can pick for a draft
* ``bublex_generate_linkedin_outreach``    draft a message with the local model; it is NOT saved
                                              (save it with ``bublex_create_linkedin_outreach``)
"""
from typing import Any, Callable, Dict, List

from fastapi import HTTPException
from sqlalchemy.orm import Session

from app.features import is_enabled
from app.models.linkedin import LINKEDIN_CONTACT_STATUSES

_ID = {"type": "integer", "minimum": 1}
_STATUS = {"type": ["string", "null"], "enum": [*LINKEDIN_CONTACT_STATUSES, None]}


def _schema(properties: Dict[str, Any], required: List[str] = None) -> Dict[str, Any]:
    return {"type": "object", "properties": properties, "required": required or [], "additionalProperties": False}


def _call(db: Session, fn: Callable[[], Any]) -> Any:
    """Run a REST function; the flag check and HTTP errors become plain tool errors."""
    from app.api.linkedin import LINKEDIN_FLAG

    if not is_enabled(db, LINKEDIN_FLAG):
        raise ValueError("LinkedIn outreach is switched off (Settings -> Admin -> Features)")
    try:
        return fn()
    except HTTPException as exc:
        raise ValueError(str(exc.detail)) from exc


def _dump(model_cls: Any, obj: Any) -> Dict[str, Any]:
    return model_cls.model_validate(obj).model_dump(mode="json")


def _pick(args: Dict[str, Any], keys: List[str]) -> Dict[str, Any]:
    return {k: args[k] for k in keys if k in args}


def _same_profile(a: Any, b: Any) -> bool:
    key = lambda u: str(u or "").split("?")[0].rstrip("/").casefold().split("://")[-1].removeprefix("www.")  # noqa: E731
    return bool(a) and key(a) == key(b)


CONTACT_FIELDS = ["name", "title", "linkedin_url", "customer_id", "status", "notes"]
GENERATE_FIELDS = [
    "account_id", "prompt_id", "template_ids", "product_ids", "include_account_details", "note_ids",
    "contact_id", "recipient_name", "recipient_title", "additional_context", "language",
]


def _list_contacts(db: Session, args: Dict[str, Any]) -> Dict[str, Any]:
    from app.api import linkedin as api

    rows = _call(db, lambda: api.list_contacts(args.get("account_id"), bool(args.get("include_private")), bool(args.get("follow_up_due")), db))
    return {"contacts": [_dump(api.ContactResponse, c) for c in rows]}


def _create_contact(db: Session, args: Dict[str, Any]) -> Dict[str, Any]:
    from app.api import linkedin as api

    payload = api.ContactCreate(**_pick(args, ["account_id", *CONTACT_FIELDS]))
    if not args.get("allow_duplicate"):
        rows = _call(db, lambda: api.list_contacts(payload.account_id, True, False, db))
        same = next((c for c in rows if c.name.strip().casefold() == payload.name.strip().casefold()
                     or (payload.linkedin_url and _same_profile(c.linkedin_url, payload.linkedin_url))), None)
        if same:
            return {"created": False, "reason": "This person is already tracked on the account; use bublex_update_linkedin_contact or pass allow_duplicate",
                    **_dump(api.ContactResponse, same)}
    return _dump(api.ContactResponse, _call(db, lambda: api.create_contact(payload, db)))


def _update_contact(db: Session, args: Dict[str, Any]) -> Dict[str, Any]:
    from app.api import linkedin as api

    payload = api.ContactUpdate(**_pick(args, CONTACT_FIELDS))
    contact_id = int(args["contact_id"])
    return _dump(api.ContactResponse, _call(db, lambda: api.update_contact(contact_id, payload, db)))


def _update_contact_info(db: Session, args: Dict[str, Any]) -> Dict[str, Any]:
    from app.api import linkedin as api

    payload = api.ContactInfoUpdate(info=args.get("info"))
    contact_id = int(args["contact_id"])
    return _dump(api.ContactResponse, _call(db, lambda: api.update_contact_info(contact_id, payload, db)))


def _delete_contact(db: Session, args: Dict[str, Any]) -> Dict[str, Any]:
    from app.api import linkedin as api

    contact_id = int(args["contact_id"])
    _call(db, lambda: api.delete_contact(contact_id, db))
    return {"deleted": True, "resource": "linkedin_contact", "contact_id": contact_id}


def _list_outreaches(db: Session, args: Dict[str, Any]) -> Dict[str, Any]:
    from app.api import linkedin as api

    rows = _call(db, lambda: api.list_outreaches(args.get("account_id"), bool(args.get("include_private")), db))
    return {"outreaches": [r.model_dump(mode="json") for r in rows]}


def _create_outreach(db: Session, args: Dict[str, Any]) -> Dict[str, Any]:
    from app.api import linkedin as api

    keys = ["account_id", "contact_id", "message", "prompt_name", "template_names", "product_names", "llm_model_used", "sent_on"]
    payload = api.OutreachCreate(**_pick(args, keys))
    return _call(db, lambda: api.create_outreach(payload, db)).model_dump(mode="json")


def _update_outreach(db: Session, args: Dict[str, Any]) -> Dict[str, Any]:
    from app.api import linkedin as api

    payload = api.OutreachUpdate(**_pick(args, ["message"]))
    outreach_id = int(args["outreach_id"])
    return _call(db, lambda: api.update_outreach(outreach_id, payload, db)).model_dump(mode="json")


def _delete_outreach(db: Session, args: Dict[str, Any]) -> Dict[str, Any]:
    from app.api import linkedin as api

    outreach_id = int(args["outreach_id"])
    _call(db, lambda: api.delete_outreach(outreach_id, db))
    return {"deleted": True, "resource": "linkedin_outreach", "outreach_id": outreach_id}


def _get_options(db: Session, args: Dict[str, Any]) -> Dict[str, Any]:
    from app.models.ai_settings import (
        load_linkedin_outreach_prompts, load_linkedin_outreach_products, load_linkedin_outreach_templates,
    )
    from app.services.ollama_service import OllamaService

    def read() -> Dict[str, Any]:
        s = OllamaService._get_db_settings()
        names = lambda items: [{"id": i["id"], "name": i["name"]} for i in items]  # noqa: E731
        return {
            "prompts": names(load_linkedin_outreach_prompts(s.linkedin_outreach_prompts if s else None)),
            "templates": names(load_linkedin_outreach_templates(s.linkedin_outreach_templates if s else None)),
            "products": names(load_linkedin_outreach_products(s.linkedin_outreach_products if s else None)),
            "contact_statuses": list(LINKEDIN_CONTACT_STATUSES),
        }

    return _call(db, read)


def _generate_outreach(db: Session, args: Dict[str, Any]) -> Dict[str, Any]:
    from app.api import linkedin as api

    request = api.GenerateRequest(**_pick(args, GENERATE_FIELDS))
    result = _call(db, lambda: api.generate_outreach(request, db)).model_dump(mode="json")
    result["saved"] = False
    return result


LINKEDIN_TOOLS: List[Dict[str, Any]] = [
    {
        "name": "bublex_list_linkedin_contacts",
        "description": (
            "List the LinkedIn contacts of an account (all accounts without account_id): name, title, URL, "
            "status, notes, pasted info with its TL;DR, logged outreaches, and follow_up (why it is "
            "the user's turn to write: reply, first_message or nudge). follow_up_due: only those, most urgent first."
        ),
        "inputSchema": _schema({"account_id": _ID, "include_private": {"type": "boolean", "default": False, "description": "Without account_id: also personal accounts."},
                                "follow_up_due": {"type": "boolean"}}),
    },
    {
        "name": "bublex_create_linkedin_contact",
        "description": "Add a person to track for LinkedIn outreach on an account. status is optional (set automatically to sent when the first outreach is logged). A person already tracked there (same name or profile) is returned instead.",
        "inputSchema": _schema(
            {
                "account_id": _ID,
                "name": {"type": "string", "minLength": 1},
                "title": {"type": ["string", "null"]},
                "linkedin_url": {"type": ["string", "null"]},
                "customer_id": {"type": ["integer", "null"], "description": "Link to a customer contact of the account."},
                "status": _STATUS,
                "notes": {"type": ["string", "null"]},
                "allow_duplicate": {"type": "boolean"},
            },
            ["account_id", "name"],
        ),
    },
    {
        "name": "bublex_update_linkedin_contact",
        "description": "Update a LinkedIn contact: status (null clears it), name, title, LinkedIn URL, notes or the linked customer contact. Only given fields change.",
        "inputSchema": _schema(
            {
                "contact_id": _ID,
                "name": {"type": "string", "minLength": 1},
                "title": {"type": ["string", "null"]},
                "linkedin_url": {"type": ["string", "null"]},
                "customer_id": {"type": ["integer", "null"]},
                "status": _STATUS,
                "notes": {"type": ["string", "null"]},
            },
            ["contact_id"],
        ),
    },
    {
        "name": "bublex_update_linkedin_contact_info",
        "description": (
            "Save pasted info about a LinkedIn contact (profile, posts, CV). The local model condenses it into a TL;DR "
            "for drafting outreach. Nothing is saved if the summary fails. An empty info clears both."
        ),
        "inputSchema": _schema({"contact_id": _ID, "info": {"type": ["string", "null"]}}, ["contact_id"]),
    },
    {
        "name": "bublex_delete_linkedin_contact",
        "description": "Delete a LinkedIn contact. Its logged outreaches are kept and unlinked.",
        "inputSchema": _schema({"contact_id": _ID}, ["contact_id"]),
    },
    {
        "name": "bublex_list_linkedin_outreaches",
        "description": "List logged LinkedIn outreach messages, newest first (all accounts without account_id).",
        "inputSchema": _schema({"account_id": _ID, "include_private": {"type": "boolean", "default": False, "description": "Without account_id: also personal accounts."}}),
    },
    {
        "name": "bublex_create_linkedin_outreach",
        "description": (
            "Log a LinkedIn outreach message: one the user sent themself (account_id and message) or a "
            "generated draft (also pass prompt_name, template_names, product_names, llm_model_used from bublex_generate_linkedin_outreach). "
            "With contact_id the message is linked to that person and a contact without status becomes sent."
        ),
        "inputSchema": _schema(
            {
                "account_id": _ID,
                "message": {"type": "string", "minLength": 1},
                "contact_id": {"type": ["integer", "null"]},
                "prompt_name": {"type": ["string", "null"]},
                "template_names": {"type": ["string", "null"]},
                "product_names": {"type": ["string", "null"]},
                "llm_model_used": {"type": ["string", "null"]},
                "sent_on": {"type": "string", "description": "YYYY-MM-DD when it was sent before today."},
            },
            ["account_id", "message"],
        ),
    },
    {
        "name": "bublex_update_linkedin_outreach",
        "description": "Change the text of a logged outreach. The recipient stays fixed once saved.",
        "inputSchema": _schema({"outreach_id": _ID, "message": {"type": "string", "minLength": 1}}, ["outreach_id", "message"]),
    },
    {
        "name": "bublex_delete_linkedin_outreach",
        "description": "Delete a logged LinkedIn outreach.",
        "inputSchema": _schema({"outreach_id": _ID}, ["outreach_id"]),
    },
    {
        "name": "bublex_get_linkedin_options",
        "description": "The prompts, templates and products (id and name) that bublex_generate_linkedin_outreach accepts, plus the contact statuses.",
        "inputSchema": _schema({}),
    },
    {
        "name": "bublex_generate_linkedin_outreach",
        "description": (
            "Draft a LinkedIn outreach message with the local model from a prompt, optional templates and products, and the account context "
            "(archived and sensitive notes are never used). Give contact_id (earlier outreaches and the contact's TL;DR are used for follow-ups) "
            "or recipient_name/recipient_title. Returns the draft only, it is NOT saved: log it with bublex_create_linkedin_outreach."
        ),
        "inputSchema": _schema(
            {
                "account_id": _ID,
                "prompt_id": {"type": "string", "description": "Id from bublex_get_linkedin_options."},
                "template_ids": {"type": "array", "items": {"type": "string"}},
                "product_ids": {"type": "array", "items": {"type": "string"}},
                "include_account_details": {"type": "boolean", "default": True},
                "note_ids": {"type": "array", "items": {"type": "integer"}, "description": "Notes to use as context; omit for the default selection."},
                "contact_id": {"type": ["integer", "null"]},
                "recipient_name": {"type": ["string", "null"]},
                "recipient_title": {"type": ["string", "null"]},
                "additional_context": {"type": ["string", "null"]},
                "language": {"type": "string", "enum": ["de", "en"], "default": "de"},
            },
            ["account_id", "prompt_id"],
        ),
    },
]

# REST endpoint -> MCP tool (checked by test_mcp_parity.py).
ENDPOINT_TOOLS: Dict[str, str] = {
    "POST /linkedin/generate": "bublex_generate_linkedin_outreach",
    "GET /linkedin/contacts": "bublex_list_linkedin_contacts",
    "POST /linkedin/contacts": "bublex_create_linkedin_contact",
    "PUT /linkedin/contacts/{contact_id}": "bublex_update_linkedin_contact",
    "DELETE /linkedin/contacts/{contact_id}": "bublex_delete_linkedin_contact",
    "PUT /linkedin/contacts/{contact_id}/info": "bublex_update_linkedin_contact_info",
    "GET /linkedin/outreaches": "bublex_list_linkedin_outreaches",
    "POST /linkedin/outreaches": "bublex_create_linkedin_outreach",
    "PUT /linkedin/outreaches/{outreach_id}": "bublex_update_linkedin_outreach",
    "DELETE /linkedin/outreaches/{outreach_id}": "bublex_delete_linkedin_outreach",
}

LINKEDIN_HANDLERS: Dict[str, Callable[[Session, Dict[str, Any]], Dict[str, Any]]] = {
    "bublex_list_linkedin_contacts": _list_contacts,
    "bublex_create_linkedin_contact": _create_contact,
    "bublex_update_linkedin_contact": _update_contact,
    "bublex_update_linkedin_contact_info": _update_contact_info,
    "bublex_delete_linkedin_contact": _delete_contact,
    "bublex_list_linkedin_outreaches": _list_outreaches,
    "bublex_create_linkedin_outreach": _create_outreach,
    "bublex_update_linkedin_outreach": _update_outreach,
    "bublex_delete_linkedin_outreach": _delete_outreach,
    "bublex_get_linkedin_options": _get_options,
    "bublex_generate_linkedin_outreach": _generate_outreach,
}
