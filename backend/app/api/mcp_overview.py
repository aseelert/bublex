"""Compact, relationship-aware read tools for the Bublex MCP server.

The base MCP tools return one resource type per call, so a question like "what are the
latest notes and activities for Lena and Alexander?" needed many calls and tens of
kilobytes of JSON. The tools here answer such questions in one call:

- bublex_find                  resolve a name to accounts / people / customers / notes
- bublex_get_person_overview   people: accounts, latest notes, activities (by name or id)
- bublex_get_account_overview  account: team, customers, latest notes, activities
- bublex_get_customer_overview customer contacts: accounts, latest notes, activities
- bublex_get_note_lineage      note: linked notes graph + linked activities with due dates
- bublex_get_related_notes     notes whose meaning is close to a note (suggestions, titles only, read-only)
- bublex_check_duplicates     existing note / person / customer / opportunity that looks like a new one (read-only)
- bublex_suggest_note_metadata tags, people and customer contacts found in a note's text (read-only)
- bublex_get_notifications     the Today digest: overdue / due-soon activities, stale accounts and opportunities,
                                 search-index problems (read-only); bublex_dismiss_notification,
                                 bublex_snooze_notification and bublex_restore_notification change what it shows

- bublex_get_cleanup           things to tidy: notes without people, contacts without title / e-mail, duplicate
                                 contacts, opportunities without a note, Salesforce links without a stage, overdue
                                 activities, unreadable files (read-only; the fixes are the normal update tools)

Names are matched case-insensitively and accent-insensitively ("huempel" finds "Hümpel"),
and a first name alone is enough. Only the best-matching tier is returned; weaker matches
are listed by name in `also_matched`.

This module must not import app.api.mcp (mcp imports this module).
"""
from __future__ import annotations

import re
import unicodedata
from datetime import date, datetime
from typing import Any, Dict, List, Optional, Tuple

from sqlalchemy import func
from sqlalchemy.orm import Session, joinedload

from app.models.account import Account as AccountModel
from app.models.action_item import (
    ActionItem as ActionItemModel,
    ActionItemPerson,
    ActionItemStatus,
)
from app.models.customer import Customer as CustomerModel
from app.models.note import Note as NoteModel, NoteAssignment
from app.models.person import Person as PersonModel
from app.services.archive_filter import apply_archive_flags, exclude_archived_accounts, exclude_personal_accounts, not_personal_clause
from app.services.note_redaction import redact_note_fields
from app.services.note_lineage import DEFAULT_DEPTH, MAX_DEPTH, build_note_lineage

MAX_LIST = 25
from app.services.counts import OPEN_STATUSES as ACTIVE_STATUSES  # noqa: E402  (the one definition of "open")


def _schema(properties: Dict[str, Any], required: Optional[List[str]] = None) -> Dict[str, Any]:
    return {"type": "object", "properties": properties, "required": required or [], "additionalProperties": False}


# --------------------------------------------------------------------------- matching


def _fold(text: str) -> Tuple[str, str]:
    """Return (accent-stripped, german-transliterated) lowercase forms of `text`."""
    lowered = (text or "").casefold()
    german = lowered.replace("ä", "ae").replace("ö", "oe").replace("ü", "ue").replace("ß", "ss")
    plain = "".join(
        ch for ch in unicodedata.normalize("NFKD", lowered.replace("ß", "ss")) if not unicodedata.combining(ch)
    )
    return plain, german


def name_score(query: str, name: str) -> Optional[int]:
    """Lower is better; None means no match. All query words must appear in the name."""
    tokens = [t for t in query.split() if t]
    if not tokens:
        return None
    name_plain, name_german = _fold(name)
    plain_words, german_words = name_plain.split(), name_german.split()
    score = 0
    for token in tokens:
        token_plain, token_german = _fold(token)
        if token_plain not in name_plain and token_german not in name_german:
            return None
        starts = any(w.startswith(token_plain) for w in plain_words) or any(w.startswith(token_german) for w in german_words)
        score += 0 if starts else 1
    return -1 if _fold(query.strip())[0] == name_plain else score


def best_matches(query: str, rows: List[Any], name_of=lambda r: r.name, limit: int = 5) -> Tuple[List[Any], List[Any]]:
    """Best-scoring tier of `rows` (capped at `limit`) plus the weaker matches."""
    scored = [(s, name_of(r).casefold(), r) for r in rows if (s := name_score(query, name_of(r))) is not None]
    scored.sort(key=lambda item: (item[0], item[1]))
    if not scored:
        return [], []
    best = scored[0][0]
    top = [r for s, _, r in scored if s == best]
    rest = [r for s, _, r in scored if s != best]
    return top[:limit], rest + top[limit:]


# ------------------------------------------------------------------------ serializers


def _day(value: Any) -> Optional[str]:
    if isinstance(value, datetime):
        return value.replace(microsecond=0).isoformat(sep=" ")
    if isinstance(value, date):
        return value.isoformat()
    return value


def _clamp(value: Any, default: int, maximum: int = MAX_LIST) -> int:
    try:
        parsed = int(value)
    except (TypeError, ValueError):
        parsed = default
    return max(1, min(parsed, maximum))


def _preview(text: Optional[str], size: int) -> Optional[str]:
    if not text:
        return None
    flat = re.sub(r"\s+", " ", re.sub(r"[#>*_`~]+", " ", text)).strip()
    return flat if len(flat) <= size else flat[: size - 1].rstrip() + "…"


def person_ref(person: PersonModel) -> Dict[str, Any]:
    role = person.role.name if person.role else person.role_type
    return {"id": person.id, "name": person.name, "role": role}


def ref(row: Any) -> Dict[str, Any]:
    """Compact reference to a person or customer contact: id and name only (no e-mail or phone)."""
    return {"id": row.id, "name": row.name}


def note_row(note: NoteModel, preview: int = 200) -> Dict[str, Any]:
    row = {
        "id": note.id,
        "title": note.title,
        "account": {"id": note.account_id, "name": note.account.name if note.account else None},
        "updated_at": _day(note.updated_at),
        "meeting_type": note.meeting_type,
        "tags": [tag.tag_name for tag in note.tags],
        "people": [ref(a.person) for a in note.assignments if a.person],
        "customers": [ref(c) for c in note.assigned_customers],
        "is_sensitive": bool(note.is_sensitive),
        "is_pinned": bool(note.is_pinned),
    }
    # Sensitive notes never leak content through the compact views; use bublex_get_note.
    row["preview"] = _preview(note.content, preview)
    return redact_note_fields(row, note)


def is_overdue(item: ActionItemModel) -> bool:
    return bool(item.due_date and item.due_date < date.today() and item.status in ACTIVE_STATUSES)


def activity_row(item: ActionItemModel, preview: int = 160) -> Dict[str, Any]:
    status = item.status.value if isinstance(item.status, ActionItemStatus) else item.status
    return {
        "id": item.id,
        "title": item.title,
        "status": status,
        "due_date": _day(item.due_date),
        "overdue": is_overdue(item),
        "account": {"id": item.account_id, "name": item.account.name if item.account else None},
        "owners": [ref(a.person) for a in item.person_assignments if a.person],
        "customers": [ref(c) for c in item.assigned_customers],
        "note_ids": [a.note_id for a in item.note_assignments],
        "is_archived": bool(item.is_archived),
        "archived_by": item.archived_by,
        "completed_at": item.completed_at.isoformat() if item.completed_at else None,
        "preview": _preview(item.description, preview),
    }


def _notes_q(db: Session):
    return db.query(NoteModel).options(
        joinedload(NoteModel.account),
        joinedload(NoteModel.assignments).joinedload(NoteAssignment.person),
        joinedload(NoteModel.assigned_customers),
        joinedload(NoteModel.tags),
    )


def _items_q(db: Session):
    return db.query(ActionItemModel).options(
        joinedload(ActionItemModel.account),
        joinedload(ActionItemModel.person_assignments).joinedload(ActionItemPerson.person),
        joinedload(ActionItemModel.assigned_customers),
        joinedload(ActionItemModel.note_assignments),
    )


def _status_counts(db: Session, *filters: Any, join: Any = None) -> Dict[str, int]:
    query = db.query(ActionItemModel.status, func.count(ActionItemModel.id))
    if join is not None:
        query = query.join(*join)
    rows = query.filter(*filters).group_by(ActionItemModel.status).all()
    counts = {s.value: 0 for s in ActionItemStatus}
    for status, count in rows:
        counts[status.value if isinstance(status, ActionItemStatus) else str(status)] = count
    counts["total"] = sum(counts.values())
    return counts


def _activities(db: Session, base_filters: List[Any], limit: int, join: Any = None) -> List[Dict[str, Any]]:
    """Active items first (soonest due first), then the most recently touched closed ones."""

    def query():
        q = _items_q(db)
        if join is not None:
            q = q.join(*join)
        return q.filter(*base_filters)

    active = (
        query()
        .filter(ActionItemModel.status.in_(ACTIVE_STATUSES))
        .order_by(ActionItemModel.due_date.is_(None), ActionItemModel.due_date.asc(), ActionItemModel.id.asc())
        .limit(limit)
        .all()
    )
    rows = list(active)
    if len(rows) < limit:
        closed = (
            query()
            .filter(~ActionItemModel.status.in_(ACTIVE_STATUSES))
            .order_by(ActionItemModel.updated_at.desc(), ActionItemModel.id.desc())
            .limit(limit - len(rows))
            .all()
        )
        rows.extend(closed)
    return [activity_row(item) for item in rows]


# ------------------------------------------------------------------------------ tools


def _find(db: Session, args: Dict[str, Any]) -> Dict[str, Any]:
    query = str(args.get("query", "")).strip()
    if not query:
        raise ValueError("query is required")
    types = set(args.get("types") or ["accounts", "people", "customers", "notes"])
    limit = _clamp(args.get("limit"), 5, 20)
    include_archived = bool(args.get("include_archived"))
    include_private = bool(args.get("include_private"))
    out: Dict[str, Any] = {"query": query}

    if "accounts" in types:
        accounts = apply_archive_flags(db.query(AccountModel), AccountModel, include_archived)
        if not include_private:  # personal accounts only on request
            accounts = accounts.filter(AccountModel.is_personal.is_(False))
        top, rest = best_matches(query, accounts.all(), limit=limit)
        out["accounts"] = [{"id": a.id, "name": a.name, "region": a.regional_zuordnung} for a in top]
        if rest:
            out["accounts_also_matched"] = [a.name for a in rest[:10]]
    if "people" in types:
        people = apply_archive_flags(db.query(PersonModel).options(joinedload(PersonModel.role), joinedload(PersonModel.accounts)), PersonModel, include_archived).all()
        top, rest = best_matches(query, people, limit=limit)
        out["people"] = [{**person_ref(p), "account_count": len(p.accounts)} for p in top]
        if rest:
            out["people_also_matched"] = [p.name for p in rest[:10]]
    if "customers" in types:
        customers = apply_archive_flags(db.query(CustomerModel).options(joinedload(CustomerModel.accounts)), CustomerModel, include_archived).all()
        top, rest = best_matches(query, customers, limit=limit)
        out["customers"] = [
            {"id": c.id, "name": c.name, "title": c.title, "accounts": [a.name for a in c.accounts]} for c in top
        ]
        if rest:
            out["customers_also_matched"] = [c.name for c in rest[:10]]
    if "notes" in types:
        q = exclude_personal_accounts(exclude_archived_accounts(
            db.query(NoteModel).options(joinedload(NoteModel.account)).filter(NoteModel.is_archived.is_(False)),
            NoteModel.account_id, include_archived,
        ), NoteModel.account_id, include_private)
        for token in query.split():
            q = q.filter(NoteModel.title.ilike(f"%{token}%"))
        out["notes"] = [
            {"id": n.id, "title": n.title, "account": n.account.name if n.account else None, "updated_at": _day(n.updated_at)}
            for n in q.order_by(NoteModel.updated_at.desc()).limit(limit).all()
        ]
    return out


def _resolve(db: Session, model: Any, names: List[str], ids: List[int], max_matches: int, options: List[Any]) -> List[Dict[str, Any]]:
    """Turn names/ids into [{query, rows, also_matched}] groups."""
    groups: List[Dict[str, Any]] = []
    if names:
        everyone = db.query(model).options(*options).all()
        for name in names:
            top, rest = best_matches(str(name), everyone, limit=max_matches)
            groups.append({"query": str(name), "rows": top, "also_matched": [r.name for r in rest[:10]]})
    if ids:
        rows = db.query(model).options(*options).filter(model.id.in_(ids)).all()
        found = {r.id for r in rows}
        for missing in [i for i in ids if i not in found]:
            groups.append({"query": f"id:{missing}", "rows": [], "also_matched": []})
        for row in rows:
            groups.append({"query": f"id:{row.id}", "rows": [row], "also_matched": []})
    return groups


def _hint(groups: List[Dict[str, Any]], what: str, id_arg: str) -> Optional[str]:
    messages = []
    for g in groups:
        if len(g["rows"]) > 1:
            names = ", ".join(f"{r.name} (id {r.id})" for r in g["rows"])
            messages.append(f"'{g['query']}' matches {len(g['rows'])} {what}: {names}. Pass {id_arg} to pick one.")
        elif not g["rows"]:
            messages.append(f"No {what[:-1] if what.endswith('s') else what} found for '{g['query']}'.")
    return " ".join(messages) or None


def _get_person_overview(db: Session, args: Dict[str, Any]) -> Dict[str, Any]:
    names = [n for n in (args.get("names") or []) if isinstance(n, str) and n.strip()]
    ids = [int(i) for i in (args.get("person_ids") or [])]
    if not names and not ids:
        raise ValueError("Provide names (e.g. [\"lena\", \"alexander\"]) and/or person_ids")
    notes_limit = _clamp(args.get("notes_limit"), 5)
    acts_limit = _clamp(args.get("activities_limit"), 5)
    max_matches = _clamp(args.get("max_matches"), 5, 10)
    with_account_notes = bool(args.get("include_account_notes", False))
    include_private = bool(args.get("include_private"))

    groups = _resolve(
        db, PersonModel, names, ids, max_matches, [joinedload(PersonModel.role), joinedload(PersonModel.accounts)]
    )
    results = []
    for group in groups:
        matches = []
        for person in group["rows"]:
            assigned_notes = [NoteAssignment.person_id == person.id, NoteModel.is_archived.is_(False), not_personal_clause(NoteModel.account_id, include_private)]
            notes = (
                _notes_q(db)
                .join(NoteAssignment, NoteAssignment.note_id == NoteModel.id)
                .filter(*assigned_notes)
                .order_by(NoteModel.updated_at.desc(), NoteModel.id.desc())
                .limit(notes_limit)
                .all()
            )
            notes_total = (
                db.query(func.count(NoteModel.id))
                .join(NoteAssignment, NoteAssignment.note_id == NoteModel.id)
                .filter(*assigned_notes)
                .scalar()
            )
            person_filter = [ActionItemPerson.person_id == person.id, ActionItemModel.is_archived.is_(False), not_personal_clause(ActionItemModel.account_id, include_private)]
            join = (ActionItemPerson, ActionItemPerson.action_item_id == ActionItemModel.id)
            entry: Dict[str, Any] = {
                "person": person_ref(person),
                "accounts": [{"id": a.id, "name": a.name} for a in sorted(person.accounts, key=lambda a: a.name)],
                "counts": {
                    "accounts": len(person.accounts),
                    "notes_assigned": notes_total,
                    "activities": _status_counts(db, *person_filter, join=join),
                },
                "latest_notes": [note_row(n) for n in notes],
                "activities": _activities(db, person_filter, acts_limit, join=join),
            }
            if with_account_notes:
                assigned_ids = {n.id for n in notes}
                account_notes = (
                    _notes_q(db)
                    .filter(NoteModel.account_id.in_([a.id for a in person.accounts if a.archived_at is None and (include_private or not a.is_personal)]), NoteModel.is_archived.is_(False))
                    .order_by(NoteModel.updated_at.desc(), NoteModel.id.desc())
                    .limit(notes_limit + len(assigned_ids))
                    .all()
                )
                entry["latest_account_notes"] = [note_row(n) for n in account_notes if n.id not in assigned_ids][:notes_limit]
            matches.append(entry)
        result: Dict[str, Any] = {"query": group["query"], "matches": matches}
        if group["also_matched"]:
            result["also_matched"] = group["also_matched"]
        results.append(result)
    return {"results": results, "hint": _hint(groups, "people", "person_ids")}


def _get_customer_overview(db: Session, args: Dict[str, Any]) -> Dict[str, Any]:
    names = [n for n in (args.get("names") or []) if isinstance(n, str) and n.strip()]
    ids = [int(i) for i in (args.get("customer_ids") or [])]
    if not names and not ids:
        raise ValueError("Provide names and/or customer_ids")
    notes_limit = _clamp(args.get("notes_limit"), 5)
    acts_limit = _clamp(args.get("activities_limit"), 5)
    max_matches = _clamp(args.get("max_matches"), 5, 10)
    include_private = bool(args.get("include_private"))

    groups = _resolve(db, CustomerModel, names, ids, max_matches, [joinedload(CustomerModel.accounts)])
    results = []
    for group in groups:
        matches = []
        for customer in group["rows"]:
            note_filter = [NoteModel.assigned_customers.any(CustomerModel.id == customer.id), NoteModel.is_archived.is_(False), not_personal_clause(NoteModel.account_id, include_private)]
            item_filter = [ActionItemModel.assigned_customers.any(CustomerModel.id == customer.id), ActionItemModel.is_archived.is_(False), not_personal_clause(ActionItemModel.account_id, include_private)]
            notes = _notes_q(db).filter(*note_filter).order_by(NoteModel.updated_at.desc()).limit(notes_limit).all()
            matches.append(
                {
                    "customer": {
                        "id": customer.id,
                        "name": customer.name,
                        "title": customer.title,
                        "email": customer.email,
                        "phone": customer.phone,
                    },
                    "accounts": [{"id": a.id, "name": a.name} for a in customer.accounts],
                    "counts": {
                        "notes": db.query(func.count(NoteModel.id)).filter(*note_filter).scalar(),
                        "activities": _status_counts(db, *item_filter),
                    },
                    "latest_notes": [note_row(n) for n in notes],
                    "activities": _activities(db, item_filter, acts_limit),
                }
            )
        result: Dict[str, Any] = {"query": group["query"], "matches": matches}
        if group["also_matched"]:
            result["also_matched"] = group["also_matched"]
        results.append(result)
    return {"results": results, "hint": _hint(groups, "customers", "customer_ids")}


def _get_account_overview(db: Session, args: Dict[str, Any]) -> Dict[str, Any]:
    options = [
        joinedload(AccountModel.assigned_persons).joinedload(PersonModel.role),
        joinedload(AccountModel.assigned_customers),
    ]
    account: Optional[AccountModel] = None
    if args.get("account_id"):
        account = db.query(AccountModel).options(*options).filter(AccountModel.id == int(args["account_id"])).first()
        if not account:
            raise ValueError("Account not found")
    elif str(args.get("name", "")).strip():
        top, rest = best_matches(str(args["name"]), db.query(AccountModel).options(*options).filter(AccountModel.archived_at.is_(None)).all(), limit=5)
        if not top:
            return {"candidates": [], "hint": f"No account found for '{args['name']}'."}
        if len(top) > 1:
            return {
                "candidates": [{"id": a.id, "name": a.name} for a in top],
                "hint": f"'{args['name']}' matches {len(top)} accounts. Call again with account_id.",
            }
        account = top[0]
    else:
        raise ValueError("Provide account_id or name")

    notes_limit = _clamp(args.get("notes_limit"), 5)
    acts_limit = _clamp(args.get("activities_limit"), 10)
    note_filter = [NoteModel.account_id == account.id, NoteModel.is_archived.is_(False)]
    item_filter = [ActionItemModel.account_id == account.id, ActionItemModel.is_archived.is_(False)]
    notes = _notes_q(db).filter(*note_filter).order_by(NoteModel.updated_at.desc(), NoteModel.id.desc()).limit(notes_limit).all()
    opportunities = account.salesforce_opportunities or []
    return {
        "account": {
            "id": account.id,
            "name": account.name,
            "region": account.regional_zuordnung,
            "city": account.location_city,
            "address": account.location_address,
        },
        "team": [person_ref(p) for p in sorted(account.assigned_persons, key=lambda p: ((p.role.name if p.role else "~"), p.name))],
        "customers": [
            {"id": c.id, "name": c.name, "title": c.title, "email": c.email} for c in account.assigned_customers
        ],
        "opportunities": [
            {
                "id": o.get("id"),
                "title": o.get("title"),
                "note_ids": o.get("note_ids", []),
                "stage": o.get("stage"),
                "outcome": o.get("outcome"),
                "amount": o.get("amount"),
                "currency": o.get("currency"),
                "last_checked": o.get("last_checked"),
            }
            for o in opportunities
        ],
        "counts": {
            "notes": db.query(func.count(NoteModel.id)).filter(*note_filter).scalar(),
            "activities": _status_counts(db, *item_filter),
        },
        "latest_notes": [note_row(n) for n in notes],
        "activities": _activities(db, item_filter, acts_limit),
    }


def _suggest_note_metadata(db: Session, args: Dict[str, Any]) -> Dict[str, Any]:
    """Suggest tags / people / customers for an existing note (note_id) or for free text (title, content).

    Read-only: apply the result with bublex_update_note. Sensitive notes are never analysed.
    """
    from app.services.metadata_suggestions import suggest_metadata

    note_id = args.get("note_id")
    if note_id is not None:
        note = _notes_q(db).filter(NoteModel.id == note_id).first()
        if not note:
            raise ValueError(f"Note {note_id} not found")
        if note.is_sensitive:
            return {"note_id": note.id, "sensitive": True, "tags": [], "people": [], "customers": [],
                    "hint": "Sensitive notes are not analysed."}
        result = suggest_metadata(
            db,
            title=note.title,
            content=note.content,
            tags=[t.tag_name for t in note.tags],
            person_ids=[a.person_id for a in note.assignments],
            customer_ids=[c.id for c in note.assigned_customers],
            account_id=note.account_id,
        )
        return {"note_id": note.id, "sensitive": False, **result}
    if not (args.get("title") or args.get("content")):
        raise ValueError("Pass note_id, or title and/or content")
    result = suggest_metadata(
        db,
        title=args.get("title"),
        content=args.get("content"),
        tags=args.get("tags") or [],
        person_ids=args.get("person_ids") or [],
        customer_ids=args.get("customer_ids") or [],
        account_id=args.get("account_id"),
    )
    return {"note_id": None, "sensitive": False, **result}


OVERVIEW_TOOLS: List[Dict[str, Any]] = [
    {
        "name": "bublex_find",
        "description": (
            "Resolve a name or keyword to Bublex accounts, people, customer contacts and note titles in ONE call. "
            "Start here when you only have a name. Matching ignores case and accents; a first name is enough."
        ),
        "inputSchema": _schema(
            {
                "query": {"type": "string", "minLength": 1},
                "types": {"type": "array", "items": {"type": "string", "enum": ["accounts", "people", "customers", "notes"]}},
                "limit": {"type": "integer", "minimum": 1, "maximum": 20, "default": 5},
                "include_archived": {"type": "boolean", "default": False, "description": "Also match archived accounts, people and customers (and notes of archived accounts)."},
                "include_private": {"type": "boolean", "default": False, "description": "Also match personal (private) accounts and notes of personal accounts; left out by default."},
            },
            ["query"],
        ),
    },
    {
        "name": "bublex_get_person_overview",
        "description": (
            "Everything about one or more people in ONE call: role, assigned accounts, latest notes they are assigned to, "
            "and their activities (open ones first, soonest due first) with status counts. Use for questions like "
            "'latest notes and activities for Lena and Alexander' or 'which accounts is Lena assigned to'. "
            "Pass first names or full names in `names`; ambiguous names return every match plus a hint, then narrow with "
            "`person_ids`. Set include_account_notes to also get the newest notes on the person's accounts."
        ),
        "inputSchema": _schema(
            {
                "names": {"type": "array", "items": {"type": "string"}},
                "person_ids": {"type": "array", "items": {"type": "integer"}},
                "notes_limit": {"type": "integer", "minimum": 1, "maximum": MAX_LIST, "default": 5},
                "activities_limit": {"type": "integer", "minimum": 1, "maximum": MAX_LIST, "default": 5},
                "include_account_notes": {"type": "boolean", "default": False},
                "max_matches": {"type": "integer", "minimum": 1, "maximum": 10, "default": 5},
                "include_private": {"type": "boolean", "default": False, "description": "Also count notes and activities of personal (private) accounts; left out by default."},
            }
        ),
    },
    {
        "name": "bublex_get_account_overview",
        "description": (
            "One account in ONE call: team (people with roles), customer contacts, Salesforce opportunities, latest notes "
            "and activities (open first) with counts. Accepts an account_id or a (partial) name."
        ),
        "inputSchema": _schema(
            {
                "account_id": {"type": "integer", "minimum": 1},
                "name": {"type": "string"},
                "notes_limit": {"type": "integer", "minimum": 1, "maximum": MAX_LIST, "default": 5},
                "activities_limit": {"type": "integer", "minimum": 1, "maximum": MAX_LIST, "default": 10},
            }
        ),
    },
    {
        "name": "bublex_get_customer_overview",
        "description": (
            "Customer contacts in ONE call: title, contact details, the accounts they belong to, latest notes they are "
            "linked to and their activities. Accepts names and/or customer_ids."
        ),
        "inputSchema": _schema(
            {
                "names": {"type": "array", "items": {"type": "string"}},
                "customer_ids": {"type": "array", "items": {"type": "integer"}},
                "notes_limit": {"type": "integer", "minimum": 1, "maximum": MAX_LIST, "default": 5},
                "activities_limit": {"type": "integer", "minimum": 1, "maximum": MAX_LIST, "default": 5},
                "max_matches": {"type": "integer", "minimum": 1, "maximum": 10, "default": 5},
                "include_private": {"type": "boolean", "default": False, "description": "Also count notes and activities of personal (private) accounts; left out by default."},
            }
        ),
    },
    {
        "name": "bublex_get_note_lineage",
        "description": (
            "Lineage of one note in ONE call: the notes connected to it through note links (follows, blocks, references, related, "
            "duplicate; walked up to `depth` levels in both directions), the link between each pair, and the activities linked to "
            "any of those notes with status, due date, owners, days_left and overdue. Compact rows: titles and dates only, note "
            "content is never returned (also not for sensitive notes). Use for 'what led to this note', 'what follows from it' "
            "and 'which deadlines hang on this chain of notes'."
        ),
        "inputSchema": _schema(
            {
                "note_id": {"type": "integer", "minimum": 1},
                "depth": {"type": "integer", "minimum": 0, "maximum": MAX_DEPTH, "default": DEFAULT_DEPTH},
                "include_archived": {"type": "boolean", "default": False, "description": "Also include archived activities."},
            },
            ["note_id"],
        ),
    },
    {
        "name": "bublex_get_related_notes",
        "description": (
            "Suggestions: notes similar in meaning to one note (existing embeddings), not yet linked to it. Titles, account, type and "
            "similarity score only, never content; `shared` names what a suggestion has in common with the note (products, "
            "people, tags). Archived and sensitive notes are never suggested; a sensitive note gets none. "
            "`reason` explains an empty list. While search by meaning is off (AI off, switched off, or the vector store "
            "unavailable) `mode` is 'words': the suggestions share tags or words with the note (no similarity), and an empty "
            "list says why in `reason` (ai_off, vector_store_off, vector_store_unavailable). To accept one, call bublex_create_note_link."
        ),
        "inputSchema": _schema(
            {
                "note_id": {"type": "integer", "minimum": 1},
                "limit": {"type": "integer", "minimum": 1, "maximum": 10, "default": 5},
                "same_account_only": {"type": "boolean", "default": False},
            },
            ["note_id"],
        ),
    },
]

_EDGE_MEANING = {
    "follows": "{target} follows from {source}",
    "blocks": "{source} is blocked by {target}",
    "references": "{source} references {target}",
    "related": "{source} and {target} are related",
    "duplicate": "{source} and {target} are duplicates",
    "stacked": "{target} is stacked under {source}",
}


def _get_note_lineage(db: Session, args: Dict[str, Any]) -> Dict[str, Any]:
    """Link graph around one note plus the activities linked to those notes (titles only, no content)."""
    try:
        data = build_note_lineage(
            db,
            args["note_id"],
            depth=args.get("depth", DEFAULT_DEPTH),
            include_archived_activities=bool(args.get("include_archived", False)),
        )
    except LookupError:
        raise ValueError(f"Note {args['note_id']} not found")
    today = date.today()
    edges = [
        {
            "id": e["id"],
            "source_note_id": e["source"],
            "target_note_id": e["target"],
            "link_type": e["link_type"],
            "meaning": _EDGE_MEANING.get(e["link_type"], "{source} -> {target}").format(
                source=f"note {e['source']}", target=f"note {e['target']}"
            ),
        }
        for e in data["edges"]
    ]
    activities = []
    for a in data["activities"]:
        row = dict(a)
        if a["due_date"]:
            days_left = (date.fromisoformat(a["due_date"][:10]) - today).days
            row["days_left"] = days_left
            row["overdue"] = days_left < 0 and a["status"] in ("open", "in_progress")
        activities.append(row)
    return {
        "root_note_id": data["root_note_id"],
        "depth": data["depth"],
        "truncated": data["truncated"],
        "nodes": data["nodes"],
        "edges": edges,
        "activities": activities,
        "note": "Titles and dates only; note content is never included. Earlier notes are the sources of 'follows' links.",
    }

def _get_related_notes(db: Session, args: Dict[str, Any]) -> Dict[str, Any]:
    """Similar notes by meaning (titles and scores only)."""
    from app.services.related_notes import find_related_notes

    try:
        return find_related_notes(db, args["note_id"], limit=args.get("limit", 5), same_account_only=bool(args.get("same_account_only", False)))
    except LookupError:
        raise ValueError(f"Note {args['note_id']} not found")


def _check_duplicates(db: Session, args: Dict[str, Any]) -> Dict[str, Any]:
    """Read-only duplicate check before creating a note, person, customer or opportunity."""
    from app.services.duplicate_detection import check_duplicates

    kind = args.get("kind")
    params = {k: args.get(k) for k in ("account_id", "name", "email", "title", "content", "link", "exclude_id", "threshold")}
    return check_duplicates(db, kind, **params)


OVERVIEW_TOOLS.append(
    {
        "name": "bublex_check_duplicates",
        "description": (
            "Check whether something similar already exists BEFORE creating it. kind=person (name), customer (name, email), "
            "opportunity (link, title, account_id) or note (account_id plus title/content: exact title or text matches and "
            "very similar notes found through the embeddings). Read-only; returns matches with a reason. The create tools "
            "for people, customers, opportunities and accounts already return the existing record (created: false); use "
            "this tool to preview that, or to find duplicate notes, which bublex_create_note does not check. "
            "Returns enabled: false when the Duplicate warnings feature is switched off. While search by meaning is off "
            "only title and text are compared (semantic: false, semantic_off names the reason)."
        ),
        "inputSchema": _schema(
            {
                "kind": {"type": "string", "enum": ["note", "person", "customer", "opportunity"]},
                "account_id": {"type": "integer", "minimum": 1},
                "name": {"type": "string"},
                "email": {"type": "string"},
                "title": {"type": "string"},
                "content": {"type": "string"},
                "link": {"type": "string"},
                "exclude_id": {"type": "integer", "minimum": 1, "description": "Record being edited, never reported as its own duplicate"},
                "threshold": {"type": "number", "minimum": 0.5, "maximum": 1, "description": "Note similarity, default 0.92"},
            },
            ["kind"],
        ),
    }
)

OVERVIEW_TOOLS.append(
    {
        "name": "bublex_suggest_note_metadata",
        "description": (
            "Suggest tags, keywords, people and customer contacts that appear in a note's text but are not on the note yet. "
            "Pass note_id for a saved note, or title/content (plus optional tags, person_ids, customer_ids to exclude) for a draft. "
            "Read-only and rule based (product highlights, tags used elsewhere, existing People and Customers); nothing is changed. "
            "Apply what the user accepts with bublex_update_note. Sensitive notes return no suggestions."
        ),
        "inputSchema": _schema(
            {
                "note_id": {"type": "integer", "minimum": 1},
                "title": {"type": "string"},
                "content": {"type": "string"},
                "tags": {"type": "array", "items": {"type": "string"}},
                "person_ids": {"type": "array", "items": {"type": "integer"}},
                "customer_ids": {"type": "array", "items": {"type": "integer"}},
                "account_id": {"type": "integer", "minimum": 1, "description": "Limit people/customers to this account (drafts only; saved notes use their own account)."},
            }
        ),
    }
)

def _notifications_enabled(db: Session) -> bool:
    from app.features import is_enabled

    return is_enabled(db, "today_digest")


_OFF = {"enabled": False, "note": "The Today digest feature is switched off (Settings → Admin → Features).", "notifications": []}
_COMPACT_FIELDS = (
    "key", "kind", "severity", "title", "subtitle", "entity_type", "entity_id", "account_id", "account_name",
    "date", "days", "state", "snoozed_until",
)


def _get_notifications(db: Session, args: Dict[str, Any]) -> Dict[str, Any]:
    """The Today digest as compact rows (titles only; note content is never included)."""
    from app.services import notifications as svc

    if not _notifications_enabled(db):
        return dict(_OFF)
    feed = svc.build_feed(
        db,
        status=args.get("status") or "active",
        kinds=svc.clean_list(args.get("kind"), svc.KINDS, "kind"),
        severity=args.get("severity"),
        account_id=args.get("account_id"),
        limit=min(int(args.get("limit") or 50), 200),
        include_new_notes=bool(args.get("include_new_notes", False)),
    )
    feed["notifications"] = [{k: row[k] for k in _COMPACT_FIELDS} for row in feed["notifications"]]
    return feed


def _dismiss_notification(db: Session, args: Dict[str, Any]) -> Dict[str, Any]:
    from app.services import notifications as svc

    if not _notifications_enabled(db):
        return dict(_OFF)
    if args.get("all"):
        return svc.dismiss_all(db, kinds=svc.clean_list(args.get("kinds"), svc.KINDS, "kinds"), account_id=args.get("account_id"))
    return svc.dismiss(db, args.get("keys") or [])


def _snooze_notification(db: Session, args: Dict[str, Any]) -> Dict[str, Any]:
    from app.services import notifications as svc

    if not _notifications_enabled(db):
        return dict(_OFF)
    return svc.snooze(db, args.get("keys") or [], args.get("days", 1))


def _restore_notification(db: Session, args: Dict[str, Any]) -> Dict[str, Any]:
    from app.services import notifications as svc

    if not _notifications_enabled(db):
        return dict(_OFF)
    return svc.restore(db, args.get("keys") or [])


_NOTIFICATION_KINDS = [
    "activity_overdue", "activity_due_today", "activity_due_soon", "account_stale", "opportunity_stale",
    "index_failed", "index_pending", "backup_stale", "update_available", "auto_archived", "new_notes",
]
_KEYS_SCHEMA = {"type": "array", "items": {"type": "string"}, "minItems": 1, "maxItems": 500, "description": "Notification keys from bublex_get_notifications"}

OVERVIEW_TOOLS.append(
    {
        "name": "bublex_get_notifications",
        "description": (
            "The Today digest in ONE call (read-only): overdue activities, activities due today / soon, stale accounts (no note for "
            "stale_account_days, default 30), stale open opportunities (not checked for stale_opportunity_days, default 14), notes "
            "whose search-index job failed, backup warnings (kind backup_stale: newest backup older than 2 days, backups on the data disk, failed backup before a migration), activities archived automatically today and optionally the number of new notes in the last "
            "24 hours. Compact rows with a stable `key`, kind, severity (error | warning | info), title, subtitle, the entity to open "
            "(entity_type + entity_id) and state. Dismissed and snoozed items are left out unless status is snoozed, dismissed or all. "
            "Sensitive notes appear with their title only. Thresholds are in `thresholds` (change them with "
            "bublex_update_auto_archive_settings). Returns enabled: false when the Today digest feature is switched off."
        ),
        "inputSchema": _schema(
            {
                "status": {"type": "string", "enum": ["active", "snoozed", "dismissed", "all"], "default": "active"},
                "kind": {"type": "array", "items": {"type": "string", "enum": _NOTIFICATION_KINDS}, "description": "Only these kinds"},
                "severity": {"type": "string", "enum": ["error", "warning", "info"]},
                "account_id": {"type": "integer", "minimum": 1},
                "include_new_notes": {"type": "boolean", "default": False, "description": "Add 'N new notes in the last 24 hours'"},
                "limit": {"type": "integer", "minimum": 1, "maximum": 200, "default": 50},
            }
        ),
    }
)
OVERVIEW_TOOLS.append(
    {
        "name": "bublex_dismiss_notification",
        "description": (
            "Dismiss notifications by key (from bublex_get_notifications), or every active one with all=true (optionally only "
            "`kinds` or one account_id). A dismissed notification stays hidden until the data genuinely changes (its key carries "
            "the state, for example the due date); dismissals older than 90 days are pruned. Nothing is deleted from the "
            "activity, account or opportunity itself. Undo with bublex_restore_notification using the returned keys."
        ),
        "inputSchema": _schema(
            {
                "keys": _KEYS_SCHEMA,
                "all": {"type": "boolean", "default": False, "description": "Dismiss every active notification instead of keys"},
                "kinds": {"type": "array", "items": {"type": "string", "enum": _NOTIFICATION_KINDS}, "description": "With all=true: only these kinds"},
                "account_id": {"type": "integer", "minimum": 1, "description": "With all=true: only this account"},
            }
        ),
    }
)
OVERVIEW_TOOLS.append(
    {
        "name": "bublex_snooze_notification",
        "description": "Hide notifications (keys from bublex_get_notifications) for `days` days (1-3650, default 1; the UI offers 1 day, 1 week = 7, 1 month = 30, custom, and until undone = 3650). They come back afterwards if still true; a stale account also comes back as a new notification once it has new activity. Undo with bublex_restore_notification.",
        "inputSchema": _schema({"keys": _KEYS_SCHEMA, "days": {"type": "integer", "minimum": 1, "maximum": 3650, "default": 1}}, ["keys"]),
    }
)
OVERVIEW_TOOLS.append(
    {
        "name": "bublex_restore_notification",
        "description": "Undo a dismiss or snooze: the notifications are active again if the condition still holds.",
        "inputSchema": _schema({"keys": _KEYS_SCHEMA}, ["keys"]),
    }
)


def _get_cleanup(db: Session, args: Dict[str, Any]) -> Dict[str, Any]:
    """The Clean-up page as compact rows (titles only; note content is never included)."""
    from app.api.cleanup import build_cleanup

    account_id = args.get("account_id")
    result = build_cleanup(db, group=args.get("group"), limit=_clamp(args.get("limit"), 25, 100), include_private=bool(args.get("include_private")),
                           offset=max(0, int(args.get("offset") or 0)), q=args.get("search") or None,
                           account_id=account_id if isinstance(account_id, int) else None, sort=args.get("sort") or "default")
    for group in result["groups"]:
        group["items"] = [
            {"type": i["type"], "id": i["id"], "title": i["title"], "account": i["account_name"], "account_id": i["account_id"],
             "detail": i["detail"], "fix": i["fix"]["kind"], **({"ids": i["fix"]["ids"]} if "ids" in i["fix"] else {})}
            for i in group["items"]
        ]
        group.pop("hint", None)
    return result


OVERVIEW_TOOLS.append(
    {
        "name": "bublex_get_cleanup",
        "description": (
            "What could be tidied up, in ONE call (read-only): overdue activities (high), notes without any person or customer, "
            "customer contacts without a title or e-mail, possible duplicate contacts (same e-mail or same normalised name), "
            "opportunities no note refers to, Salesforce links without a pipeline stage, files whose text could not be read, "
            "and colleagues without a job title (low). Groups with `count` (all findings), severity and compact `items` "
            "(type, id, title, account, detail, fix kind; duplicates also list `ids`); `totals` has count and quick (one-click "
            "fixes). Fix with the normal tools: bublex_update_note (people), bublex_update_customer / bublex_update_person, "
            "bublex_update_opportunity (note_ids, stage, archived), bublex_update_action_item. Sensitive notes appear with their "
            "title only. Groups: overdue_activities, notes_without_people, contacts_missing_info, duplicate_contacts, "
            "opportunities_without_note, links_without_stage, unreadable_files, people_without_title. Page a big group with "
            "group + offset (`truncated` says more follow); narrow it with search or account_id."
        ),
        "inputSchema": _schema(
            {
                "group": {"type": "string", "enum": [
                    "overdue_activities", "notes_without_people", "contacts_missing_info", "duplicate_contacts",
                    "opportunities_without_note", "links_without_stage", "unreadable_files", "people_without_title"],
                    "description": "Only this group"},
                "limit": {"type": "integer", "minimum": 1, "maximum": 100, "default": 25, "description": "Items per group"},
                "offset": {"type": "integer", "minimum": 0, "default": 0, "description": "Skip this many findings per group (paging)"},
                "search": {"type": "string", "description": "Only findings whose title, account or detail contains this"},
                "account_id": {"type": "integer", "description": "Only findings of this account"},
                "sort": {"type": "string", "enum": ["default", "account"], "default": "default", "description": "account = by account name"},
                "include_private": {"type": "boolean", "default": False, "description": "Also tidy up personal (private) accounts; left out by default."},
            }
        ),
    }
)

def _get_account_changes(db: Session, args: Dict[str, Any]) -> Dict[str, Any]:
    """What changed on one account since a date (read-only; sensitive notes title only)."""
    from datetime import timedelta
    from app.api.account_changes import build_changes, parse_since

    account_id = args.get("account_id")
    if not isinstance(account_id, int):
        raise ValueError("account_id is required")
    if args.get("since"):
        since = parse_since(str(args["since"]))
    else:
        since = datetime.utcnow() - timedelta(days=_clamp(args.get("days"), 7, 365))
    try:
        return build_changes(db, account_id, since, _clamp(args.get("limit"), 20, 100))
    except LookupError as exc:
        raise ValueError(str(exc))


OVERVIEW_TOOLS.append(
    {
        "name": "bublex_get_account_changes",
        "description": (
            "What is new on ONE account since a date (read-only), the 'Since your last visit' card: counts and the newest items "
            "of new notes, updated notes, activities created / completed / now overdue, opportunities new or changed (stage, "
            "amount) and new attached files. Give `since` (ISO date or timestamp) or `days` (default 7). Sensitive notes "
            "appear with their title only."
        ),
        "inputSchema": _schema(
            {
                "account_id": {"type": "integer", "description": "Account id"},
                "since": {"type": "string", "description": "ISO date or timestamp (UTC when no offset)"},
                "days": {"type": "integer", "minimum": 1, "maximum": 365, "default": 7, "description": "Look back this many days when `since` is not given"},
                "limit": {"type": "integer", "minimum": 1, "maximum": 100, "default": 20, "description": "Items returned (counts always cover everything)"},
            },
            ["account_id"],
        ),
    }
)

def _get_account_timeline(db: Session, args: Dict[str, Any]) -> Dict[str, Any]:
    """Timeline of an account, customer or person (read-only; sensitive notes title only)."""
    from app.api.account_timeline import build_timeline

    given = [(k, args.get(k)) for k in ("account_id", "customer_id", "person_id") if args.get(k) is not None]
    if len(given) != 1 or not isinstance(given[0][1], int):
        raise ValueError("give exactly one of account_id, customer_id, person_id (an integer)")
    kind = given[0][0][:-3]
    try:
        return build_timeline(db, kind, given[0][1], args.get("types"), args.get("since"),
                              _clamp(args.get("limit"), 20, 200), args.get("cursor"))
    except LookupError as exc:
        raise ValueError(str(exc))


OVERVIEW_TOOLS.append(
    {
        "name": "bublex_get_account_timeline",
        "description": (
            "Newest-first timeline of ONE account (or one customer contact or person) from existing data: notes and e-mails "
            "(created), activities (created, due, completed), opportunities (created, changed, checked), attached files and "
            "LinkedIn outreaches. Give exactly one of account_id, customer_id, person_id. Filters: `types`, `since`; page with "
            "`limit` and `cursor` (the previous next_cursor). Returns {items, total, has_more, next_cursor}. Sensitive notes "
            "appear with their title only; archived records are left out."
        ),
        "inputSchema": _schema(
            {
                "account_id": {"type": "integer", "description": "Account id"},
                "customer_id": {"type": "integer", "description": "Customer contact id (instead of account_id)"},
                "person_id": {"type": "integer", "description": "Person (team member) id (instead of account_id)"},
                "types": {"type": "array", "items": {"type": "string", "enum": ["note", "email", "activity", "opportunity", "file", "linkedin"]},
                          "description": "Only these kinds of events (default all)"},
                "since": {"type": "string", "description": "ISO date or timestamp; only events at or after it"},
                "limit": {"type": "integer", "minimum": 1, "maximum": 200, "default": 20, "description": "Items per page"},
                "cursor": {"type": "string", "description": "next_cursor of the previous page"},
            }
        ),
    }
)

OVERVIEW_HANDLERS = {
    "bublex_get_account_timeline": _get_account_timeline,
    "bublex_get_account_changes": _get_account_changes,
    "bublex_get_note_lineage": _get_note_lineage,
    "bublex_get_related_notes": _get_related_notes,
    "bublex_check_duplicates": _check_duplicates,
    "bublex_suggest_note_metadata": _suggest_note_metadata,
    "bublex_get_notifications": _get_notifications,
    "bublex_get_cleanup": _get_cleanup,
    "bublex_dismiss_notification": _dismiss_notification,
    "bublex_snooze_notification": _snooze_notification,
    "bublex_restore_notification": _restore_notification,
    "bublex_find": _find,
    "bublex_get_person_overview": _get_person_overview,
    "bublex_get_account_overview": _get_account_overview,
    "bublex_get_customer_overview": _get_customer_overview,
}
