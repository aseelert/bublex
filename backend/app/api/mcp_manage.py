"""Management tools for the Bublex MCP server.

Covers the entities the core MCP tools (app.api.mcp) cannot create, edit or assign, so an
MCP client can maintain everything the UI can:

- people and customer contacts   create / update, incl. their account assignments
- accounts                       update, incl. team, customer contacts and clusters
- roles, clusters                list / create / update / delete
- opportunities                  Salesforce links stored on an account
- note links                     relations between notes
- recurring activities, product highlights, note templates

Relationship fields accept a full replacement (`xxx_ids`) and/or additive `add_xxx_ids` /
`remove_xxx_ids`, so "add Sylvio to DEKRA" does not need the existing team to be re-sent.
Creating a person/customer/account whose name already exists returns the existing record
(`created: false`) unless `allow_duplicate` is true.

This module must not import app.api.mcp (mcp imports this module).
"""
from __future__ import annotations

import os
from datetime import date
from typing import Any, Dict, List, Optional, Tuple

from sqlalchemy import func
from sqlalchemy.orm import Session

from app.services.account_look import normalize_hex, normalize_icon_name
from app.api.mcp_overview import _fold
from app.services import archive_service
from app.services.note_redaction import visible_text
from app.services.archive_filter import apply_archive_flags, exclude_archived_accounts, exclude_personal_accounts
from app.services.auto_archive import get_status as get_auto_archive_status
from app.api import saved_views as saved_views_api
from app.api.opportunities import _is_stale, find_opportunity, is_salesforce_link, pipeline_summary
from app.models.account import (
    Account as AccountModel,
    OPPORTUNITY_OUTCOMES,
    OPPORTUNITY_STAGES,
)
from app.models.cluster import Cluster as ClusterModel
from app.models.customer import Customer as CustomerModel
from app.models.note import Note as NoteModel
from app.models.note_link import NoteLink as NoteLinkModel, NoteLinkType
from app.models.note_template import NoteTemplate as NoteTemplateModel
from app.models.opportunity import Opportunity as OpportunityModel
from app.models.person import Person as PersonModel
from app.models.product_highlight import ProductHighlight as ProductHighlightModel
from app.models.recurring_action_item import (
    RecurrencePattern,
    RecurringActionItem as RecurringActionItemModel,
)
from app.models.role import Role as RoleModel
from app.models.saved_view import SAVED_VIEW_SCOPES, SavedView as SavedViewModel

MEETING_TYPES = ["internal", "customer", "onsite", "partner", "generic"]
INT_LIST = {"type": "array", "items": {"type": "integer"}}
NULLABLE_INT = {"type": ["integer", "null"]}


def _schema(properties: Dict[str, Any], required: Optional[List[str]] = None) -> Dict[str, Any]:
    return {"type": "object", "properties": properties, "required": required or [], "additionalProperties": False}


def _iso(value: Any) -> Any:
    if value is None:
        return None
    return value.value if hasattr(value, "value") else value.isoformat() if hasattr(value, "isoformat") else value


def _date(value: Optional[str]) -> Optional[date]:
    if value in (None, ""):
        return None
    try:
        return date.fromisoformat(str(value))
    except ValueError as exc:
        raise ValueError(f"Invalid date '{value}', expected YYYY-MM-DD") from exc


def _name(args: Dict[str, Any], key: str = "name", required: bool = True) -> Optional[str]:
    if key not in args and not required:
        return None
    value = str(args.get(key) or "").strip()
    if not value:
        raise ValueError(f"{key} cannot be empty")
    return value


def _duplicates(rows: List[Any], name: str, attr: str = "name") -> List[Any]:
    """Rows whose name equals `name` ignoring case, accents and German umlaut spelling (ü = ue)."""
    wanted = set(_fold(name.strip()))
    return [row for row in rows if wanted & set(_fold(getattr(row, attr).strip()))]


def _get(db: Session, model: Any, row_id: Any, label: str) -> Any:
    row = db.query(model).filter(model.id == row_id).first()
    if not row:
        raise ValueError(f"{label} {row_id} not found")
    return row


def _resolve(db: Session, model: Any, ids: List[int], label: str) -> List[Any]:
    unique = list(dict.fromkeys(ids))
    rows = db.query(model).filter(model.id.in_(unique)).all() if unique else []
    missing = [i for i in unique if i not in {row.id for row in rows}]
    if missing:
        raise ValueError(f"Unknown {label} ids: {missing}")
    return rows


def _membership(
    db: Session, model: Any, current: List[Any], args: Dict[str, Any], key: str, label: str
) -> Optional[List[Any]]:
    """New member list from `<key>_ids` (replace), `add_<key>_ids`, `remove_<key>_ids`; None if untouched."""
    set_key, add_key, remove_key = f"{key}_ids", f"add_{key}_ids", f"remove_{key}_ids"
    if not any(k in args for k in (set_key, add_key, remove_key)):
        return None
    rows = list(current)
    if set_key in args:
        rows = _resolve(db, model, args[set_key] or [], label)
    if add_key in args:
        have = {row.id for row in rows}
        rows += [row for row in _resolve(db, model, args[add_key] or [], label) if row.id not in have]
    if remove_key in args:
        drop = set(args[remove_key] or [])
        rows = [row for row in rows if row.id not in drop]
    return rows


def _membership_props(key: str, noun: str) -> Dict[str, Any]:
    return {
        f"{key}_ids": {**INT_LIST, "description": f"Replace the full set of {noun}."},
        f"add_{key}_ids": {**INT_LIST, "description": f"Add these {noun}, keep the rest."},
        f"remove_{key}_ids": {**INT_LIST, "description": f"Remove these {noun}, keep the rest."},
    }


# ------------------------------------------------------------------------ serializers


def _role(role: RoleModel) -> Dict[str, Any]:
    return {
        "id": role.id,
        "name": role.name,
        "description": role.description,
        "color": role.color,
        "icon_name": role.icon_name,
        "persons_count": len(role.persons),
    }


def _ref(row: Any) -> Dict[str, Any]:
    return {"id": row.id, "name": row.name}


def _person(person: PersonModel) -> Dict[str, Any]:
    return {
        "id": person.id,
        "name": person.name,
        "role_id": person.role_id,
        "role": person.role.name if person.role else None,
        "role_type": person.role_type,
        "show_in_main_filter": person.show_in_main_filter,
        "title": person.title,
        "email": person.email,
        "phone": person.phone,
        "address": person.address,
        "accounts": [_ref(account) for account in person.accounts if account.archived_at is None],
        "archived_at": _iso(person.archived_at),
    }


def _customer(customer: CustomerModel) -> Dict[str, Any]:
    return {
        "id": customer.id,
        "name": customer.name,
        "title": customer.title,
        "email": customer.email,
        "phone": customer.phone,
        "address": customer.address,
        "accounts": [_ref(account) for account in customer.accounts if account.archived_at is None],
        "archived_at": _iso(customer.archived_at),
    }


def _cluster(cluster: ClusterModel) -> Dict[str, Any]:
    return {
        "id": cluster.id,
        "name": cluster.name,
        "description": cluster.description,
        "accounts": [_ref(account) for account in cluster.accounts if account.archived_at is None],
        "archived_at": _iso(cluster.archived_at),
    }


def _account(account: AccountModel) -> Dict[str, Any]:
    try:
        clusters = [_ref(cluster) for cluster in account.clusters if cluster.archived_at is None]
    except Exception:  # noqa: BLE001 - clusters table may not exist on old databases
        clusters = []
    return {
        "id": account.id,
        "name": account.name,
        "regional_zuordnung": account.regional_zuordnung,
        "location_city": account.location_city,
        "location_address": account.location_address,
        "icon_name": account.icon_name,
        "color": account.color,
        "icon_color": account.icon_color,
        "assigned_persons": [
            {"id": p.id, "name": p.name, "role": p.role.name if p.role else None} for p in account.assigned_persons
        ],
        "assigned_customers": [{"id": c.id, "name": c.name, "title": c.title} for c in account.assigned_customers],
        "clusters": clusters,
        "archived_at": _iso(account.archived_at),
        "is_personal": bool(account.is_personal),
    }


def _opportunity(opp: OpportunityModel) -> Dict[str, Any]:
    return {
        "id": opp.id,
        "account_id": opp.account_id,
        "account_name": opp.account.name if opp.account else None,
        "title": opp.title,
        "link": opp.link,
        "note_ids": opp.note_ids,
        "action_item_ids": opp.action_item_ids,
        "archived": bool(opp.archived),
        "sf_id": opp.sf_id,
        "stage": opp.stage,
        "outcome": opp.outcome,
        "amount": opp.amount,
        "currency": opp.currency,
        "last_checked": opp.last_checked.isoformat() if opp.last_checked else None,
    }


def _note_link(link: NoteLinkModel) -> Dict[str, Any]:
    return {
        "id": link.id,
        "source_note_id": link.source_note_id,
        "source_note_title": link.source_note.title if link.source_note else None,
        "target_note_id": link.target_note_id,
        "target_note_title": link.target_note.title if link.target_note else None,
        "link_type": link.link_type,
    }


def _recurring(item: RecurringActionItemModel) -> Dict[str, Any]:
    return {
        "id": item.id,
        "account_id": item.account_id,
        "account_name": item.account.name if item.account else None,
        "title": item.title,
        "description": item.description,
        "recurrence_pattern": _iso(item.recurrence_pattern),
        "recurrence_day": item.recurrence_day,
        "is_active": item.is_active,
        "is_archived": bool(item.is_archived),
        "last_generated_date": _iso(item.last_generated_date),
        "next_generation_date": _iso(item.next_generation_date),
    }


def _highlight(row: ProductHighlightModel) -> Dict[str, Any]:
    return {"id": row.id, "product_name": row.product_name, "is_competitor": row.is_competitor}


def _template(row: NoteTemplateModel) -> Dict[str, Any]:
    return {
        "id": row.id,
        "name": row.name,
        "description": row.description,
        "content_template": row.content_template,
        "meeting_type": row.meeting_type,
        "default_tags": row.default_tags or [],
        "is_system": row.is_system,
    }


# ------------------------------------------------------------------------ roles


def _list_roles(db: Session, args: Dict[str, Any]) -> Dict[str, Any]:
    return {"roles": [_role(role) for role in db.query(RoleModel).order_by(RoleModel.name).all()]}


def _create_role(db: Session, args: Dict[str, Any]) -> Dict[str, Any]:
    name = _name(args)
    existing = _duplicates(db.query(RoleModel).all(), name)
    if existing:
        return {"created": False, "reason": "A role with this name already exists", "role": _role(existing[0])}
    role = RoleModel(name=name, description=args.get("description"), color=normalize_hex(args.get("color")), icon_name=normalize_icon_name(args.get("icon_name")))
    db.add(role)
    db.commit()
    return {"created": True, "role": _role(role)}


def _update_role(db: Session, args: Dict[str, Any]) -> Dict[str, Any]:
    role = _get(db, RoleModel, args["role_id"], "Role")
    if "name" in args:
        name = _name(args)
        if any(other.id != role.id for other in _duplicates(db.query(RoleModel).all(), name)):
            raise ValueError(f"Role with name '{name}' already exists")
        role.name = name
    for field in ("description", "color", "icon_name"):
        if field in args:
            value = args[field]
            value = normalize_icon_name(value) if field == "icon_name" else normalize_hex(value) if field == "color" else value
            setattr(role, field, value)
    db.commit()
    return {"role": _role(role)}


def _delete_role(db: Session, args: Dict[str, Any]) -> Dict[str, Any]:
    role = _get(db, RoleModel, args["role_id"], "Role")
    holders = len(role.persons)
    if holders:
        raise ValueError(f"Cannot delete role '{role.name}': {holders} person(s) still hold it. Reassign them first.")
    db.delete(role)
    db.commit()
    return {"deleted": True, "resource": "role", "role_id": args["role_id"]}


# ------------------------------------------------------------------------ people


def _role_from_args(db: Session, args: Dict[str, Any]) -> Tuple[bool, Optional[RoleModel]]:
    """(provided, role). `role_id: null` / `role: null` clears the role."""
    if "role_id" not in args and "role" not in args:
        return False, None
    if args.get("role_id") is not None:
        return True, _get(db, RoleModel, args["role_id"], "Role")
    wanted = args.get("role")
    if not wanted:
        return True, None
    matches = _duplicates(db.query(RoleModel).all(), str(wanted))
    if not matches:
        names = [role.name for role in db.query(RoleModel).order_by(RoleModel.name).all()]
        raise ValueError(f"Unknown role '{wanted}'. Existing roles: {names}")
    return True, matches[0]


def _create_person(db: Session, args: Dict[str, Any]) -> Dict[str, Any]:
    name = _name(args)
    if not args.get("allow_duplicate"):
        existing = _duplicates(db.query(PersonModel).all(), name)
        if existing:
            return {
                "created": False,
                "reason": "A person with this name already exists; use bublex_update_person or pass allow_duplicate",
                "existing": [_person(person) for person in existing],
            }
    _, role = _role_from_args(db, args)
    person = PersonModel(name=name, role_id=role.id if role else None, show_in_main_filter=bool(args.get("show_in_main_filter", False)),
                         **{f: args.get(f) for f in ("title", "email", "phone", "address")})
    accounts = _membership(db, AccountModel, [], args, "account", "account")
    if accounts is not None:
        person.accounts = accounts
    db.add(person)
    db.commit()
    return {"created": True, "person": _person(person)}


def _update_person(db: Session, args: Dict[str, Any]) -> Dict[str, Any]:
    person = _get(db, PersonModel, args["person_id"], "Person")
    if "name" in args:
        person.name = _name(args)
    provided, role = _role_from_args(db, args)
    if provided:
        person.role_id = role.id if role else None
    if "show_in_main_filter" in args:
        person.show_in_main_filter = bool(args["show_in_main_filter"])
    for field in ("title", "email", "phone", "address"):
        if field in args:
            setattr(person, field, args[field])
    accounts = _membership(db, AccountModel, person.accounts, args, "account", "account")
    if accounts is not None:
        person.accounts = accounts
    db.commit()
    db.refresh(person)
    return {"person": _person(person)}


# ------------------------------------------------------------------------ customers


def _create_customer(db: Session, args: Dict[str, Any]) -> Dict[str, Any]:
    name = _name(args)
    if not args.get("allow_duplicate"):
        existing = _duplicates(db.query(CustomerModel).all(), name)
        email = (args.get("email") or "").strip().lower()
        if email:
            existing += [c for c in db.query(CustomerModel).filter(func.lower(CustomerModel.email) == email).all() if c not in existing]
        if existing:
            return {
                "created": False,
                "reason": "A customer contact with this name or email already exists; use bublex_update_customer or pass allow_duplicate",
                "existing": [_customer(customer) for customer in existing],
            }
    customer = CustomerModel(
        name=name,
        title=args.get("title"),
        email=args.get("email"),
        phone=args.get("phone"),
        address=args.get("address"),
    )
    accounts = _membership(db, AccountModel, [], args, "account", "account")
    if accounts is not None:
        customer.accounts = accounts
    db.add(customer)
    db.commit()
    return {"created": True, "customer": _customer(customer)}


def _update_customer(db: Session, args: Dict[str, Any]) -> Dict[str, Any]:
    customer = _get(db, CustomerModel, args["customer_id"], "Customer")
    if "name" in args:
        customer.name = _name(args)
    for field in ("title", "email", "phone", "address"):
        if field in args:
            setattr(customer, field, args[field])
    accounts = _membership(db, AccountModel, customer.accounts, args, "account", "account")
    if accounts is not None:
        customer.accounts = accounts
    db.commit()
    db.refresh(customer)
    return {"customer": _customer(customer)}


# ------------------------------------------------------------------------ accounts


def _update_account(db: Session, args: Dict[str, Any]) -> Dict[str, Any]:
    account = _get(db, AccountModel, args["account_id"], "Account")
    if "name" in args:
        account.name = _name(args)
    for field in ("regional_zuordnung", "location_city", "location_address", "icon_name", "color", "icon_color"):
        if field in args:
            value = args[field]
            if field == "icon_name":
                value = normalize_icon_name(value)
            elif field in ("color", "icon_color"):
                value = normalize_hex(value, field)
            setattr(account, field, value)
    if "is_personal" in args:
        account.is_personal = bool(args["is_personal"])
    persons = _membership(db, PersonModel, account.assigned_persons, args, "person", "person")
    if persons is not None:
        account.assigned_persons = persons
    customers = _membership(db, CustomerModel, account.assigned_customers, args, "customer", "customer")
    if customers is not None:
        account.assigned_customers = customers
    clusters = _membership(db, ClusterModel, account.clusters, args, "cluster", "cluster")
    if clusters is not None:
        account.clusters = clusters
    db.commit()
    db.refresh(account)
    return {"account": _account(account)}


def _set_account_health(db: Session, args: Dict[str, Any]) -> Dict[str, Any]:
    from app.services.account_health import apply_settings

    account = _get(db, AccountModel, args["account_id"], "Account")
    fields = {k: v for k, v in args.items() if k in ("cadence_days", "snooze_until", "override_level", "override_until", "note")}
    return {"account_id": account.id, "health": apply_settings(db, account, fields)}


# ------------------------------------------------------------------------ clusters


def _list_clusters(db: Session, args: Dict[str, Any]) -> Dict[str, Any]:
    query = apply_archive_flags(db.query(ClusterModel), ClusterModel, bool(args.get("include_archived")), bool(args.get("archived_only")))
    return {"clusters": [_cluster(cluster) for cluster in query.order_by(ClusterModel.name).all()]}


def _create_cluster(db: Session, args: Dict[str, Any]) -> Dict[str, Any]:
    name = _name(args)
    existing = _duplicates(db.query(ClusterModel).all(), name)
    if existing:
        return {"created": False, "reason": "A cluster with this name already exists", "cluster": _cluster(existing[0])}
    cluster = ClusterModel(name=name, description=args.get("description"))
    accounts = _membership(db, AccountModel, [], args, "account", "account")
    if accounts is not None:
        cluster.accounts = accounts
    db.add(cluster)
    db.commit()
    return {"created": True, "cluster": _cluster(cluster)}


def _update_cluster(db: Session, args: Dict[str, Any]) -> Dict[str, Any]:
    cluster = _get(db, ClusterModel, args["cluster_id"], "Cluster")
    if "name" in args:
        name = _name(args)
        if any(other.id != cluster.id for other in _duplicates(db.query(ClusterModel).all(), name)):
            raise ValueError(f"Cluster with name '{name}' already exists")
        cluster.name = name
    if "description" in args:
        cluster.description = args["description"]
    accounts = _membership(db, AccountModel, cluster.accounts, args, "account", "account")
    if accounts is not None:
        cluster.accounts = accounts
    db.commit()
    db.refresh(cluster)
    return {"cluster": _cluster(cluster)}


def _delete_cluster(db: Session, args: Dict[str, Any]) -> Dict[str, Any]:
    cluster = _get(db, ClusterModel, args["cluster_id"], "Cluster")
    db.delete(cluster)
    db.commit()
    return {"deleted": True, "resource": "cluster", "cluster_id": args["cluster_id"]}


# ------------------------------------------------------------------------ archive and restore

ARCHIVE_KINDS = ("account", "person", "customer", "cluster")
_ARCHIVE_MODELS = {"account": AccountModel, "person": PersonModel, "customer": CustomerModel, "cluster": ClusterModel}


def _archive_target(db: Session, args: Dict[str, Any]):
    kind = args.get("kind")
    if kind not in ARCHIVE_KINDS:
        raise ValueError(f"kind must be one of: {', '.join(ARCHIVE_KINDS)}")
    return kind, _get(db, _ARCHIVE_MODELS[kind], args["id"], kind.capitalize())


def _archive(db: Session, args: Dict[str, Any]) -> Dict[str, Any]:
    kind, row = _archive_target(db, args)
    archive_service.set_archived(db, row, True)
    return {"archived": True, "kind": kind, "id": row.id, "name": row.name, "archived_at": _iso(row.archived_at)}


def _restore(db: Session, args: Dict[str, Any]) -> Dict[str, Any]:
    if args.get("kind") == "note":
        from app.services import note_bin

        note_id = int(args["id"])
        result = note_bin.restore_notes(db, [note_id])[0]
        if result["status"] != "ok":
            raise ValueError(f"Note {note_id} is {result['reason']}")
        return {"restored": True, "kind": "note", "id": note_id}
    kind, row = _archive_target(db, args)
    archive_service.set_archived(db, row, False)
    return {"restored": True, "kind": kind, "id": row.id, "name": row.name, "archived_at": None}


def _get_account_impact(db: Session, args: Dict[str, Any]) -> Dict[str, Any]:
    account = _get(db, AccountModel, args["account_id"], "Account")
    impact = archive_service.account_impact(db, account)
    impact["account"]["archived_at"] = _iso(impact["account"]["archived_at"])
    return impact


def _list_archive(db: Session, args: Dict[str, Any]) -> Dict[str, Any]:
    """bublex_list_archive: the paged archive of api/archive.py (app/services/archive_browse.py)."""
    from app.services import archive_browse

    include_private = bool(args.get("include_private"))
    if not args.get("kind"):
        return {"archive": [], "total": 0, "skip": 0, "counts": archive_browse.kind_counts(db, include_private)}
    try:
        skip = max(0, int(args.get("skip") or 0))
        limit = max(1, min(100, int(args.get("limit") or 50)))
    except (TypeError, ValueError):
        raise ValueError("skip and limit must be integers")
    page = archive_browse.browse(
        db, args["kind"], q=args.get("query"), account_id=args.get("account_id"), date_from=args.get("from"),
        date_to=args.get("to"), source=args.get("archived_by"), include_private=include_private,
        offset=skip, limit=limit, with_facets=False,
    )
    return {"archive": page["items"], "total": page["total"], "skip": skip, "kind": page["kind"], "counts": page["counts"]}


# ------------------------------------------------------------------------ opportunities


def _opportunity_row(db: Session, opportunity_id: Any) -> OpportunityModel:
    try:
        opp = find_opportunity(db, opportunity_id)
    except ValueError as exc:
        raise ValueError("opportunity_id must be the integer id from bublex_list_opportunities") from exc
    if not opp:
        raise ValueError(f"Opportunity {opportunity_id} not found")
    return opp


def _check_notes(db: Session, note_ids: List[int]) -> List[int]:
    _resolve(db, NoteModel, note_ids, "note")
    return list(dict.fromkeys(note_ids))


_PIPELINE_KEYS = ("amount", "currency", "stage", "outcome", "last_checked")


def _apply_pipeline(opp: Dict[str, Any], args: Dict[str, Any]) -> None:
    """Set the optional pipeline keys present in args; null/"" clears one. Rejects invalid values."""
    for key in _PIPELINE_KEYS:
        if key not in args:
            continue
        value = args[key]
        if value in (None, ""):
            opp.pop(key, None)
        elif key == "last_checked":
            opp[key] = _date(value).isoformat()
        elif key == "amount":
            if isinstance(value, bool) or not isinstance(value, (int, float)) or value < 0:
                raise ValueError("amount must be a number of 0 or more")
            opp[key] = value
        else:
            opp[key] = str(value).strip().lower() if key != "currency" else str(value).strip().upper()[:3]
    if opp.get("stage") is not None and opp["stage"] not in OPPORTUNITY_STAGES:
        raise ValueError(f"stage must be one of {', '.join(OPPORTUNITY_STAGES)}")
    if opp.get("outcome") is not None and opp["outcome"] not in OPPORTUNITY_OUTCOMES:
        raise ValueError("outcome must be 'won' or 'lost'")
    if opp.get("outcome") and opp.get("stage") != "closed":
        raise ValueError("outcome is only allowed when stage is 'closed'")


def _store_pipeline(row: OpportunityModel, pipeline: Dict[str, Any]) -> None:
    """Write the validated pipeline dict (absent key = empty) onto the row."""
    row.stage = pipeline.get("stage")
    row.outcome = pipeline.get("outcome")
    row.amount = pipeline.get("amount")
    row.currency = pipeline.get("currency")
    row.last_checked = date.fromisoformat(pipeline["last_checked"]) if pipeline.get("last_checked") else None


def _list_opportunities(db: Session, args: Dict[str, Any]) -> Dict[str, Any]:
    query = db.query(OpportunityModel).join(AccountModel, OpportunityModel.account_id == AccountModel.id)
    if args.get("account_id"):
        query = query.filter(OpportunityModel.account_id == args["account_id"])
    else:  # cross-account: deals of archived accounts are hidden unless include_archived_accounts
        query = exclude_archived_accounts(query, OpportunityModel.account_id, bool(args.get("include_archived_accounts")))
        query = exclude_personal_accounts(query, OpportunityModel.account_id, bool(args.get("include_private")))
    include_archived = args.get("include_archived", True)
    stage, outcome, stale_days = args.get("stage"), args.get("outcome"), args.get("stale_days")
    rows = [
        _opportunity(opp)
        for opp in query.order_by(AccountModel.name, OpportunityModel.position, OpportunityModel.id).all()
        if (include_archived or not opp.archived)
        and (not stage or opp.stage == stage)
        and (not outcome or opp.outcome == outcome)
        # stale = open (not closed) and not checked within stale_days (never checked counts)
        and (not stale_days or (opp.stage not in (None, "closed") and _is_stale(opp.to_dict(), stale_days)))
    ]
    return {"opportunities": rows, "count": len(rows)}


def _opportunity_summary(db: Session, args: Dict[str, Any]) -> Dict[str, Any]:
    if args.get("account_id"):
        _get(db, AccountModel, args["account_id"], "Account")
    return pipeline_summary(db, args.get("account_id"), args.get("stale_days") or 14, bool(args.get("include_private")))


def _auto_archive_status(db: Session, args: Dict[str, Any]) -> Dict[str, Any]:
    return get_auto_archive_status(db)


def _get_update_status(db: Session, args: Dict[str, Any]) -> Dict[str, Any]:
    from app.services import update_check

    return update_check.status_for(db, refresh=bool(args.get("check_now")))


def _get_storage_info(db: Session, args: Dict[str, Any]) -> Dict[str, Any]:
    from app.services import storage_info

    return storage_info.storage_info(db)


def _get_doctor(db: Session, args: Dict[str, Any]) -> Dict[str, Any]:
    from app.services import doctor

    return doctor.run_doctor(db)


def _get_index_health(db: Session, args: Dict[str, Any]) -> Dict[str, Any]:
    from app.api.index_health import get_index_health

    return get_index_health(db)


def _list_backups(db: Session, args: Dict[str, Any]) -> Dict[str, Any]:
    """Read-only list of backup files. Restoring and key handling are deliberately not available through MCP."""
    from app.api.backup_settings import _backup_context
    from app.services import backup_service

    settings, backup_dir, live_path = _backup_context(db)
    verify = bool(args.get("verify"))
    rows = backup_service.list_backups(backup_dir, live_path, verify=verify)
    return {
        "backup_directory": backup_dir,
        "encrypt_new_backups": bool(settings.encrypt_backups),
        "last_backup_at": settings.last_backup_at.isoformat() if settings.last_backup_at else None,
        "backups": [
            {
                "filename": row["filename"],
                "source": row["source"],
                "database_type": row["database_type"],
                "size_bytes": row["size_bytes"],
                "created_at": row["created_at"].isoformat(),
                "encrypted": row["encrypted"],
                "integrity": row["integrity"],
                "integrity_detail": row["integrity_detail"],
            }
            for row in rows
        ],
        "note": (
            "Read-only. 'safety' entries are copies saved before a restore. Restoring a backup is done by a person in "
            "Settings, Backup & Scheduler (or scripts/restore_database.py); it is not an MCP tool."
        ),
    }


def _get_attachment_storage(db: Session, args: Dict[str, Any]) -> Dict[str, Any]:
    """Where attachments are stored (database or folder), counts and bytes per place, progress of a move."""
    from app.services import attachment_store

    return attachment_store.status(db.get_bind())


def _update_attachment_storage(db: Session, args: Dict[str, Any]) -> Dict[str, Any]:
    """Change where NEW attachments go and/or start moving existing ones (takes a database backup first)."""
    from app.services import attachment_store

    engine = db.get_bind()
    if args.get("storage") is not None or args.get("folder") is not None:
        try:
            attachment_store.set_settings(engine, args.get("storage"), args.get("folder"))
        except ValueError as exc:
            raise ValueError(str(exc))
    move = args.get("move")
    if move:
        attachment_store.start_move(engine, move)
    return attachment_store.status(engine)


# ------------------------------------------------------------------ account export / import (#113)

ACCOUNT_IMPORT_MAX_BASE64_BYTES = 2 * 1024 * 1024  # decoded; bigger bundles go through the account-exports folder
_IMPORT_OPTION_KEYS = ("mode", "sections", "target_account_id", "people", "customers", "allow_reimport")


def _require_account_export(db: Session) -> None:
    from app.features import is_enabled

    if not is_enabled(db, "account_export_import"):
        raise ValueError("Account export and import is switched off (Settings -> Admin -> Features, 'Account export and import')")


def _export_account(db: Session, args: Dict[str, Any]) -> Dict[str, Any]:
    """Write one account to <backup folder>/account-exports and return a summary. The bundle content is never returned."""
    from app.services import account_export_transport as bundles

    _require_account_export(db)
    account_id = args.get("account_id")
    if not isinstance(account_id, int) or isinstance(account_id, bool):
        raise ValueError("account_id is required")
    account = _get(db, AccountModel, account_id, "Account")
    passphrase = args.get("passphrase") or None
    include_sensitive = bool(args.get("include_sensitive"))
    if include_sensitive and not passphrase:
        raise ValueError("Sensitive notes are only exported encrypted: pass a passphrase (8+ characters) or leave include_sensitive off")
    try:
        sections = bundles.parse_sections(args.get("sections"))
        bundle, data = bundles.build_export(
            db,
            account.id,
            sections,
            include_sensitive=include_sensitive,
            encrypt=bool(passphrase),
            passphrase=passphrase,
            include_attachments=args.get("include_attachments", True) is not False,
            max_attachment_mb=int(args.get("max_attachment_mb") or bundles.DEFAULT_MAX_ATTACHMENT_MB),
        )
        folder = bundles.export_folder(db)
        path = bundles.unique_path(folder, bundles.export_filename(account.name, bool(passphrase)))
        bundles.write_private(path, data)
    except bundles.ExportRefused as exc:
        raise ValueError(str(exc)) from None
    except OSError as exc:
        raise ValueError(f"Could not write the export file: {exc.strerror or 'file error'}") from None
    return {
        "account": {"id": account.id, "name": account.name},
        "bundle_id": bundle.get("bundle_id"),
        "exported_at": bundle.get("exported_at"),
        "sections": sections,
        "counts": bundles.bundle_counts(bundle, sections),
        "encrypted": bool(passphrase),
        "include_sensitive": include_sensitive,
        "size_bytes": len(data),
        "filename": os.path.basename(path),
        "path": path,
        "note": (
            "The file is in the account-exports folder next to the backups. Give it to the new owner; import it with "
            "bublex_import_account (file_path = the filename). "
            + (
                "The passphrase is not stored anywhere: without it the file cannot be opened."
                if passphrase
                else "The file is not encrypted; sensitive notes are only placeholders."
            )
        ),
    }


def _bundle_and_options(db: Session, args: Dict[str, Any]) -> Tuple[Dict[str, Any], Dict[str, Any]]:
    import base64
    import binascii

    from app import config
    from app.services import account_export_transport as bundles

    _require_account_export(db)
    file_path, payload = args.get("file_path"), args.get("content_base64")
    if bool(file_path) == bool(payload):
        raise ValueError("Give exactly one of file_path (a file in the account-exports folder) or content_base64")
    try:
        if file_path:
            real = bundles.resolve_export_file(bundles.export_folder(db), str(file_path))
            if os.path.getsize(real) > config.ACCOUNT_IMPORT_MAX_MB * 1024 * 1024:
                raise ValueError(f"The file is larger than {config.ACCOUNT_IMPORT_MAX_MB} MB")
            with open(real, "rb") as handle:
                data = handle.read()
        else:
            if len(str(payload)) > ACCOUNT_IMPORT_MAX_BASE64_BYTES * 4 // 3 + 8:
                raise ValueError(
                    "content_base64 is too large for MCP (limit about 2 MB): copy the file into the account-exports folder and use file_path"
                )
            try:
                data = base64.b64decode(str(payload), validate=True)
            except (binascii.Error, ValueError):
                raise ValueError("content_base64 is not valid base64") from None
        bundle = bundles.decode_bundle(data, args.get("passphrase") or None)
        options = bundles.parse_options({key: args[key] for key in _IMPORT_OPTION_KEYS if key in args}, bundle)
    except (bundles.BundleRejected, bundles.BundleTooNew, bundles.OptionsInvalid) as exc:
        raise ValueError(str(exc)) from None
    except OSError as exc:
        raise ValueError(f"Could not read the file: {exc.strerror or 'file error'}") from None
    return bundle, options


def _preview_account_import(db: Session, args: Dict[str, Any]) -> Dict[str, Any]:
    from app.services import account_export_transport as bundles

    bundle, options = _bundle_and_options(db, args)
    return bundles.run_preview(db, bundle, options)


def _import_account(db: Session, args: Dict[str, Any]) -> Dict[str, Any]:
    from app.services import account_export_transport as bundles

    bundle, options = _bundle_and_options(db, args)
    try:
        return bundles.run_import(db, bundle, options)
    except bundles.ImportBlocked as exc:
        raise ValueError("The import is blocked: " + "; ".join(str(b) for b in exc.blockers)) from None


def _get_ai_activity(db: Session, args: Dict[str, Any]) -> Dict[str, Any]:
    from app.api.index_health import get_ai_activity

    return get_ai_activity()


def _stop_ai_task(db: Session, args: Dict[str, Any]) -> Dict[str, Any]:
    from app.services import ai_tasks

    task_id = (args.get("id") or "").strip()
    if not task_id and args.get("all") is not True:
        raise ValueError("Give the id of a task (tasks[].id of bublex_get_ai_activity, for example call:12 or job:goal_review) or all=true to stop everything.")
    stopped = ai_tasks.stop(db, task_id or None)
    return {"stopped": stopped, "note": None if stopped else "Nothing was stopped: the task had already ended."}


def _reindex_notes(db: Session, args: Dict[str, Any]) -> Dict[str, Any]:
    from fastapi import HTTPException

    from app.api.index_health import reindex_notes

    from app.services.vector_store import VectorStoreOffError

    try:
        result = reindex_notes(scope=args.get("scope") or "failed", db=db)
    except HTTPException as exc:
        raise ValueError(str(exc.detail)) from exc
    except VectorStoreOffError as exc:  # search by meaning off (#114): nothing to index into
        raise ValueError(f"{exc} ({exc.reason})") from exc
    return dict(result)


def _update_auto_archive_settings(db: Session, args: Dict[str, Any]) -> Dict[str, Any]:
    from app.models.activity_settings import AUTO_ARCHIVE_MIN_DAYS
    from app.services import auto_archive

    settings = auto_archive.get_settings(db)
    if args.get("auto_archive_enabled") is not None:
        settings.auto_archive_enabled = bool(args["auto_archive_enabled"])
    if args.get("auto_archive_include_cancelled") is not None:
        settings.auto_archive_include_cancelled = bool(args["auto_archive_include_cancelled"])
    if args.get("auto_archive_days") is not None:
        days = int(args["auto_archive_days"])
        if not AUTO_ARCHIVE_MIN_DAYS <= days <= 3650:
            raise ValueError(f"auto_archive_days must be between {AUTO_ARCHIVE_MIN_DAYS} and 3650")
        settings.auto_archive_days = days
    from app.api import activity_settings as limits

    for field, low, high in (
        ("stale_account_days", limits.MIN_STALE_ACCOUNT_DAYS, limits.MAX_STALE_ACCOUNT_DAYS),
        ("stale_opportunity_days", limits.MIN_STALE_OPPORTUNITY_DAYS, limits.MAX_STALE_OPPORTUNITY_DAYS),
        ("due_soon_days", limits.MIN_DUE_SOON_DAYS, limits.MAX_DUE_SOON_DAYS),
    ):
        if args.get(field) is not None:
            value = int(args[field])
            if not low <= value <= high:
                raise ValueError(f"{field} must be between {low} and {high}")
            setattr(settings, field, value)
    db.commit()
    return get_auto_archive_status(db)


def _run_auto_archive(db: Session, args: Dict[str, Any]) -> Dict[str, Any]:
    from app.services import auto_archive

    return {"archived": auto_archive.auto_archive_completed(db, respect_enabled=False)["archived"]}


def _restore_auto_archived(db: Session, args: Dict[str, Any]) -> Dict[str, Any]:
    from app.services import auto_archive

    return {"restored": auto_archive.restore_auto_archived(db)}


def _create_opportunity(db: Session, args: Dict[str, Any]) -> Dict[str, Any]:
    account = _get(db, AccountModel, args["account_id"], "Account")
    title, link = _name(args, "title"), _name(args, "link")
    for existing in account.opportunities:
        if existing.link == link:
            return {"created": False, "reason": "This link already exists on the account", "opportunity": _opportunity(existing)}
    note_ids = _check_notes(db, args.get("note_ids") or [])
    # Same pre-fill as the UI for new Salesforce opportunities; anything passed (even null) wins
    defaults = {"stage": "engage", "amount": 5000, "currency": "EUR"} if is_salesforce_link(link) else {}
    pipeline: Dict[str, Any] = {}
    _apply_pipeline(pipeline, {**defaults, **{k: v for k, v in args.items() if k in _PIPELINE_KEYS}})
    row = OpportunityModel(
        account_id=account.id,
        title=title,
        link=link,
        archived=bool(args.get("archived", False)),
        position=max((o.position for o in account.opportunities), default=-1) + 1,
    )
    _store_pipeline(row, pipeline)
    row.set_note_ids(note_ids)
    db.add(row)
    db.commit()
    db.refresh(row)
    return {"created": True, "opportunity": _opportunity(row)}


def _update_opportunity(db: Session, args: Dict[str, Any]) -> Dict[str, Any]:
    row = _opportunity_row(db, args["opportunity_id"])
    previous_stage = row.stage
    # Validate the pipeline on a copy first so a rejected value leaves the row untouched
    pipeline = {k: v for k, v in row.to_dict().items() if k in _PIPELINE_KEYS}
    _apply_pipeline(pipeline, args)
    target = None
    if args.get("account_id") and args["account_id"] != row.account_id:
        target = _get(db, AccountModel, args["account_id"], "Account")
    note_ids = _check_notes(db, args["note_ids"] or []) if "note_ids" in args else None
    add_note_ids = _check_notes(db, args.get("add_note_ids") or [])
    action_item_ids = None
    if "action_item_ids" in args:
        from app.models.action_item import ActionItem as ActionItemModel
        _resolve(db, ActionItemModel, args["action_item_ids"] or [], "activity")
        action_item_ids = list(dict.fromkeys(args["action_item_ids"] or []))
    if "title" in args:
        row.title = _name(args, "title")
    if "link" in args:
        row.link = _name(args, "link")
    if note_ids is not None:
        row.set_note_ids(note_ids)
    if add_note_ids or args.get("remove_note_ids"):
        row.change_note_ids(add_note_ids, args.get("remove_note_ids") or [])
    if action_item_ids is not None:
        row.set_action_item_ids(action_item_ids)
    if "archived" in args:
        row.archived = bool(args["archived"])
    _store_pipeline(row, pipeline)
    if target is not None:
        row.account_id = target.id
        row.position = max((o.position for o in target.opportunities), default=-1) + 1
    db.commit()
    db.refresh(row)
    if row.stage != previous_stage:
        from app.services import webhooks
        webhooks.emit(db, "opportunity.stage_changed", webhooks.opportunity_payload(row, previous_stage))
    return {"opportunity": _opportunity(row)}


def _delete_opportunity(db: Session, args: Dict[str, Any]) -> Dict[str, Any]:
    row = _opportunity_row(db, args["opportunity_id"])
    title, link = row.title, row.link
    db.delete(row)
    db.commit()
    return {"deleted": True, "resource": "opportunity", "title": title, "link": link}


# ------------------------------------------------------------------------ note links


def _list_note_links(db: Session, args: Dict[str, Any]) -> Dict[str, Any]:
    note_id = args["note_id"]
    _get(db, NoteModel, note_id, "Note")
    links = (
        db.query(NoteLinkModel)
        .filter((NoteLinkModel.source_note_id == note_id) | (NoteLinkModel.target_note_id == note_id))
        .order_by(NoteLinkModel.id)
        .all()
    )
    return {"links": [_note_link(link) for link in links]}


def _create_note_link(db: Session, args: Dict[str, Any]) -> Dict[str, Any]:
    source_id, target_id = args["source_note_id"], args["target_note_id"]
    link_type = args.get("link_type", NoteLinkType.RELATED.value)
    if link_type not in [t.value for t in NoteLinkType]:
        raise ValueError(f"Invalid link_type '{link_type}', expected one of {[t.value for t in NoteLinkType]}")
    if source_id == target_id:
        raise ValueError("Cannot link a note to itself")
    _get(db, NoteModel, source_id, "Note")
    _get(db, NoteModel, target_id, "Note")
    if link_type == NoteLinkType.STACKED.value:  # stacks keep their rules: one place per note, no loops
        from app.api import mcp_features
        from app.features import is_enabled

        if not is_enabled(db, "related_note_stacks"):  # the same switch that hides bublex_stack_note
            raise ValueError(mcp_features.off_message("related_note_stacks").replace("this tool is", "link_type 'stacked' is"))
        result = _stack_note(db, {"note_id": target_id, "under_note_id": source_id})
        link = db.query(NoteLinkModel).filter(NoteLinkModel.id == result["link_id"]).first()
        return {"created": result["changed"], "link": _note_link(link), "account_id": result["account_id"],
                "previous_under_note_id": result["previous_under_note_id"]}
    existing = (
        db.query(NoteLinkModel)
        .filter(
            NoteLinkModel.source_note_id == source_id,
            NoteLinkModel.target_note_id == target_id,
            NoteLinkModel.link_type == link_type,
        )
        .first()
    )
    if existing:
        return {"created": False, "reason": "Link already exists", "link": _note_link(existing)}
    link = NoteLinkModel(source_note_id=source_id, target_note_id=target_id, link_type=link_type)
    db.add(link)
    db.commit()
    db.refresh(link)
    return {"created": True, "link": _note_link(link)}


def _stack_note(db: Session, args: Dict[str, Any]) -> Dict[str, Any]:
    from app.services import note_stacks

    try:
        return note_stacks.stack_note(db, int(args["note_id"]), int(args["under_note_id"]))
    except note_stacks.StackError as exc:
        raise ValueError(str(exc))


def _unstack_note(db: Session, args: Dict[str, Any]) -> Dict[str, Any]:
    from app.services import note_stacks

    try:
        return note_stacks.unstack_note(db, int(args["note_id"]))
    except note_stacks.StackError as exc:
        raise ValueError(str(exc))


def _merge_notes(db: Session, args: Dict[str, Any]) -> Dict[str, Any]:
    from app.services.note_merge import MergeError, merge_notes

    try:
        result = merge_notes(
            db, [int(i) for i in args["note_ids"]], args.get("target_id"), args.get("title"),
            args.get("originals", "archive"), bool(args.get("dry_run", False)),
        )
    except MergeError as exc:
        raise ValueError(exc.message) from exc
    out = {k: result[k] for k in ("target_id", "merged_ids", "title", "originals", "moved", "is_sensitive", "dry_run")}
    if result["dry_run"]:
        # sensitive notes never expose their content through MCP
        out["preview"] = visible_text(result["is_sensitive"], result["content"])
        return out
    note = db.query(NoteModel).filter(NoteModel.id == result["target_id"]).first()
    out["note"] = {"id": note.id, "account_id": note.account_id, "title": note.title, "is_sensitive": note.is_sensitive,
                   "meeting_type": note.meeting_type}
    return out


def _compact_bulk(result: Dict[str, Any]) -> Dict[str, Any]:
    """Counts, ids that changed or were already in the wanted state, and the failed ids with their reason."""
    rows = result["results"]
    return {
        "action": result["action"], "dry_run": result["dry_run"], "total": result["total"], "ok": result["ok"], "failed": result["failed"],
        "changed_ids": [r["id"] for r in rows if r["status"] == "ok" and r.get("changed")],
        "unchanged_ids": [r["id"] for r in rows if r["status"] == "ok" and not r.get("changed")],
        "failures": [{"id": r["id"], "reason": r["reason"]} for r in rows if r["status"] == "failed"],
    }


def _bulk_update_notes(db: Session, args: Dict[str, Any]) -> Dict[str, Any]:
    from app.services import bulk_actions

    try:
        return _compact_bulk(bulk_actions.bulk_notes(
            db, args.get("note_ids") or [], str(args.get("action") or ""),
            {k: args.get(k) for k in ("tag", "person_id", "account_id")}, bool(args.get("dry_run", False)),
        ))
    except bulk_actions.BulkError as exc:
        raise ValueError(str(exc)) from exc


def _bulk_update_action_items(db: Session, args: Dict[str, Any]) -> Dict[str, Any]:
    from app.services import bulk_actions

    try:
        return _compact_bulk(bulk_actions.bulk_action_items(
            db, args.get("action_item_ids") or [], str(args.get("action") or ""),
            {k: args.get(k) for k in ("status", "due_date", "person_id", "account_id")}, bool(args.get("dry_run", False)),
        ))
    except bulk_actions.BulkError as exc:
        raise ValueError(str(exc)) from exc


def _delete_note_link(db: Session, args: Dict[str, Any]) -> Dict[str, Any]:
    link = _get(db, NoteLinkModel, args["link_id"], "Note link")
    deleted = _note_link(link)
    db.delete(link)
    db.commit()
    return {"deleted": True, "resource": "note_link", "link_id": args["link_id"], "link": deleted}


# ------------------------------------------------------------------------ recurring activities


def _pattern(value: Any) -> RecurrencePattern:
    try:
        return RecurrencePattern(value)
    except ValueError as exc:
        raise ValueError(f"Invalid recurrence_pattern '{value}', expected one of {[p.value for p in RecurrencePattern]}") from exc


def _check_day(value: Any) -> Optional[int]:
    if value is not None and not 0 <= int(value) <= 31:
        raise ValueError("recurrence_day must be between 0 and 31")
    return value


def _list_recurring(db: Session, args: Dict[str, Any]) -> Dict[str, Any]:
    query = db.query(RecurringActionItemModel).order_by(RecurringActionItemModel.next_generation_date)
    if args.get("account_id"):
        query = query.filter(RecurringActionItemModel.account_id == args["account_id"])
    else:  # cross-account: templates of personal accounts only with include_private
        query = exclude_personal_accounts(query, RecurringActionItemModel.account_id, bool(args.get("include_private")))
    if "is_active" in args:
        query = query.filter(RecurringActionItemModel.is_active == bool(args["is_active"]))
    if args.get("archived") is True:
        query = query.filter(RecurringActionItemModel.is_archived.is_(True))
    elif args.get("archived") is False or not args.get("include_archived"):
        query = query.filter(RecurringActionItemModel.is_archived.is_(False))
    return {"recurring_action_items": [_recurring(item) for item in query.all()]}


def _create_recurring(db: Session, args: Dict[str, Any]) -> Dict[str, Any]:
    account = _get(db, AccountModel, args["account_id"], "Account")
    item = RecurringActionItemModel(
        account_id=account.id,
        title=_name(args, "title"),
        description=args.get("description"),
        recurrence_pattern=_pattern(args["recurrence_pattern"]),
        recurrence_day=_check_day(args.get("recurrence_day")),
        is_active=bool(args.get("is_active", True)),
        next_generation_date=_date(args.get("next_generation_date")) or date.today(),
    )
    db.add(item)
    db.commit()
    db.refresh(item)
    return {"created": True, "recurring_action_item": _recurring(item)}


def _update_recurring(db: Session, args: Dict[str, Any]) -> Dict[str, Any]:
    item = _get(db, RecurringActionItemModel, args["recurring_action_item_id"], "Recurring action item")
    was_running, was_planned = item.is_running, (item.next_generation_date, item.recurrence_pattern)
    if "title" in args:
        item.title = _name(args, "title")
    if "description" in args:
        item.description = args["description"]
    if "recurrence_pattern" in args:
        item.recurrence_pattern = _pattern(args["recurrence_pattern"])
    if "recurrence_day" in args:
        item.recurrence_day = _check_day(args["recurrence_day"])
    if "is_active" in args:
        item.is_active = bool(args["is_active"])
    if "is_archived" in args:
        item.is_archived = bool(args["is_archived"])
    if "next_generation_date" in args:
        parsed = _date(args["next_generation_date"])
        if parsed is None:
            raise ValueError("next_generation_date cannot be empty")
        item.next_generation_date = parsed
    if args.get("recurrence_day") is None:
        item.follow_date(*was_planned)
    if item.is_running and not was_running and "next_generation_date" not in args:
        item.resume()
    db.commit()
    db.refresh(item)
    return {"recurring_action_item": _recurring(item)}


def _delete_recurring(db: Session, args: Dict[str, Any]) -> Dict[str, Any]:
    item = _get(db, RecurringActionItemModel, args["recurring_action_item_id"], "Recurring action item")
    db.delete(item)
    db.commit()
    return {"deleted": True, "resource": "recurring_action_item", "recurring_action_item_id": args["recurring_action_item_id"]}


# ------------------------------------------------------------------------ product highlights


def _list_highlights(db: Session, args: Dict[str, Any]) -> Dict[str, Any]:
    rows = db.query(ProductHighlightModel).order_by(ProductHighlightModel.product_name).all()
    return {"product_highlights": [_highlight(row) for row in rows]}


def _create_highlight(db: Session, args: Dict[str, Any]) -> Dict[str, Any]:
    name = _name(args, "product_name")
    existing = _duplicates(db.query(ProductHighlightModel).all(), name, "product_name")
    if existing:
        return {"created": False, "reason": "This product is already highlighted", "product_highlight": _highlight(existing[0])}
    row = ProductHighlightModel(product_name=name, is_competitor=bool(args.get("is_competitor", False)))
    db.add(row)
    db.commit()
    return {"created": True, "product_highlight": _highlight(row)}


def _update_highlight(db: Session, args: Dict[str, Any]) -> Dict[str, Any]:
    row = _get(db, ProductHighlightModel, args["highlight_id"], "Product highlight")
    if "product_name" in args:
        name = _name(args, "product_name")
        if any(other.id != row.id for other in _duplicates(db.query(ProductHighlightModel).all(), name, "product_name")):
            raise ValueError(f"Product '{name}' already exists")
        row.product_name = name
    if "is_competitor" in args:
        row.is_competitor = bool(args["is_competitor"])
    db.commit()
    return {"product_highlight": _highlight(row)}


def _delete_highlight(db: Session, args: Dict[str, Any]) -> Dict[str, Any]:
    row = _get(db, ProductHighlightModel, args["highlight_id"], "Product highlight")
    db.delete(row)
    db.commit()
    return {"deleted": True, "resource": "product_highlight", "highlight_id": args["highlight_id"]}


# ------------------------------------------------------------------------ note templates


def _list_templates(db: Session, args: Dict[str, Any]) -> Dict[str, Any]:
    return {"note_templates": [_template(row) for row in db.query(NoteTemplateModel).order_by(NoteTemplateModel.name).all()]}


def _editable_template(db: Session, template_id: Any) -> NoteTemplateModel:
    row = _get(db, NoteTemplateModel, template_id, "Note template")
    if row.is_system:
        raise ValueError(f"'{row.name}' is a system template and cannot be changed or deleted")
    return row


def _tags(value: Any) -> List[str]:
    return list(dict.fromkeys(tag.strip() for tag in value or [] if isinstance(tag, str) and tag.strip()))


def _create_template(db: Session, args: Dict[str, Any]) -> Dict[str, Any]:
    name = _name(args)
    existing = _duplicates(db.query(NoteTemplateModel).all(), name)
    if existing:
        return {"created": False, "reason": "A template with this name already exists", "note_template": _template(existing[0])}
    row = NoteTemplateModel(
        name=name,
        description=args.get("description"),
        content_template=args["content_template"],
        meeting_type=args.get("meeting_type", "internal"),
        default_tags=_tags(args.get("default_tags")),
        is_system=False,
    )
    db.add(row)
    db.commit()
    return {"created": True, "note_template": _template(row)}


def _update_template(db: Session, args: Dict[str, Any]) -> Dict[str, Any]:
    row = _editable_template(db, args["template_id"])
    if "name" in args:
        name = _name(args)
        if any(other.id != row.id for other in _duplicates(db.query(NoteTemplateModel).all(), name)):
            raise ValueError(f"Template with name '{name}' already exists")
        row.name = name
    for field in ("description", "content_template", "meeting_type"):
        if field in args:
            setattr(row, field, args[field])
    if "default_tags" in args:
        row.default_tags = _tags(args["default_tags"])
    db.commit()
    return {"note_template": _template(row)}


def _delete_template(db: Session, args: Dict[str, Any]) -> Dict[str, Any]:
    row = _editable_template(db, args["template_id"])
    db.delete(row)
    db.commit()
    return {"deleted": True, "resource": "note_template", "template_id": args["template_id"]}


# ------------------------------------------------------------------------ saved views (BL-032)


def _list_saved_views(db: Session, args: Dict[str, Any]) -> Dict[str, Any]:
    scope = saved_views_api.clean_scope(args["scope"]) if args.get("scope") else None
    return {"saved_views": [saved_views_api.serialize(view) for view in saved_views_api.list_views(db, scope)]}


def _create_saved_view(db: Session, args: Dict[str, Any]) -> Dict[str, Any]:
    scope = saved_views_api.clean_scope(args.get("scope"))
    name = saved_views_api.clean_name(args.get("name"))
    filters = saved_views_api.clean_filters(args.get("filters", {}))
    existing = saved_views_api.find_by_name(db, scope, name)
    if existing:
        return {"created": False, "reason": "A view with this name already exists in this scope", "saved_view": saved_views_api.serialize(existing)}
    view = SavedViewModel(scope=scope, name=name, filters=filters, position=saved_views_api.next_position(db, scope))
    db.add(view)
    db.commit()
    return {"created": True, "saved_view": saved_views_api.serialize(view)}


def _update_saved_view(db: Session, args: Dict[str, Any]) -> Dict[str, Any]:
    view = _get(db, SavedViewModel, args["view_id"], "Saved view")
    if "name" in args:
        name = saved_views_api.clean_name(args["name"])
        if saved_views_api.find_by_name(db, view.scope, name, exclude_id=view.id):
            raise ValueError(f"A view named '{name}' already exists in scope '{view.scope}'")
        view.name = name
    if "filters" in args:
        view.filters = saved_views_api.clean_filters(args["filters"])
    if "position" in args:
        view.position = max(0, int(args["position"]))
    db.commit()
    return {"saved_view": saved_views_api.serialize(view)}


def _delete_saved_view(db: Session, args: Dict[str, Any]) -> Dict[str, Any]:
    view = _get(db, SavedViewModel, args["view_id"], "Saved view")
    db.delete(view)
    db.commit()
    return {"deleted": True, "resource": "saved_view", "view_id": args["view_id"]}


# ------------------------------------------------------------------------ email capture (BL-037)


def _email_bytes(args: Dict[str, Any]) -> bytes:
    import base64
    import binascii

    if args.get("eml_base64"):
        try:
            return base64.b64decode(str(args["eml_base64"]), validate=False)
        except (binascii.Error, ValueError) as exc:
            raise ValueError("eml_base64 is not valid base64") from exc
    if str(args.get("raw_text") or "").strip():
        return str(args["raw_text"]).encode("utf-8")
    raise ValueError("Pass raw_text (the pasted e-mail) or eml_base64 (an .eml file)")


def _require_email_capture(db: Session) -> None:
    from app.features import is_enabled

    if not is_enabled(db, "email_capture"):
        raise ValueError("Email capture is switched off (Settings -> Admin -> Features)")


def _import_email(db: Session, args: Dict[str, Any]) -> Dict[str, Any]:
    from app.services import email_capture

    _require_email_capture(db)
    raw = _email_bytes(args)
    try:
        if args.get("preview_only"):
            return {"preview": email_capture.preview_email(db, raw)}
        result = email_capture.import_email(
            db, raw, account_id=args.get("account_id"), person_ids=args.get("person_ids") or [],
            customer_ids=args.get("customer_ids") or [], is_sensitive=bool(args.get("is_sensitive", False)),
            allow_duplicate=bool(args.get("allow_duplicate", False)), include_attachments=bool(args.get("include_attachments", True)),
            source="mcp",
        )
    except email_capture.EmailCaptureError as exc:
        raise ValueError(str(exc)) from exc
    except Exception as exc:  # unknown person/customer ids raise HTTPException in the shared note code
        detail = getattr(exc, "detail", None)
        if detail:
            raise ValueError(str(detail)) from exc
        raise
    return result


def _email_capture_status(db: Session, args: Dict[str, Any]) -> Dict[str, Any]:
    from app.services import email_watcher

    return email_watcher.status(db)


def _run_email_watcher(db: Session, args: Dict[str, Any]) -> Dict[str, Any]:
    from app.services import email_watcher

    return email_watcher.run_once(db, force=True)


def _get_week_review(db: Session, args: Dict[str, Any]) -> Dict[str, Any]:
    from app.api.week_review import build_week_review

    start = args.get("start")
    if start is not None:
        try:
            start = date.fromisoformat(str(start)[:10])
        except ValueError:
            raise ValueError("start must be a date like 2026-11-24")
    weeks = args.get("weeks", 1)
    if isinstance(weeks, bool) or not isinstance(weeks, int) or not 1 <= weeks <= 4:
        raise ValueError("weeks must be a whole number from 1 to 4")
    return build_week_review(db, start=start, weeks=weeks, summary=bool(args.get("summary", False)), include_private=bool(args.get("include_private", False)))


def _find_note_promises(db: Session, args: Dict[str, Any]) -> Dict[str, Any]:
    from app.features import is_enabled
    from app.services.promises import find_promises

    if not is_enabled(db, "promises_tracker"):
        raise ValueError("The promises tracker is switched off (Settings -> Admin -> Features)")
    note = _get(db, NoteModel, args.get("note_id"), "Note")
    if note.is_sensitive:
        raise ValueError("Sensitive notes are not read for promises")
    use_model = bool(args.get("use_model", True)) and is_enabled(db, "ai_activity_from_note")
    result = find_promises(db, note, use_model=use_model)
    return {
        "note_id": result["note_id"], "account_id": result["account_id"], "count": len(result["promises"]),
        "already_tracked": result["already_tracked"], "ai_used": result["ai_used"], "ai_error": result["ai_error"],
        "promises": result["promises"],
        "hint": "Nothing was created. To track one, call bublex_create_action_item with note_ids=[note_id], assigned_person_ids (owner_side ours) or customer_ids (owner_side customer) and due_date.",
    }


# ------------------------------------------------------------------------ voice notes (BL-035)


def _sponsorship(db: Session, args: Dict[str, Any]) -> Dict[str, Any]:
    from app import sponsor

    return sponsor.status(db)


def _voice_status(db: Session, args: Dict[str, Any]) -> Dict[str, Any]:
    from app.api.voice import voice_status

    return voice_status(db)


def _transcribe_audio(db: Session, args: Dict[str, Any]) -> Dict[str, Any]:
    import base64
    import binascii

    from app.api.voice import VoiceError, transcribe_to_note

    if not args.get("audio_base64"):
        raise ValueError("audio_base64 is required (a recording as base64)")
    try:
        audio = base64.b64decode(str(args["audio_base64"]), validate=False)
    except (binascii.Error, ValueError) as exc:
        raise ValueError("audio_base64 is not valid base64") from exc
    try:
        result = transcribe_to_note(
            db, note_id=int(args["note_id"]), audio=audio, content_type=args.get("mime_type"), filename=args.get("filename"),
            language=args.get("language"), keep_audio=bool(args.get("keep_audio", False)),
        )
    except VoiceError as exc:
        raise ValueError(exc.message) from exc
    return result


def _summarize_meeting(db: Session, args: Dict[str, Any]) -> Dict[str, Any]:
    from app.api.voice import VoiceError, summarize_meeting

    try:
        return summarize_meeting(db, str(args.get("text") or ""), args.get("language"))
    except VoiceError as exc:
        raise ValueError(exc.message) from exc


# ------------------------------------------------------------------------ calendar (BL-036)


def _require_calendar(db: Session) -> None:
    from app.features import is_enabled

    if not is_enabled(db, "calendar_ics"):
        raise ValueError("Calendar export/import is switched off (Settings -> Admin -> Features)")


def _http_to_value_error(exc: Exception) -> ValueError:
    return ValueError(str(getattr(exc, "detail", None) or exc))


def _export_ics(db: Session, args: Dict[str, Any]) -> Dict[str, Any]:
    from fastapi import HTTPException

    from app.api import calendar as calendar_api

    _require_calendar(db)
    tz = args.get("tz")
    given = [k for k in ("activity_id", "note_id") if args.get(k)]
    if len(given) > 1 or (not given and not args.get("feed")):
        raise ValueError("Pass exactly one of activity_id, note_id or feed: true")
    try:
        if args.get("activity_id"):
            return {"filename": f"bublex-activity-{args['activity_id']}.ics", "event_count": 1, "ics": calendar_api.activity_ics(db, int(args["activity_id"]), tz)}
        if args.get("note_id"):
            return {"filename": f"bublex-note-{args['note_id']}.ics", "event_count": 1, "ics": calendar_api.note_ics(db, int(args["note_id"]), tz)}
        text, count = calendar_api.feed_ics(
            db, account_id=args.get("account_id"), person_id=args.get("person_id"), person_ids=args.get("person_ids"),
            customer_id=args.get("customer_id"), overdue=bool(args.get("overdue", False)),
            include_private=bool(args.get("include_private", False)), tz=tz,
        )
    except HTTPException as exc:
        raise _http_to_value_error(exc) from exc
    return {"filename": "bublex-activities.ics", "event_count": count, "ics": text,
            "feed_url": "GET /api/calendar/feed.ics (same filters as query parameters); subscribe to it in Outlook or Apple Calendar"}


def _import_ics(db: Session, args: Dict[str, Any]) -> Dict[str, Any]:
    import base64
    import binascii

    from app.services import calendar_import

    _require_calendar(db)
    if args.get("ics_base64"):
        try:
            raw = base64.b64decode(str(args["ics_base64"]), validate=False)
        except (binascii.Error, ValueError) as exc:
            raise ValueError("ics_base64 is not valid base64") from exc
    elif str(args.get("ics_text") or "").strip():
        raw = str(args["ics_text"]).encode("utf-8")
    else:
        raise ValueError("Pass ics_text (the calendar file as text) or ics_base64")
    try:
        if args.get("preview_only"):
            return calendar_import.preview_ics(db, raw)
        return calendar_import.import_ics(
            db, raw, uid=args.get("uid"), index=args.get("index"), account_id=args.get("account_id"), person_ids=args.get("person_ids") or [],
            customer_ids=args.get("customer_ids") or [], is_sensitive=bool(args.get("is_sensitive", False)),
            allow_duplicate=bool(args.get("allow_duplicate", False)), source="mcp",
        )
    except calendar_import.CalendarImportError as exc:
        raise ValueError(str(exc)) from exc
    except Exception as exc:  # unknown person/customer ids raise HTTPException in the shared note code
        if getattr(exc, "detail", None):
            raise _http_to_value_error(exc) from exc
        raise


# ------------------------------------------------------------------------ tool definitions

_POSITIVE_ID = {"type": "integer", "minimum": 1}
_PERSON_CONTACT_PROPS = {k: {"type": ["string", "null"]} for k in ("title", "email", "phone", "address")}
_ROLE_PROPS = {
    "role_id": {**NULLABLE_INT, "description": "Role id (null clears the role). See bublex_list_roles."},
    "role": {"type": ["string", "null"], "description": "Role name instead of role_id, matched ignoring case and accents."},
}

_EXPORT_SECTIONS = (
    "people", "customers", "notes", "attachments", "note_versions", "note_links",
    "activities", "recurring", "opportunities", "tags", "clusters",
)
_ACCOUNT_IMPORT_PROPS: Dict[str, Any] = {
    "file_path": {"type": "string", "description": "File name (or path) inside the account-exports folder, e.g. dekra_2026-10-14.bublex-account."},
    "content_base64": {"type": "string", "description": "The file, base64 encoded, up to about 2 MB. Use instead of file_path."},
    "passphrase": {"type": "string", "description": "Only for encrypted (.enc) files. Never stored or returned."},
    "mode": {"type": "string", "enum": ["merge", "replace", "new"], "default": "merge"},
    "sections": {"type": "array", "items": {"type": "string", "enum": list(_EXPORT_SECTIONS)}, "description": "Default: the sections in the file."},
    "target_account_id": {**NULLABLE_INT, "description": "Merge/replace into this account instead of the one matching the file."},
    "people": {"type": "string", "enum": ["match_or_create", "match_only"], "default": "match_or_create"},
    "customers": {"type": "string", "enum": ["match_or_create", "match_only", "skip"], "default": "match_or_create"},
    "allow_reimport": {"type": "boolean", "default": False, "description": "Allow mode 'new' for a file imported before."},
}

MANAGE_TOOLS: List[Dict[str, Any]] = [
    {
        "name": "bublex_list_roles",
        "description": "List person roles (id, name, how many people hold each). Use to look up a role before assigning it.",
        "inputSchema": _schema({}),
    },
    {
        "name": "bublex_create_role",
        "description": "Create a person role. Returns the existing role (created: false) when the name already exists.",
        "inputSchema": _schema(
            {
                "name": {"type": "string", "minLength": 1},
                "description": {"type": "string"},
                "color": {"type": "string", "description": "Hex colour, e.g. #00634B"},
                "icon_name": {"type": "string"},
            },
            ["name"],
        ),
    },
    {
        "name": "bublex_update_role",
        "description": "Update a role's name, description, colour or icon.",
        "inputSchema": _schema(
            {
                "role_id": _POSITIVE_ID,
                "name": {"type": "string", "minLength": 1},
                "description": {"type": ["string", "null"]},
                "color": {"type": ["string", "null"]},
                "icon_name": {"type": ["string", "null"]},
            },
            ["role_id"],
        ),
    },
    {
        "name": "bublex_delete_role",
        "description": "Delete a role. Refused while any person still holds it.",
        "inputSchema": _schema({"role_id": _POSITIVE_ID}, ["role_id"]),
    },
    {
        "name": "bublex_create_person",
        "description": (
            "Create an internal person (team member), optionally with a role and account assignments. "
            "If a person with the same name exists, returns it with created: false instead of creating a duplicate "
            "(pass allow_duplicate to override). Check with bublex_find first when unsure."
        ),
        "inputSchema": _schema(
            {
                "name": {"type": "string", "minLength": 1},
                **_ROLE_PROPS,
                "show_in_main_filter": {"type": "boolean"},
                **_PERSON_CONTACT_PROPS,
                **_membership_props("account", "accounts"),
                "allow_duplicate": {"type": "boolean", "default": False},
            },
            ["name"],
        ),
    },
    {
        "name": "bublex_update_person",
        "description": "Update a person: name, role, title, email, phone, address, main-filter flag and account assignments (replace, add or remove).",
        "inputSchema": _schema(
            {
                "person_id": _POSITIVE_ID,
                "name": {"type": "string", "minLength": 1},
                **_ROLE_PROPS,
                "show_in_main_filter": {"type": "boolean"},
                **_PERSON_CONTACT_PROPS,
                **_membership_props("account", "accounts"),
            },
            ["person_id"],
        ),
    },
    {
        "name": "bublex_create_customer",
        "description": (
            "Create an external customer contact, optionally assigned to accounts. If a contact with the same name or email "
            "exists, returns it with created: false (pass allow_duplicate to override)."
        ),
        "inputSchema": _schema(
            {
                "name": {"type": "string", "minLength": 1},
                "title": {"type": "string"},
                "email": {"type": "string"},
                "phone": {"type": "string"},
                "address": {"type": "string"},
                **_membership_props("account", "accounts"),
                "allow_duplicate": {"type": "boolean", "default": False},
            },
            ["name"],
        ),
    },
    {
        "name": "bublex_update_customer",
        "description": "Update a customer contact: name, title, email, phone, address and account assignments (replace, add or remove).",
        "inputSchema": _schema(
            {
                "customer_id": _POSITIVE_ID,
                "name": {"type": "string", "minLength": 1},
                "title": {"type": ["string", "null"]},
                "email": {"type": ["string", "null"]},
                "phone": {"type": ["string", "null"]},
                "address": {"type": ["string", "null"]},
                **_membership_props("account", "accounts"),
            },
            ["customer_id"],
        ),
    },
    {
        "name": "bublex_set_account_health",
        "description": (
            "Tune the health colour of one account by hand (the automatic score stays visible as auto_level). Only the keys you send change; null clears. "
            "cadence_days (7-730): quiet is normal, expect contact every N days (replaces stale_account_days for this account). "
            "snooze_until (YYYY-MM-DD): shown as 'snoozed' (neutral, no Today 'quiet account' entry) until then. "
            "override_level good|watch|risk with optional override_until (null = until removed) and note (why): a manual level. "
            "To go back to automatic, send all of them as null. Returns the new health incl. manual and auto_level."
        ),
        "inputSchema": _schema(
            {
                "account_id": _POSITIVE_ID,
                "cadence_days": {"type": ["integer", "null"], "minimum": 7, "maximum": 730},
                "snooze_until": {"type": ["string", "null"], "description": "YYYY-MM-DD, not in the past"},
                "override_level": {"type": ["string", "null"], "enum": ["good", "watch", "risk", None]},
                "override_until": {"type": ["string", "null"], "description": "YYYY-MM-DD; null = until removed"},
                "note": {"type": ["string", "null"], "maxLength": 500},
            },
            ["account_id"],
        ),
    },
    {
        "name": "bublex_update_account",
        "description": (
            "Update an account: name, region, location, colours/icon, is_personal (private account), and its team (people), customer contacts and clusters "
            "(replace, add or remove). Opportunity links are managed with the bublex_*_opportunity tools."
        ),
        "inputSchema": _schema(
            {
                "account_id": _POSITIVE_ID,
                "name": {"type": "string", "minLength": 1},
                "regional_zuordnung": {"type": ["string", "null"]},
                "location_city": {"type": ["string", "null"]},
                "location_address": {"type": ["string", "null"]},
                "icon_name": {"type": ["string", "null"], "description": "Lucide icon, e.g. Factory, ShoppingCart"},
                "color": {"type": ["string", "null"], "description": "Hex, e.g. #00634B"},
                "icon_color": {"type": ["string", "null"], "description": "Hex"},
                "is_personal": {"type": "boolean", "description": "Make the account personal (private): left out of cross-account views unless include_private is set. false makes it a normal account again."},
                **_membership_props("person", "team members (people)"),
                **_membership_props("customer", "customer contacts"),
                **_membership_props("cluster", "clusters"),
            },
            ["account_id"],
        ),
    },
    {
        "name": "bublex_list_clusters",
        "description": "List account clusters with their accounts. Archived clusters are hidden unless include_archived is true.",
        "inputSchema": _schema({"include_archived": {"type": "boolean", "default": False}, "archived_only": {"type": "boolean", "default": False}}),
    },
    {
        "name": "bublex_create_cluster",
        "description": "Create an account cluster, optionally with accounts. Returns the existing cluster (created: false) on a name clash.",
        "inputSchema": _schema(
            {
                "name": {"type": "string", "minLength": 1},
                "description": {"type": "string"},
                **_membership_props("account", "accounts"),
            },
            ["name"],
        ),
    },
    {
        "name": "bublex_update_cluster",
        "description": "Update a cluster's name, description and accounts (replace, add or remove).",
        "inputSchema": _schema(
            {
                "cluster_id": _POSITIVE_ID,
                "name": {"type": "string", "minLength": 1},
                "description": {"type": ["string", "null"]},
                **_membership_props("account", "accounts"),
            },
            ["cluster_id"],
        ),
    },
    {
        "name": "bublex_archive",
        "description": (
            "Archive an account, person, customer contact or cluster (kind + id). Archived rows are hidden from the default lists, "
            "Home, health, Today, statistics, search and AI context, but nothing is deleted: notes, activities and opportunities stay "
            "unchanged and bublex_restore brings everything back exactly. An archived account hides its notes/activities/deals from "
            "cross-account views; an archived person/customer stays on existing notes (greyed). Idempotent. Use bublex_get_account_impact first to see what is affected."
        ),
        "inputSchema": _schema({"kind": {"type": "string", "enum": list(ARCHIVE_KINDS)}, "id": _POSITIVE_ID}, ["kind", "id"]),
    },
    {
        "name": "bublex_restore",
        "description": "Restore an archived account, person, customer contact or cluster, or a deleted note.",
        "inputSchema": _schema({"kind": {"type": "string", "enum": [*ARCHIVE_KINDS, "note"]}, "id": _POSITIVE_ID}, ["kind", "id"]),
    },
    {
        "name": "bublex_get_account_impact",
        "description": (
            "What archive, purge or delete of an account touches: counts of notes (and sensitive ones), note versions, activities "
            "(and open ones), opportunities, files, team, customer contacts, LinkedIn contacts, recurring activities, plus links to "
            "other accounts' deals. Counts only, never content. Permanent purge of content is not available over MCP (UI only)."
        ),
        "inputSchema": _schema({"account_id": _POSITIVE_ID}, ["account_id"]),
    },
    {
        "name": "bublex_list_archive",
        "description": (
            "Archived items of one kind, filtered, newest first, with counts per kind (no kind: counts only). "
            "from/to: YYYY-MM-DD. Titles only."
        ),
        "inputSchema": _schema({
            "kind": {"type": "string", "enum": ["accounts", "people", "contacts", "clusters", "notes", "activities", "deleted"]},
            "query": {"type": "string"},
            "account_id": _POSITIVE_ID,
            "from": {"type": "string"},
            "to": {"type": "string"},
            "archived_by": {"type": "string", "enum": ["auto", "manual"]},
            "include_private": {"type": "boolean"},
            "limit": {"type": "integer", "minimum": 1, "maximum": 100, "default": 50},
        }),
    },
    {
        "name": "bublex_delete_cluster",
        "description": "Delete a cluster. Its accounts are kept.",
        "inputSchema": _schema({"cluster_id": _POSITIVE_ID}, ["cluster_id"]),
    },
    {
        "name": "bublex_list_opportunities",
        "description": (
            "List opportunity links (Salesforce etc.) stored on accounts. Each has a stable integer id."
        ),
        "inputSchema": _schema(
            {
                "account_id": _POSITIVE_ID,
                "include_archived": {"type": "boolean", "default": True},
                "include_archived_accounts": {"type": "boolean", "default": False, "description": "Also deals of archived accounts (hidden by default when no account_id is given)."},
                "include_private": {"type": "boolean", "default": False, "description": "Also deals of personal (private) accounts (hidden by default when no account_id is given)."},
                "stage": {"type": "string", "enum": list(OPPORTUNITY_STAGES)},
                "outcome": {"type": "string", "enum": list(OPPORTUNITY_OUTCOMES)},
                "stale_days": {"type": "integer", "minimum": 1, "description": "Only open opportunities not checked within this many days (or never)"},
            }
        ),
    },
    {
        "name": "bublex_get_opportunity_summary",
        "description": (
            "Pipeline totals over non-archived opportunities that have a stage: count and amount per stage (amounts per currency, "
            "no conversion), won/lost, open pipeline, how many open ones were not checked in stale_days (default 14) and how many "
            "have no pipeline data. Optionally for one account."
        ),
        "inputSchema": _schema({"account_id": _POSITIVE_ID, "stale_days": {"type": "integer", "minimum": 1, "default": 14}, "include_private": {"type": "boolean", "default": False, "description": "Also deals of personal (private) accounts (left out by default when no account_id is given)."}}),
    },
    {
        "name": "bublex_get_auto_archive_status",
        "description": (
            "Read-only: the activity settings. The auto-archive rules for completed activities (enabled, days, include_cancelled; also the Today digest thresholds stale_account_days, stale_opportunity_days, due_soon_days), how many activities "
            "are eligible right now (eligible_count, a dry run), how many are currently auto-archived, and when the job last ran "
            "with how many it archived. Archived activities show archived_by (user|auto) and completed_at."
        ),
        "inputSchema": _schema({}),
    },
    {
        "name": "bublex_get_storage_info",
        "description": "Read-only: where this Bublex keeps its data and whether it can use it. The data folder (and whether BUBLEX_DATA_DIR, the data-location file or the default chose it), the live SQLite database (path, size, readable/writable, migration state, note and account counts), the search index file (Milvus Lite, indexed notes), the backup folder (writable, last backup) and the code folder (version, commit). Use it before a migration, update or restore to confirm which database is in use. Paths and states only, never note content.",
        "inputSchema": _schema({}),
    },
    {
        "name": "bublex_get_doctor",
        "description": "Read-only diagnostics of this installation in one call: versions (Bublex, Python, Node, Ollama reachable and the configured models present), free disk space, database integrity_check, migration state (and the backup taken before the last migration run), search index against database note counts, and backup age. Returns overall (ok | warning | error) and checks [{id, label, status, detail}]. Never returns note content.",
        "inputSchema": _schema({}),
    },
    {
        "name": "bublex_get_index_health",
        "description": "Read-only: search-index health. Counts of indexed, pending, failed and never-indexed notes, the configured vs stored embedding model (mismatch means a reindex is advised), which model makes the vectors (embedding_provider ollama or openai; embedding_outside true means note text goes to that server), the background worker state and the most recent indexing errors. vector_store says whether search by meaning is on: {enabled, reason, message}; reason ai_off (AI switched off), vector_store_off (switched off in Settings, Admin, Features) or vector_store_unavailable (the vector store could not be opened at start, detail has the error). While it is off nothing is indexed, saved notes wait as pending and search finds words only.",
        "inputSchema": _schema({}),
    },
    {
        "name": "bublex_list_backups",
        "description": (
            "Read-only: the database backup files (SQLite and vector store) in the backup directory plus the safety copies saved before earlier restores: "
            "filename, date, size, whether the file is encrypted and its integrity status (verify=true runs an integrity check on plain SQLite backups; "
            "encrypted ones need a passphrase and show 'encrypted'). Restoring and the encryption passphrase are not available through MCP."
        ),
        "inputSchema": _schema({"verify": {"type": "boolean", "default": False, "description": "Run PRAGMA integrity_check on plain SQLite backups (can take a moment for large files)."}}),
    },
    {
        "name": "bublex_get_attachment_storage",
        "description": "Read-only: where attachments are stored ('database' or 'folder'), the folder, how many attachments and bytes are in the database and in the folder, missing files, and the progress of a running move.",
        "inputSchema": _schema({}),
    },
    {
        "name": "bublex_update_attachment_storage",
        "description": (
            "Choose where NEW attachments are stored (storage: database | folder, optional folder; the folder cannot change while attachments are in it) "
            "and/or start moving the existing ones (move: to_folder | to_database). A move takes a database backup first, copies and verifies each file, then switches it; "
            "it runs in the background and can be repeated to resume. Read the progress with bublex_get_attachment_storage."
        ),
        "inputSchema": _schema({
            "storage": {"type": "string", "enum": ["database", "folder"]},
            "folder": {"type": "string", "description": "Absolute folder; empty = <database dir>/files."},
            "move": {"type": "string", "enum": ["to_folder", "to_database"]},
        }),
    },
    {
        "name": "bublex_export_account",
        "description": (
            "Export ONE account as a portable .bublex-account file for a handover (account, people, customer contacts, notes, attachments, versions, note links, activities, "
            "recurring activities, opportunities, tags, clusters; never any other account, never embeddings). The file is written to the 'account-exports' folder inside the backup folder and "
            "the result gives its path, bundle_id and counts per section: the content itself is never returned. Sensitive notes are exported as placeholders unless include_sensitive is true, "
            "which requires a passphrase (8+ characters); a passphrase encrypts the file with AES-256-GCM. The passphrase is not stored and not echoed: tell the user to keep it, there is no recovery. "
            "Needs the 'Account export and import' feature (Settings -> Admin, off by default)."
        ),
        "inputSchema": _schema(
            {
                "account_id": _POSITIVE_ID,
                "sections": {"type": "array", "items": {"type": "string", "enum": list(_EXPORT_SECTIONS)}, "description": "Default: all. attachments, note_versions and note_links need notes."},
                "include_sensitive": {"type": "boolean", "default": False, "description": "Include sensitive notes in full. Requires passphrase."},
                "include_attachments": {"type": "boolean", "default": True},
                "max_attachment_mb": {"type": "integer", "minimum": 1, "maximum": 200, "default": 25, "description": "Attachments larger than this are skipped."},
                "passphrase": {"type": "string", "minLength": 8, "description": "Encrypt the file. Never stored or returned."},
            },
            ["account_id"],
        ),
    },
    {
        "name": "bublex_preview_account_import",
        "description": (
            "Read-only dry run of an account import: what the file contains and what an import would create, match or skip (counts per section, people and customers with match/action, warnings, blockers). "
            "Writes nothing. Give file_path (a file name inside the account-exports folder) or, for small files, content_base64 (up to about 2 MB); passphrase only for encrypted files (.enc). "
            "Options as in bublex_import_account. Run this before every import."
        ),
        "inputSchema": _schema(dict(_ACCOUNT_IMPORT_PROPS)),
    },
    {
        "name": "bublex_import_account",
        "description": (
            "Import a .bublex-account file (input as in bublex_preview_account_import). mode 'merge' (default) adds what is missing and can be repeated safely; 'replace' archives the target account's existing items first "
            "(nothing is deleted) and then imports; 'new' creates '<Name> (imported YYYY-MM-DD)'. People and customers are matched, not duplicated. Search-index updates are queued and an audit note is added to the account. "
            "Blockers from the preview stop the import. Needs the 'Account export and import' feature."
        ),
        "inputSchema": _schema(dict(_ACCOUNT_IMPORT_PROPS)),
    },
    {
        "name": "bublex_get_update_status",
        "description": "Read-only: is the running Bublex behind the origin/main branch (git install) or behind the newest release (Homebrew install: running_version, latest_version)? Returns status (disabled, unchecked, up_to_date, behind, restart_needed, not_on_main, cannot_check), the running and latest commit, how many commits behind, their subjects, the new changelog titles and the update steps. The check is a feature flag (update_check, on by default) because it contacts the git remote; with check_now=true it checks now, otherwise it returns the last result. This tool never updates anything.",
        "inputSchema": _schema({"check_now": {"type": "boolean", "default": False}}),
    },
    {
        "name": "bublex_get_ai_activity",
        "description": "Read-only and cheap: what the AI side is doing right now. tasks lists what can be stopped ({id, title, kind}; see bublex_stop_ai_task). ollama.active lists every model request in flight, also Claude / OpenAI-compatible / Bob, with id, kind, feature and feature_label such as 'Goals' or 'Search index', provider, model, started_at, seconds, a one-line title, stoppable and stop_id. ai.reachable says whether Ollama answers (ai.reason is 'ai_unavailable' when it does not; cached for a few seconds). index: how many notes wait for background indexing (queued, retrying, active); reembed_job: the state of a full re-embed job. Use it to check that AI features can work before asking for a summary, to decide whether to wait, or to follow bublex_reindex_notes.",
        "inputSchema": _schema({}),
    },
    {
        "name": "bublex_stop_ai_task",
        "description": "Stop AI work that runs right now: one task by id (tasks[].id of bublex_get_ai_activity, such as call:12 or job:goal_review), or everything with all=true. The model call really ends and nothing half-written is saved. The waiting request answers 'Stopped by you'; goal jobs keep what they found until then; notes dropped from the index queue stay marked as waiting. Other ids: job:goal_check, job:reindex, job:index_queue. Returns stopped: the titles of what was stopped (empty when it had already ended).",
        "inputSchema": _schema({"id": {"type": "string", "description": "tasks[].id"}, "all": {"type": "boolean", "description": "Stop everything."}}),
    },
    {
        "name": "bublex_reindex_notes",
        "description": "Queue notes for background re-indexing and return immediately. scope: failed (default), missing (pending + failed + never indexed) or all. Use bublex_get_index_health to follow progress. Not offered while AI or search by meaning is switched off; while the vector store could not be opened it answers with the reason vector_store_unavailable.",
        "inputSchema": _schema({"scope": {"type": "string", "enum": ["failed", "missing", "all"], "default": "failed"}}),
    },
    {
        "name": "bublex_update_auto_archive_settings",
        "description": "Change the activity settings: the auto-archive rules for completed activities (auto_archive_enabled, auto_archive_days = completed more than N days ago, minimum 7, default 90, auto_archive_include_cancelled) and the thresholds of the Today digest / notifications: stale_account_days (no note for N days, 7-730, default 30), stale_opportunity_days (open opportunity not checked for N days, 1-365, default 14) and due_soon_days (activities due within N days are 'due soon', 1-30, default 7). Returns the new status including how many activities are eligible now.",
        "inputSchema": _schema({"auto_archive_enabled": {"type": "boolean"}, "auto_archive_days": {"type": "integer", "minimum": 7, "maximum": 3650}, "auto_archive_include_cancelled": {"type": "boolean"}, "stale_account_days": {"type": "integer", "minimum": 7, "maximum": 730}, "stale_opportunity_days": {"type": "integer", "minimum": 1, "maximum": 365}, "due_soon_days": {"type": "integer", "minimum": 1, "maximum": 30}}),
    },
    {
        "name": "bublex_run_auto_archive",
        "description": "Run auto-archive now with the current rules (also when the daily run is switched off). Archives completed activities older than the configured days; archived_by is set to auto. Returns how many were archived. Reversible with bublex_restore_auto_archived or by unarchiving single activities.",
        "inputSchema": _schema({}),
    },
    {
        "name": "bublex_restore_auto_archived",
        "description": "Unarchive every auto-archived activity and exempt them from future auto-archiving. Manually archived activities are not touched. Returns how many were restored.",
        "inputSchema": _schema({}),
    },
    {
        "name": "bublex_create_opportunity",
        "description": "Add an opportunity link to an account. Salesforce links start as stage engage, amount 5000 EUR unless you pass other values (null = leave empty). Optionally set stage (engage|qualify|design|propose|negotiate|closing|closed), outcome (won|lost, closed only), amount, currency and last_checked. Returns the existing one (created: false) when the link is already there.",
        "inputSchema": _schema(
            {
                "account_id": _POSITIVE_ID,
                "title": {"type": "string", "minLength": 1},
                "link": {"type": "string", "minLength": 1},
                "note_ids": INT_LIST,
                "archived": {"type": "boolean"},
                "amount": {"type": ["number", "null"], "minimum": 0},
                "currency": {"type": ["string", "null"], "description": "3-letter code, e.g. EUR"},
                "stage": {"type": ["string", "null"], "enum": [*OPPORTUNITY_STAGES, None]},
                "outcome": {"type": ["string", "null"], "enum": [*OPPORTUNITY_OUTCOMES, None], "description": "Only with stage 'closed'"},
                "last_checked": {"type": ["string", "null"], "description": "YYYY-MM-DD, when it was last checked in Salesforce"},
            },
            ["account_id", "title", "link"],
        ),
    },
    {
        "name": "bublex_update_opportunity",
        "description": "Update an opportunity link: title, link, linked notes (add_note_ids / remove_note_ids; note_ids replaces the list), linked activities (action_item_ids, replaces the list), archived flag, pipeline details (stage, outcome, amount, currency, last_checked; null clears), or move it to another account (account_id).",
        "inputSchema": _schema(
            {
                "opportunity_id": {"type": ["integer", "string"], "description": "Integer id from bublex_list_opportunities (the old '<account_id>:<index>' form is still accepted for now)"},
                "title": {"type": "string", "minLength": 1},
                "link": {"type": "string", "minLength": 1},
                "account_id": _POSITIVE_ID,
                "note_ids": INT_LIST,
                "add_note_ids": INT_LIST,
                "remove_note_ids": INT_LIST,
                "action_item_ids": INT_LIST,
                "archived": {"type": "boolean"},
                "amount": {"type": ["number", "null"], "minimum": 0},
                "currency": {"type": ["string", "null"], "description": "3-letter code, e.g. EUR"},
                "stage": {"type": ["string", "null"], "enum": [*OPPORTUNITY_STAGES, None]},
                "outcome": {"type": ["string", "null"], "enum": [*OPPORTUNITY_OUTCOMES, None], "description": "Only with stage 'closed'"},
                "last_checked": {"type": ["string", "null"], "description": "YYYY-MM-DD, when it was last checked in Salesforce"},
            },
            ["opportunity_id"],
        ),
    },
    {
        "name": "bublex_delete_opportunity",
        "description": "Delete an opportunity link from an account.",
        "inputSchema": _schema({"opportunity_id": {"type": ["integer", "string"], "description": "Integer id from bublex_list_opportunities"}}, ["opportunity_id"]),
    },
    {
        "name": "bublex_list_note_links",
        "description": "List the links of a note (both directions) to other notes.",
        "inputSchema": _schema({"note_id": _POSITIVE_ID}, ["note_id"]),
    },
    {
        "name": "bublex_create_note_link",
        "description": "Link two notes. link_type: related, follows, blocks, references, duplicate or stacked (target stacked under source in the notes list; same as bublex_stack_note). Returns the existing link (created: false) if present.",
        "inputSchema": _schema(
            {
                "source_note_id": _POSITIVE_ID,
                "target_note_id": _POSITIVE_ID,
                "link_type": {"type": "string", "enum": [t.value for t in NoteLinkType], "default": "related"},
            },
            ["source_note_id", "target_note_id"],
        ),
    },
    {
        "name": "bublex_stack_note",
        "description": (
            "Stack a note under another note of the same account, like papers on a pile: the notes list shows them as one framed stack with "
            "note_id under under_note_id. Both notes keep their text, versions and links; nothing is merged. A note sits under one note only, "
            "so stacking it again moves it. A loop (a note under its own stack) is refused. Undo with bublex_unstack_note."
        ),
        "inputSchema": _schema({"note_id": _POSITIVE_ID, "under_note_id": _POSITIVE_ID}, ["note_id", "under_note_id"]),
    },
    {
        "name": "bublex_unstack_note",
        "description": "Take a note out of its stack (the notes stacked under it stay with it). Returns the note it was under (previous_under_note_id).",
        "inputSchema": _schema({"note_id": _POSITIVE_ID}, ["note_id"]),
    },
    {
        "name": "bublex_merge_notes",
        "description": (
            "Merge 2-20 notes of ONE account into a single note. The main note (target_id, default the newest by meeting date) keeps its text on top; "
            "each other note follows as '## <title> (DD.MM.YYYY)', newest first. Tags, people, customer contacts, files, note links, activities and "
            "opportunities move to the main note; if any note is sensitive the result is sensitive. The main note's previous text is kept as version 'Before merge'. "
            "originals: 'archive' (default, restorable with bublex_update_note is_archived=false), 'delete' (permanent) or 'keep'. "
            "Use dry_run first to see the counts (and the preview text for non-sensitive notes). Different accounts are refused."
        ),
        "inputSchema": _schema(
            {
                "note_ids": {"type": "array", "items": {"type": "integer"}, "minItems": 2, "maxItems": 20},
                "target_id": {"type": "integer", "minimum": 1, "description": "Main note, one of note_ids. Default: the newest by meeting date."},
                "title": {"type": "string", "minLength": 1, "description": "Title of the merged note. Default: the main note's title."},
                "originals": {"type": "string", "enum": ["archive", "delete", "keep"], "default": "archive"},
                "dry_run": {"type": "boolean", "default": False},
            },
            ["note_ids"],
        ),
    },
    {
        "name": "bublex_bulk_update_notes",
        "description": (
            "Apply ONE action to up to 200 notes in one transaction (same as the selection bar in the notes list). "
            "action: archive, unarchive, add_tag, remove_tag (tag), assign_person, unassign_person (person_id), move (account_id). "
            "Unknown ids fail individually and never block the others; the import audit tag cannot be removed. Changed notes are re-indexed. "
            "Answer is compact: counts, changed_ids, unchanged_ids and failures (id + reason), never note text. "
            "Use dry_run first to see what would change without writing."
        ),
        "inputSchema": _schema(
            {
                "note_ids": {"type": "array", "items": {"type": "integer"}, "minItems": 1, "maxItems": 200},
                "action": {"type": "string", "enum": ["archive", "unarchive", "add_tag", "remove_tag", "assign_person", "unassign_person", "move"]},
                "tag": {"type": "string", "description": "For add_tag / remove_tag."},
                "person_id": {"type": "integer", "minimum": 1, "description": "For assign_person / unassign_person."},
                "account_id": {"type": "integer", "minimum": 1, "description": "For move: the target account."},
                "dry_run": {"type": "boolean", "default": False},
            },
            ["note_ids", "action"],
        ),
    },
    {
        "name": "bublex_bulk_update_action_items",
        "description": (
            "Apply ONE action to up to 200 activities in one transaction (same as the selection bar in the activities list). "
            "action: archive, unarchive, set_status (status open|in_progress|completed|cancelled), set_due_date (due_date YYYY-MM-DD, null clears it), "
            "assign_person, unassign_person (person_id), move (account_id). Unknown ids or an impossible due date fail individually. "
            "Answer is compact: counts, changed_ids, unchanged_ids and failures (id + reason). Use dry_run first to see what would change."
        ),
        "inputSchema": _schema(
            {
                "action_item_ids": {"type": "array", "items": {"type": "integer"}, "minItems": 1, "maxItems": 200},
                "action": {"type": "string", "enum": ["archive", "unarchive", "set_status", "set_due_date", "assign_person", "unassign_person", "move"]},
                "status": {"type": "string", "enum": ["open", "in_progress", "completed", "cancelled"]},
                "due_date": {"type": ["string", "null"], "description": "YYYY-MM-DD, or null to clear (also clears the times)."},
                "person_id": {"type": "integer", "minimum": 1},
                "account_id": {"type": "integer", "minimum": 1},
                "dry_run": {"type": "boolean", "default": False},
            },
            ["action_item_ids", "action"],
        ),
    },
    {
        "name": "bublex_delete_note_link",
        "description": "Delete a note link by id (see bublex_list_note_links).",
        "inputSchema": _schema({"link_id": _POSITIVE_ID}, ["link_id"]),
    },
    {
        "name": "bublex_list_recurring_action_items",
        "description": (
            "List recurring activity templates (daily/weekly/biweekly/monthly/quarterly), optionally per account or active state. "
            "Archived templates are hidden unless include_archived/archived is set."
        ),
        "inputSchema": _schema(
            {
                "account_id": _POSITIVE_ID,
                "is_active": {"type": "boolean"},
                "include_archived": {"type": "boolean", "default": False},
                "archived": {"type": "boolean", "description": "true = only archived templates, false = only active (overrides include_archived)."},
                "include_private": {"type": "boolean", "default": False, "description": "Without account_id: also templates of personal (private) accounts; left out by default."},
            }
        ),
    },
    {
        "name": "bublex_create_recurring_action_item",
        "description": "Create a recurring activity. Weekly: next_generation_date sets the weekday; recurrence_day = day of month.",
        "inputSchema": _schema(
            {
                "account_id": _POSITIVE_ID,
                "title": {"type": "string", "minLength": 1},
                "description": {"type": "string"},
                "recurrence_pattern": {"type": "string", "enum": [p.value for p in RecurrencePattern]},
                "recurrence_day": {"type": ["integer", "null"], "minimum": 0, "maximum": 31},
                "is_active": {"type": "boolean"},
                "next_generation_date": {"type": "string", "format": "date", "description": "Defaults to today"},
            },
            ["account_id", "title", "recurrence_pattern"],
        ),
    },
    {
        "name": "bublex_update_recurring_action_item",
        "description": "Update a recurring activity (title, schedule, active flag, next generation date) or archive it (is_archived: an archived template stops generating; generated activities are kept).",
        "inputSchema": _schema(
            {
                "recurring_action_item_id": _POSITIVE_ID,
                "title": {"type": "string", "minLength": 1},
                "description": {"type": ["string", "null"]},
                "recurrence_pattern": {"type": "string", "enum": [p.value for p in RecurrencePattern]},
                "recurrence_day": {"type": ["integer", "null"], "minimum": 0, "maximum": 31},
                "is_active": {"type": "boolean"},
                "is_archived": {"type": "boolean"},
                "next_generation_date": {"type": "string", "format": "date"},
            },
            ["recurring_action_item_id"],
        ),
    },
    {
        "name": "bublex_delete_recurring_action_item",
        "description": "Delete a recurring activity template. Activities it already generated are kept.",
        "inputSchema": _schema({"recurring_action_item_id": _POSITIVE_ID}, ["recurring_action_item_id"]),
    },
    {
        "name": "bublex_list_product_highlights",
        "description": "List highlighted product names (and whether each is a competitor).",
        "inputSchema": _schema({}),
    },
    {
        "name": "bublex_create_product_highlight",
        "description": "Add a highlighted product name. Returns the existing one (created: false) on a name clash.",
        "inputSchema": _schema(
            {"product_name": {"type": "string", "minLength": 1}, "is_competitor": {"type": "boolean"}}, ["product_name"]
        ),
    },
    {
        "name": "bublex_update_product_highlight",
        "description": "Rename a product highlight or change its competitor flag.",
        "inputSchema": _schema(
            {"highlight_id": _POSITIVE_ID, "product_name": {"type": "string", "minLength": 1}, "is_competitor": {"type": "boolean"}},
            ["highlight_id"],
        ),
    },
    {
        "name": "bublex_delete_product_highlight",
        "description": "Delete a product highlight.",
        "inputSchema": _schema({"highlight_id": _POSITIVE_ID}, ["highlight_id"]),
    },
    {
        "name": "bublex_import_email",
        "description": (
            "Create a note of type email from a pasted e-mail (raw_text, with or without headers) or an .eml file (eml_base64). "
            "Subject becomes the title, from/to/cc/date and the text body (HTML is converted to text) the content, allowed attachments "
            "(size-limited) are stored as note attachments. The account is account_id, else the default account. Duplicates are detected "
            "by Message-ID: the existing note is returned with duplicate: true unless allow_duplicate. People and customer contacts are "
            "never created: matches (customers by e-mail, people by name) come back as suggestions; pass person_ids / customer_ids to assign. "
            "preview_only: true parses and returns the suggestions without writing. Sensitive notes (is_sensitive) are created but never echoed."
        ),
        "inputSchema": _schema(
            {
                "raw_text": {"type": "string", "description": "The e-mail as pasted text (full source with headers, or just the body)."},
                "eml_base64": {"type": "string", "description": "Base64 of an .eml file (alternative to raw_text)."},
                "account_id": _POSITIVE_ID,
                "person_ids": INT_LIST,
                "customer_ids": INT_LIST,
                "is_sensitive": {"type": "boolean", "default": False},
                "include_attachments": {"type": "boolean", "default": True},
                "allow_duplicate": {"type": "boolean", "default": False},
                "preview_only": {"type": "boolean", "default": False},
            }
        ),
    },
    {
        "name": "bublex_get_email_capture_status",
        "description": "Read-only: e-mail capture settings (watch folder, default account, whether capture and the folder watcher are on), the summary of the last watcher run and the most recent captured e-mails.",
        "inputSchema": _schema({}),
    },
    {
        "name": "bublex_run_email_watcher",
        "description": "Process the configured watch folder now: imports its .eml files, moves them to processed/ (or failed/) and returns the summary. Works while the automatic watcher is off; fails when no folder is configured.",
        "inputSchema": _schema({}),
    },
    {
        "name": "bublex_find_note_promises",
        "description": (
            "Read-only: lists every commitment in a note (open checkboxes, next steps, 'I will send ... by Friday') as suggestions: "
            "text, owner_side ('ours' = our team owes it, 'customer' = they owe it), owner_name with person_id / customer_id when matched to the account, "
            "due_date (YYYY-MM-DD, relative dates resolved against the note date), source_quote. Commitments that already exist as an activity linked to the note are left out. "
            "Nothing is created: use bublex_create_action_item for the ones the user confirms. Sensitive notes are refused. use_model=false reads only checkboxes and next steps (fast, no AI)."
        ),
        "inputSchema": _schema({"note_id": {"type": "integer"}, "use_model": {"type": "boolean", "description": "default true; false = deterministic parsing only"}}, ["note_id"]),
    },
    {
        "name": "bublex_get_week_review",
        "description": (
            "Read-only 'Week in review' (where my time went), one call: totals (notes, customer / internal / partner / on-site meetings, "
            "activities created / completed / overdue now, opportunities checked / updated, files) with deltas against the previous period, "
            "per-account rows (notes, meetings by type, activities done and open, share_pct of the period by notes + completed activities), "
            "top topics (note tags and product names) and highlights (note titles with date; sensitive notes appear with their title only). "
            "start = any date, moved back to its Monday (default: this week); weeks 1-4. summary=true also asks the local model for a 4-sentence "
            "'my week' paragraph (slower; the facts are returned even if the model fails). Use it as the start of a manager report."
        ),
        "inputSchema": _schema({
            "start": {"type": "string", "format": "date", "description": "YYYY-MM-DD, any day of the first week; default this week"},
            "weeks": {"type": "integer", "minimum": 1, "maximum": 4, "description": "default 1"},
            "summary": {"type": "boolean", "description": "default false; true asks the model for the paragraph"},
            "include_private": {"type": "boolean", "default": False, "description": "Also count personal (private) accounts; left out by default."},
        }),
    },
    {
        "name": "bublex_get_voice_status",
        "description": "Read-only: whether voice notes are switched on, whether faster-whisper and the speech model are installed on this computer, the model name and what to do if not (install / download commands). Nothing is ever downloaded automatically.",
        "inputSchema": _schema({}),
    },
    {
        "name": "bublex_get_sponsorship",
        "description": "Read-only: plan (free or sponsor), end date, note count and note limit of this database. Free plan: creating notes answers note_limit when the database is full. A person enters the token in Settings; no tool reads or sets it.",
        "inputSchema": _schema({}),
    },
    {
        "name": "bublex_summarize_meeting",
        "description": (
            "Write meeting minutes (## Summary, ## Decisions, ## Next steps) from a transcript text with the local model (AI feature meeting_summary, "
            "the model can be chosen in Settings -> AI). Nothing is stored: add the result to a note with bublex_update_note. Needs voice notes switched on."
        ),
        "inputSchema": _schema(
            {"text": {"type": "string", "description": "The transcript, e.g. from bublex_transcribe_audio"}, "language": {"type": "string", "enum": ["de", "en"], "description": "Language of the minutes; default: the transcript's language"}},
            ["text"],
        ),
    },
    {
        "name": "bublex_transcribe_audio",
        "description": (
            "Transcribe a recording locally and attach the text to a note as a transcript attachment (read by the AI summary, not vectorized). "
            "Pass the audio as audio_base64 with mime_type or filename (webm, ogg, wav, mp3, m4a, mp4, aac). The recording is discarded unless keep_audio is true. "
            "Fails with instructions when voice notes are off or faster-whisper / the model is not installed. Real-time recording happens in the app; this tool is for existing audio files."
        ),
        "inputSchema": _schema(
            {
                "note_id": _POSITIVE_ID,
                "audio_base64": {"type": "string"},
                "mime_type": {"type": "string", "description": "e.g. audio/webm or audio/mp4"},
                "filename": {"type": "string", "description": "Used to detect the type when mime_type is missing, e.g. memo.m4a"},
                "language": {"type": "string", "description": "de, en, ... (omit to detect)"},
                "keep_audio": {"type": "boolean", "default": False},
            },
            ["note_id", "audio_base64"],
        ),
    },
    {
        "name": "bublex_export_ics",
        "description": (
            "Return calendar (.ics) text for Outlook/Exchange/Apple Calendar: one activity (activity_id, needs a due date and include_in_calendar on), one dated note "
            "(note_id) or the feed of open activities with a due date that are set to show in the calendar (feed: true; filters account_id, person_id or person_ids for several people (any of them), customer_id, overdue). "
            "Each event is a timed busy block 08:00-20:00 on the date in the local time zone (tz overrides, e.g. Europe/Berlin), METHOD:PUBLISH, "
            "stable UID so updates replace the event; attendees are customer contacts with an e-mail address; sensitive notes contribute their title only."
        ),
        "inputSchema": _schema(
            {
                "activity_id": _POSITIVE_ID,
                "note_id": _POSITIVE_ID,
                "feed": {"type": "boolean", "default": False},
                "account_id": _POSITIVE_ID,
                "person_id": _POSITIVE_ID,
                "person_ids": {"type": "array", "items": _POSITIVE_ID, "description": "Feed only: several people, activities assigned to any of them (union with person_id)"},
                "customer_id": _POSITIVE_ID,
                "overdue": {"type": "boolean", "default": False, "description": "Feed only: just activities due before today"},
                "include_private": {"type": "boolean", "default": False, "description": "Feed only: also activities of personal (private) accounts when no account_id is given; left out by default."},
                "tz": {"type": "string", "description": "IANA time zone, default: CALENDAR_TIMEZONE or this computer's"},
            }
        ),
    },
    {
        "name": "bublex_import_ics",
        "description": (
            "Create a meeting note from an event in an .ics file (ics_text or ics_base64). The title, start date, location and description are taken from the event; "
            "a place as location makes it an onsite note, an empty location or a link a customer meeting. Attendees come back as suggestions (customers by e-mail, people by name); "
            "pass person_ids / customer_ids to assign. Duplicates are detected by the event UID (existing note returned with duplicate: true unless allow_duplicate). "
            "preview_only: true lists the events (and suggestions) without writing; with several events choose one with uid or index."
        ),
        "inputSchema": _schema(
            {
                "ics_text": {"type": "string"},
                "ics_base64": {"type": "string"},
                "uid": {"type": "string"},
                "index": {"type": "integer", "minimum": 0},
                "account_id": _POSITIVE_ID,
                "person_ids": INT_LIST,
                "customer_ids": INT_LIST,
                "is_sensitive": {"type": "boolean", "default": False},
                "allow_duplicate": {"type": "boolean", "default": False},
                "preview_only": {"type": "boolean", "default": False},
            }
        ),
    },
    {
        "name": "bublex_list_note_templates",
        "description": "List note templates including their content. System templates are read-only.",
        "inputSchema": _schema({}),
    },
    {
        "name": "bublex_create_note_template",
        "description": "Create a custom note template. Returns the existing one (created: false) on a name clash.",
        "inputSchema": _schema(
            {
                "name": {"type": "string", "minLength": 1},
                "description": {"type": "string"},
                "content_template": {"type": "string"},
                "meeting_type": {"type": "string", "enum": MEETING_TYPES},
                "default_tags": {"type": "array", "items": {"type": "string"}},
            },
            ["name", "content_template"],
        ),
    },
    {
        "name": "bublex_update_note_template",
        "description": "Update a custom note template. System templates cannot be changed.",
        "inputSchema": _schema(
            {
                "template_id": _POSITIVE_ID,
                "name": {"type": "string", "minLength": 1},
                "description": {"type": ["string", "null"]},
                "content_template": {"type": "string"},
                "meeting_type": {"type": "string", "enum": MEETING_TYPES},
                "default_tags": {"type": "array", "items": {"type": "string"}},
            },
            ["template_id"],
        ),
    },
    {
        "name": "bublex_delete_note_template",
        "description": "Delete a custom note template. System templates cannot be deleted.",
        "inputSchema": _schema({"template_id": _POSITIVE_ID}, ["template_id"]),
    },
    {
        "name": "bublex_list_saved_views",
        "description": "List saved views (named filter presets, the 'Saved views' in the Filters menu), with their filters, ordered as in the UI. Scope 'accounts' holds person_ids (array; the older single person_id is still read), search and only_with_notes. Scope 'activities' holds person_ids (-1 = unassigned), account_ids, statuses, due (overdue|week), search, show_archived, order_by (position|due_date|created_at) and group_by (none|due|status|owner|account).",
        "inputSchema": _schema({"scope": {"type": "string", "enum": list(SAVED_VIEW_SCOPES)}}),
    },
    {
        "name": "bublex_create_saved_view",
        "description": "Save a named filter combination. Returns the existing view (created: false) when the name is already used in that scope. For scope 'accounts' the filters are person_ids (array of integers; the older single person_id is still understood), search (string) and only_with_notes (boolean). For scope 'activities' use person_ids, account_ids, statuses (open|in_progress|completed|cancelled), due (overdue|week), search, show_archived, order_by (position|due_date|created_at) and group_by (none|due|status|owner|account).",
        "inputSchema": _schema(
            {
                "scope": {"type": "string", "enum": list(SAVED_VIEW_SCOPES)},
                "name": {"type": "string", "minLength": 1, "maxLength": 80},
                "filters": {"type": "object"},
            },
            ["scope", "name"],
        ),
    },
    {
        "name": "bublex_update_saved_view",
        "description": "Rename a saved view, replace its filters or change its position.",
        "inputSchema": _schema(
            {
                "view_id": _POSITIVE_ID,
                "name": {"type": "string", "minLength": 1, "maxLength": 80},
                "filters": {"type": "object"},
                "position": {"type": "integer", "minimum": 0},
            },
            ["view_id"],
        ),
    },
    {
        "name": "bublex_delete_saved_view",
        "description": "Delete a saved view. Nothing else is affected.",
        "inputSchema": _schema({"view_id": _POSITIVE_ID}, ["view_id"]),
    },
]

MANAGE_HANDLERS = {
    "bublex_list_roles": _list_roles,
    "bublex_create_role": _create_role,
    "bublex_update_role": _update_role,
    "bublex_delete_role": _delete_role,
    "bublex_create_person": _create_person,
    "bublex_update_person": _update_person,
    "bublex_create_customer": _create_customer,
    "bublex_update_customer": _update_customer,
    "bublex_update_account": _update_account,
    "bublex_set_account_health": _set_account_health,
    "bublex_list_clusters": _list_clusters,
    "bublex_create_cluster": _create_cluster,
    "bublex_update_cluster": _update_cluster,
    "bublex_delete_cluster": _delete_cluster,
    "bublex_archive": _archive,
    "bublex_restore": _restore,
    "bublex_get_account_impact": _get_account_impact,
    "bublex_list_archive": _list_archive,
    "bublex_list_opportunities": _list_opportunities,
    "bublex_get_opportunity_summary": _opportunity_summary,
    "bublex_get_auto_archive_status": _auto_archive_status,
    "bublex_get_doctor": _get_doctor,
    "bublex_get_index_health": _get_index_health,
    "bublex_get_storage_info": _get_storage_info,
    "bublex_list_backups": _list_backups,
    "bublex_get_attachment_storage": _get_attachment_storage,
    "bublex_update_attachment_storage": _update_attachment_storage,
    "bublex_export_account": _export_account,
    "bublex_preview_account_import": _preview_account_import,
    "bublex_import_account": _import_account,
    "bublex_get_update_status": _get_update_status,
    "bublex_get_ai_activity": _get_ai_activity,
    "bublex_stop_ai_task": _stop_ai_task,
    "bublex_reindex_notes": _reindex_notes,
    "bublex_update_auto_archive_settings": _update_auto_archive_settings,
    "bublex_run_auto_archive": _run_auto_archive,
    "bublex_restore_auto_archived": _restore_auto_archived,
    "bublex_create_opportunity": _create_opportunity,
    "bublex_update_opportunity": _update_opportunity,
    "bublex_delete_opportunity": _delete_opportunity,
    "bublex_list_note_links": _list_note_links,
    "bublex_create_note_link": _create_note_link,
    "bublex_stack_note": _stack_note,
    "bublex_unstack_note": _unstack_note,
    "bublex_merge_notes": _merge_notes,
    "bublex_bulk_update_notes": _bulk_update_notes,
    "bublex_bulk_update_action_items": _bulk_update_action_items,
    "bublex_delete_note_link": _delete_note_link,
    "bublex_list_recurring_action_items": _list_recurring,
    "bublex_create_recurring_action_item": _create_recurring,
    "bublex_update_recurring_action_item": _update_recurring,
    "bublex_delete_recurring_action_item": _delete_recurring,
    "bublex_list_product_highlights": _list_highlights,
    "bublex_create_product_highlight": _create_highlight,
    "bublex_update_product_highlight": _update_highlight,
    "bublex_delete_product_highlight": _delete_highlight,
    "bublex_import_email": _import_email,
    "bublex_get_email_capture_status": _email_capture_status,
    "bublex_run_email_watcher": _run_email_watcher,
    "bublex_find_note_promises": _find_note_promises,
    "bublex_get_week_review": _get_week_review,
    "bublex_get_voice_status": _voice_status,
    "bublex_get_sponsorship": _sponsorship,
    "bublex_transcribe_audio": _transcribe_audio,
    "bublex_summarize_meeting": _summarize_meeting,
    "bublex_export_ics": _export_ics,
    "bublex_import_ics": _import_ics,
    "bublex_list_note_templates": _list_templates,
    "bublex_create_note_template": _create_template,
    "bublex_update_note_template": _update_template,
    "bublex_delete_note_template": _delete_template,
    "bublex_list_saved_views": _list_saved_views,
    "bublex_create_saved_view": _create_saved_view,
    "bublex_update_saved_view": _update_saved_view,
    "bublex_delete_saved_view": _delete_saved_view,
}


def _merge_records(db: Session, args: Dict[str, Any]) -> Dict[str, Any]:
    from app.services.entity_merge import MergeError, merge_records

    try:
        return merge_records(
            db, str(args.get("kind")), int(args["target_id"]), [int(i) for i in args["source_ids"]],
            args.get("originals", "archive"), bool(args.get("dry_run", False)),
        )
    except MergeError as exc:
        raise ValueError(exc.message) from exc


def _find_merge_candidates(db: Session, args: Dict[str, Any]) -> Dict[str, Any]:
    from app.services.entity_merge import MergeError, find_candidates

    try:
        return {"kind": args.get("kind"), "groups": find_candidates(db, str(args.get("kind")), bool(args.get("include_private")))}
    except MergeError as exc:
        raise ValueError(exc.message) from exc


def _export_data(db: Session, args: Dict[str, Any]) -> Dict[str, Any]:
    from app.services.data_export import ExportError, export_data

    try:
        result = export_data(db, str(args.get("kind")), str(args.get("format", "csv")), args.get("account_id"),
                             bool(args.get("include_archived")), bool(args.get("include_private")))
    except ExportError as exc:
        raise ValueError(exc.message) from exc
    return {k: result[k] for k in ("kind", "format", "filename", "count", "content")}


def _csv_bytes(args: Dict[str, Any]) -> bytes:
    text = args.get("csv_text")
    if not isinstance(text, str) or not text.strip():
        raise ValueError("csv_text is required (the content of the CSV file)")
    data = text.encode("utf-8")
    if len(data) > 2 * 1024 * 1024:
        raise ValueError("csv_text is larger than 2 MB")
    return data


def _preview_csv_import(db: Session, args: Dict[str, Any]) -> Dict[str, Any]:
    from app.services.csv_import_service import MappingError, preview_csv

    try:
        return preview_csv(_csv_bytes(args), args.get("delimiter") or None)
    except MappingError as exc:
        raise ValueError(str(exc)) from exc


def _import_csv(db: Session, args: Dict[str, Any]) -> Dict[str, Any]:
    from app.services.csv_import_service import MappingError, import_mapped

    mapping = args.get("mapping")
    if not isinstance(mapping, dict):
        raise ValueError("mapping is required: {account: <column>, region/city/address: <column>, people: {<column>: <role>}}")
    try:
        return import_mapped(db, _csv_bytes(args), mapping, args.get("delimiter") or None, bool(args.get("dry_run", False)))
    except MappingError as exc:
        raise ValueError(str(exc)) from exc


_MERGE_KIND = {"type": "string", "enum": ["person", "customer", "account"]}
EXTRA_TOOLS: List[Dict[str, Any]] = [
    {
        "name": "bublex_find_merge_candidates",
        "description": (
            "Groups of active people, customer contacts or accounts that look like duplicates (same normalised name or e-mail; "
            "same rules as bublex_check_duplicates). Read-only. Merge a group with bublex_merge_records."
        ),
        "inputSchema": _schema({"kind": _MERGE_KIND, "include_private": {"type": "boolean", "default": False}}, ["kind"]),
    },
    {
        "name": "bublex_merge_records",
        "description": (
            "Merge duplicate people, customer contacts or accounts into one target. Everything on the sources moves to the target without "
            "duplicating links it already has: people (team, note and activity assignments), customers (accounts, notes, activities, LinkedIn "
            "contacts), accounts (notes, activities, opportunities, team, contacts, clusters, LinkedIn data; notes are re-indexed). Empty fields of "
            "the target are filled from the sources. originals: 'archive' (default, restorable with bublex_restore), 'delete' (permanent) or 'keep'. "
            "Always run with dry_run=true first and show the counts to the user. Personal and normal accounts cannot be mixed."
        ),
        "inputSchema": _schema(
            {
                "kind": _MERGE_KIND,
                "target_id": _POSITIVE_ID,
                "source_ids": {"type": "array", "items": {"type": "integer", "minimum": 1}, "minItems": 1, "maxItems": 20},
                "originals": {"type": "string", "enum": ["archive", "delete", "keep"], "default": "archive"},
                "dry_run": {"type": "boolean", "default": False},
            },
            ["kind", "target_id", "source_ids"],
        ),
    },
    {
        "name": "bublex_export_data",
        "description": (
            "Export notes or accounts as CSV, JSON or Markdown text (kind: notes | accounts; format: csv | json | md). Filter with account_id; "
            "archived and personal accounts only with include_archived / include_private. Sensitive notes are placeholders only (no title, text, tags or people). "
            "Read-only. For handing one account to another Bublex use bublex_export_account."
        ),
        "inputSchema": _schema(
            {
                "kind": {"type": "string", "enum": ["notes", "accounts"]},
                "format": {"type": "string", "enum": ["csv", "json", "md"], "default": "csv"},
                "account_id": _POSITIVE_ID,
                "include_archived": {"type": "boolean", "default": False},
                "include_private": {"type": "boolean", "default": False},
            },
            ["kind"],
        ),
    },
    {
        "name": "bublex_preview_csv_import",
        "description": "Step 1 of the CSV import wizard: headers, detected delimiter, row count, first rows and a suggested column mapping of a CSV text. Read-only, writes nothing.",
        "inputSchema": _schema({"csv_text": {"type": "string", "description": "Content of the CSV file (up to 2 MB)"}, "delimiter": {"type": "string", "maxLength": 1}}, ["csv_text"]),
    },
    {
        "name": "bublex_import_csv",
        "description": (
            "Step 2 of the CSV import wizard: import accounts and their people with the column mapping chosen after bublex_preview_csv_import. "
            "mapping = {account: <column>, region/city/address: <column or null>, people: {<column>: <role name>}}. Existing accounts (by name) and people "
            "are updated, not duplicated; 'N.N.' and empty cells are skipped. Use dry_run=true to see the counts first."
        ),
        "inputSchema": _schema(
            {
                "csv_text": {"type": "string"},
                "mapping": {"type": "object"},
                "delimiter": {"type": "string", "maxLength": 1},
                "dry_run": {"type": "boolean", "default": False},
            },
            ["csv_text", "mapping"],
        ),
    },
]
EXTRA_HANDLERS = {
    "bublex_find_merge_candidates": _find_merge_candidates,
    "bublex_merge_records": _merge_records,
    "bublex_export_data": _export_data,
    "bublex_preview_csv_import": _preview_csv_import,
    "bublex_import_csv": _import_csv,
}

MANAGE_TOOLS.extend(EXTRA_TOOLS)
MANAGE_HANDLERS.update(EXTRA_HANDLERS)
