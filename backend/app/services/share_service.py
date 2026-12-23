"""
Share groups, accounts, people and customer contacts with a colleague
=====================================================================

Pure functions over a SQLAlchemy session; files, encryption and options are in ``share_transport.py``, the format in
``app/schemas/share.py``.

* ``build_share(db, request)``: the file as a dict. Any mix of single records, or all. ``full`` adds everything that
  hangs on the chosen accounts (notes, activities, opportunities, LinkedIn, ...), by way of ``account_export_service``.
* ``build_plan(db, share, options)``: what an import would do, record by record. Writes nothing.
* ``apply_plan(db, plan)``: does exactly that, in one transaction.

Matching (only against records that existed before the import, each used once):
    people, contacts  same e-mail, else same name (normalised as in ``duplicate_detection``; never when both have
                      different e-mails)
    accounts, groups  same normalised name; an account whose name only looks similar is offered, not chosen
    roles             name
Personal and normal accounts are never matched with each other. The caller overrides any of it per record
(``decisions``) and says who belongs to which account (``links``).

An import never overwrites, archives or deletes: a record that is used only gets its empty fields filled and links
added. New records get new ids from this database; a new group or account whose name is taken becomes "Name (2)".
A directory import writes no note. A full import adds the audit note of ``account_export_service`` to each account that
received something, so repeating it adds nothing.

Never exported: see ``NOT_EXPORTED``.
"""
from __future__ import annotations

import re
import uuid
from dataclasses import dataclass, field
from datetime import datetime, timezone
from typing import Any, Dict, Iterable, List, Optional, Tuple, Union

from sqlalchemy import func
from sqlalchemy.orm import Session, selectinload

from app.models.account import Account, person_accounts
from app.models.action_item import ActionItem, ActionItemNote
from app.models.cluster import Cluster, account_clusters
from app.models.customer import Customer, customer_accounts
from app.models.linkedin import LinkedInContact, LinkedInOutreach
from app.models.note import Note
from app.models.note_image import NoteImage
from app.models.note_link import NoteLink, NoteLinkType
from app.models.note_version import NoteVersion
from app.models.opportunity import OpportunityActionItem, OpportunityNote
from app.models.person import Person
from app.models.role import Role
from app.schemas.share import SHARE_KIND, SHARE_SCHEMA_VERSION, ShareFile
from app.services import account_export_service as bundles
from app.services.account_export_service import AccountExportError, ImportBlocked, SensitiveRequiresEncryption, _date, _dt, _iso, _ts
from app.services.default_account import default_account_id
from app.services.duplicate_detection import normalize_name
from app.services.entity_history import as_source
from app.services.entity_merge import _FILL

KINDS = ("groups", "accounts", "people", "customers")
_MODEL = {"groups": Cluster, "accounts": Account, "people": Person, "customers": Customer}
_LABEL = {"groups": "group", "accounts": "account", "people": "person", "customers": "customer contact"}
_FILL_FIELDS = {
    "groups": ("description",),
    "accounts": _FILL["account"],
    "people": ("title", "email", "phone", "address"),  # the role is handled by name
    "customers": _FILL["customer"],
}
ACTIONS = ("use", "create", "skip")
MAX_CANDIDATES = 5
_HEALTH = ("health_cadence_days", "health_snooze_until", "health_override_level", "health_override_until", "health_note")
# Tables that point at an exported table and are left out of a full export on purpose (checked by test_share.py).
NOT_EXPORTED = {
    "account_imports": "history of imports into this database",
    "calendar_imports": "bookkeeping of calendar files read here; the notes and activities made from them are exported",
    "email_captures": "bookkeeping of e-mails read here; the notes made from them are exported",
    "email_capture_settings": "a setting of this installation",
    "goal_achievements": "goals are personal and not part of an account",
    "goal_achievement_sources": "goals are personal and not part of an account",
}
_LEGAL_FORMS = {"gmbh", "ag", "se", "kg", "kgaa", "co", "ug", "ohg", "ev", "inc", "ltd", "llc", "plc", "corp", "sa", "sas", "bv", "nv", "spa", "srl"}


def _key(name: Optional[str]) -> str:
    return normalize_name(name) or (name or "").strip().casefold()  # names without latin letters keep their own spelling


def _mail(value: Optional[str]) -> str:
    return (value or "").strip().casefold()


# --------------------------------------------------------------------------- export

Selection = Union[str, Iterable[int], None]  # "all", ids, or nothing


@dataclass
class ShareRequest:
    groups: Selection = None
    accounts: Selection = None
    people: Selection = None
    customers: Selection = None
    include_linked: bool = True
    include_archived: Optional[bool] = None  # default: only in a full file
    include_personal: bool = False
    full: bool = False
    include_sensitive: bool = False
    include_attachments: bool = True
    max_attachment_mb: int = 25

    def __post_init__(self) -> None:
        if self.include_archived is None:
            self.include_archived = self.full


@dataclass
class _Picked:
    groups: Dict[int, Cluster]
    accounts: Dict[int, Account]
    people: Dict[int, Person]
    customers: Dict[int, Customer]
    warnings: List[str]


def _select(db: Session, req: ShareRequest) -> _Picked:
    warnings: List[str] = []
    general_id = default_account_id(db)

    def rows(kind: str) -> Dict[int, Any]:
        model, wanted = _MODEL[kind], getattr(req, kind)
        if wanted is None:
            return {}
        query = db.query(model)
        if kind in ("people", "customers"):
            query = query.options(selectinload(model.accounts))
        if wanted == "all":
            found = [r for r in query.order_by(model.id) if req.include_archived or r.archived_at is None]
            if kind == "accounts" and not req.full:
                found = [r for r in found if r.id != general_id]  # the built-in account for general activities
        else:
            ids = {int(i) for i in wanted}
            found = [r for r in query.order_by(model.id) if r.id in ids]
            missing = sorted(ids - {r.id for r in found})
            if missing:
                raise AccountExportError(f"Unknown {_LABEL[kind]} id(s): {', '.join(map(str, missing))}")
        if kind in ("people", "customers") and not req.include_personal:
            private = [r for r in found if r.accounts and all(a.is_personal for a in r.accounts)]
            if private:
                warnings.append(f"{len(private)} {'people' if kind == 'people' else 'customer contacts'} left out: they belong to personal accounts only.")
            found = [r for r in found if r not in private]
        if kind == "accounts" and not req.include_personal:
            personal = [r for r in found if r.is_personal]
            if personal:
                warnings.append(f"{len(personal)} personal account(s) left out.")
            found = [r for r in found if not r.is_personal]
        return {r.id: r for r in found}

    picked = _Picked(*(rows(kind) for kind in KINDS), warnings)

    if req.include_linked or req.full:
        def visible(row) -> bool:
            return (req.include_archived or row.archived_at is None) and (req.include_personal or not getattr(row, "is_personal", False))

        # a chosen person brings their accounts along, but not everybody else on those accounts
        via_contact = {a.id: a for contact in [*picked.people.values(), *picked.customers.values()] for a in contact.accounts if visible(a)}
        for group in picked.groups.values():
            picked.accounts.update({a.id: a for a in group.accounts if visible(a)})
        for account in picked.accounts.values():
            picked.people.update({p.id: p for p in account.assigned_persons if visible(p)})
            picked.customers.update({c.id: c for c in account.assigned_customers if visible(c)})
        picked.accounts.update(via_contact)
        for account in picked.accounts.values():
            picked.groups.update({g.id: g for g in account.clusters if visible(g)})
    return picked


def export_summary(db: Session, req: ShareRequest) -> Dict[str, Any]:
    """What a file with this selection would hold: counts, warnings and (full) the size in MB, roughly. Reads only."""
    picked = _select(db, req)
    counts = {kind: len(getattr(picked, kind)) for kind in KINDS}
    if not any(counts.values()):
        return {"counts": counts, "content": None, "warnings": picked.warnings}
    content = None
    if req.full:
        ids = list(picked.accounts)
        notes = db.query(Note.id).filter(Note.account_id.in_(ids))
        text_size = db.query(func.coalesce(func.sum(func.length(Note.content)), 0)).filter(Note.account_id.in_(ids)).scalar()
        text_size += db.query(func.coalesce(func.sum(func.length(NoteVersion.content)), 0)).filter(NoteVersion.note_id.in_(notes)).scalar()
        files = 0
        if req.include_attachments:
            files = db.query(func.coalesce(func.sum(NoteImage.size_bytes), 0)).filter(
                NoteImage.note_id.in_(notes), NoteImage.size_bytes <= req.max_attachment_mb * 1024 * 1024).scalar()
        content = {
            "notes": notes.count(),
            "sensitive_notes": notes.filter(Note.is_sensitive.is_(True)).count(),
            "activities": db.query(ActionItem.id).filter(ActionItem.account_id.in_(ids)).count(),
            "size_mb": round((text_size + files * 4 / 3) / 1024 / 1024, 1),
        }
    return {"counts": counts, "content": content, "warnings": picked.warnings}


def build_share(db: Session, req: ShareRequest, encrypted: bool = False) -> Dict[str, Any]:
    """The share file as a JSON-ready dict. Sensitive notes need ``encrypted`` (the caller encrypts the file)."""
    if req.include_sensitive and not encrypted:
        raise SensitiveRequiresEncryption("Sensitive notes can only be exported encrypted: set a passphrase or leave them out.")
    picked = _select(db, req)
    if not any(getattr(picked, kind) for kind in KINDS):
        raise AccountExportError("Nothing is selected, so there is nothing to export.")
    warnings: List[str] = []  # these travel in the file; what was left out as personal is for the sender only (export_summary)
    group_ref = {i: f"g{n}" for n, i in enumerate(picked.groups, start=1)}
    account_ref = {i: f"a{n}" for n, i in enumerate(picked.accounts, start=1)}
    person_ref: Dict[int, str] = {i: f"p{n}" for n, i in enumerate(picked.people, start=1)}
    customer_ref: Dict[int, str] = {i: f"c{n}" for n, i in enumerate(picked.customers, start=1)}

    def registered(refs: Dict[int, str], rows: Dict[int, Any], prefix: str):
        """A person or contact named on an exported note belongs to the file even when nobody picked them."""
        def ref(row) -> str:
            if row.id not in refs:
                refs[row.id] = f"{prefix}{len(refs) + 1}"
                rows[row.id] = row
            return refs[row.id]
        return ref

    content: List[Dict[str, Any]] = []
    cross: List[Dict[str, Any]] = []
    if req.full:
        shared = bundles.SharedExport(registered(person_ref, picked.people, "p"), registered(customer_ref, picked.customers, "c"))
        for account in picked.accounts.values():
            bundle = bundles.export_account(
                db, account.id, include_sensitive=req.include_sensitive, encrypted=encrypted,
                include_attachments=req.include_attachments, max_attachment_mb=req.max_attachment_mb, shared=shared,
            )
            bundle["clusters"] = []
            warnings += [f"{account.name}: {w}" for w in bundle["export_warnings"]]
            content.append({"account": account_ref[account.id], "bundle": bundle, **_export_linkedin(db, account.id, shared.customer_ref)})
        cross = _export_cross_links(db, shared, account_ref, warnings)

    dropped = 0

    def account_refs(row) -> List[str]:
        nonlocal dropped
        dropped += sum(1 for a in row.accounts if a.id not in account_ref and (req.include_personal or not a.is_personal))
        return [account_ref[a.id] for a in row.accounts if a.id in account_ref]

    def created(row) -> Optional[str]:
        return _ts(row.created_at) if req.full else None

    def contact(row, ref: str) -> Dict[str, Any]:
        return {"ref": ref, "name": row.name, "title": row.title, "email": row.email, "phone": row.phone, "address": row.address,
                "archived_at": _ts(row.archived_at), "created_at": created(row), "accounts": account_refs(row)}

    accounts = []
    for i, a in picked.accounts.items():
        entry = {
            "ref": account_ref[i], "name": a.name, "color": a.color, "icon_name": a.icon_name, "icon_color": a.icon_color,
            "location_city": a.location_city, "location_address": a.location_address, "regional_zuordnung": a.regional_zuordnung,
            "is_personal": bool(a.is_personal), "archived_at": _ts(a.archived_at), "created_at": created(a),
            "groups": [group_ref[g.id] for g in a.clusters if g.id in group_ref],
        }
        if req.full:
            health = {f: _iso(v) if hasattr(v := getattr(a, f), "isoformat") else v for f in _HEALTH}
            entry |= {"opportunity_links": a.salesforce_opportunities_links,
                      "health": health if any(v is not None for v in health.values()) else None}
        accounts.append(entry)
    people = []
    roles: Dict[str, Role] = {}
    for i, p in picked.people.items():
        if p.role is not None:
            roles[p.role.name] = p.role
        people.append({**contact(p, person_ref[i]), "role": p.role.name if p.role else (p.role_type or None),
                       "show_in_main_filter": bool(p.show_in_main_filter) if req.full else False})
    customers = [contact(c, customer_ref[i]) for i, c in picked.customers.items()]
    if dropped:
        warnings.append(f"{dropped} link(s) to accounts that are not in this file were left out. The accounts can be chosen during the import.")

    from app.version import git_info, version_info

    share = ShareFile(
        kind=SHARE_KIND,
        schema_version=SHARE_SCHEMA_VERSION,
        bundle_id=str(uuid.uuid4()),
        exported_at=datetime.now(timezone.utc).replace(microsecond=0).isoformat(),
        source={"app_version": version_info().get("version"), "git_commit": git_info().get("commit"), "instance": "bublex"},
        full=req.full,
        contains_sensitive=any(c["bundle"]["contains_sensitive"] for c in content),
        export_warnings=warnings,
        groups=[{"ref": group_ref[i], "name": g.name, "description": g.description, "archived_at": _ts(g.archived_at), "created_at": created(g)} for i, g in picked.groups.items()],
        roles=[{"name": r.name, "description": r.description, "color": r.color, "icon_name": r.icon_name} for r in roles.values()],
        accounts=accounts, people=people, customers=customers, content=content, cross_links=cross,
    )
    return share.model_dump(mode="json")


def _export_linkedin(db: Session, account_id: int, customer_ref) -> Dict[str, Any]:
    contacts = db.query(LinkedInContact).filter(LinkedInContact.account_id == account_id).order_by(LinkedInContact.id).all()
    refs = {c.id: f"l{n}" for n, c in enumerate(contacts, start=1)}
    linked = {c.id: c for c in db.query(Customer).filter(Customer.id.in_([c.customer_id for c in contacts if c.customer_id]))}
    messages = db.query(LinkedInOutreach).filter(LinkedInOutreach.account_id == account_id).order_by(LinkedInOutreach.id).all()
    return {
        "linkedin_contacts": [{
            "ref": refs[c.id], "name": c.name, "title": c.title, "linkedin_url": c.linkedin_url,
            "customer_ref": customer_ref(linked[c.customer_id]) if c.customer_id in linked else None,
            "status": c.status, "notes": c.notes, "info": c.info, "info_tldr": c.info_tldr,
            "info_updated_at": _ts(c.info_updated_at), "status_changed_at": _ts(c.status_changed_at),
            "created_at": _ts(c.created_at), "updated_at": _ts(c.updated_at),
        } for c in contacts],
        "linkedin_messages": [{
            "contact_ref": refs.get(m.contact_id), "recipient_name": m.recipient_name, "message": m.message, "prompt_name": m.prompt_name,
            "template_names": m.template_names, "product_names": m.product_names, "llm_model_used": m.llm_model_used,
            "created_at": _ts(m.created_at), "updated_at": _ts(m.updated_at),
        } for m in messages],
    }


def _export_cross_links(db: Session, shared: bundles.SharedExport, account_ref: Dict[int, str], warnings: List[str]) -> List[Dict[str, Any]]:
    """Links between items of two different accounts; both ends must be in the file."""
    notes, activities, opportunities = shared.note_refs, shared.activity_refs, shared.opportunity_refs
    pairs = [
        ("note_link", notes, notes, db.query(NoteLink.source_note_id, NoteLink.target_note_id, NoteLink.link_type)),
        ("parent_note", notes, notes, db.query(Note.id, Note.parent_note_id, Note.parent_note_id).filter(Note.parent_note_id.isnot(None))),
        ("activity_note", activities, notes, db.query(ActionItemNote.action_item_id, ActionItemNote.note_id, ActionItemNote.note_id)),
        ("opportunity_note", opportunities, notes, db.query(OpportunityNote.opportunity_id, OpportunityNote.note_id, OpportunityNote.note_id)),
        ("opportunity_activity", opportunities, activities,
         db.query(OpportunityActionItem.opportunity_id, OpportunityActionItem.action_item_id, OpportunityActionItem.action_item_id)),
    ]
    out, outside = [], 0
    for kind, sources, targets, query in pairs:
        for source_id, target_id, link_type in query:
            source, target = sources.get(source_id), targets.get(target_id)
            if source is None or target is None:
                outside += source is not None
            elif source[0] != target[0]:
                out.append({"kind": kind, "from_account": account_ref[source[0]], "from_ref": source[1],
                            "to_account": account_ref[target[0]], "to_ref": target[1], "link_type": link_type if kind == "note_link" else None})
    if outside:
        warnings.append(f"{outside} link(s) to items that are not in this file (other accounts, sensitive or import notes) were left out.")
    return out


# --------------------------------------------------------------------------- import: the plan


@dataclass
class ShareOptions:
    decisions: Dict[str, Dict[str, Any]] = field(default_factory=dict)  # ref -> {"action": use|create|skip, "id": int}
    links: Dict[str, List[Union[str, int]]] = field(default_factory=dict)  # person/contact -> accounts, account -> groups
    fill_empty: bool = True
    content: bool = True


@dataclass
class _Row:
    kind: str
    entry: Any
    candidates: List[Tuple[Any, str]] = field(default_factory=list)
    match: Any = None
    reason: Optional[str] = None
    action: str = "create"
    target: Any = None  # the existing record (use) or, after the import, the new one
    name: str = ""  # the name a new record gets
    fills: List[str] = field(default_factory=list)
    links: List[Tuple[Optional["_Row"], Any]] = field(default_factory=list)  # (row of the file, None) or (None, existing record)


@dataclass
class SharePlan:
    share: ShareFile
    options: ShareOptions
    rows: Dict[str, _Row]
    content: bool
    warnings: List[str] = field(default_factory=list)
    blockers: List[str] = field(default_factory=list)
    new_roles: List[str] = field(default_factory=list)
    content_counts: Optional[Dict[str, Dict[str, int]]] = None

    def of(self, kind: str) -> List[_Row]:
        return [r for r in self.rows.values() if r.kind == kind]


def _similar_account(a: str, b: str) -> bool:
    """"Acme Retail" and "Acme Retail GmbH", or one name holding all words of the other."""
    words_a = set(_key(a).split()) - _LEGAL_FORMS
    words_b = set(_key(b).split()) - _LEGAL_FORMS
    small, large = sorted((words_a, words_b), key=len)
    return bool(small) and small <= large and max(map(len, small)) >= 4


def _match_rows(db: Session, share: ShareFile, rows: Dict[str, _Row]) -> None:
    for kind in KINDS:
        existing = sorted(db.query(_MODEL[kind]).all(), key=lambda r: (r.archived_at is not None, r.id))
        by_name: Dict[str, List[Any]] = {}
        by_mail: Dict[str, List[Any]] = {}
        for record in existing:
            by_name.setdefault(_key(record.name), []).append(record)
            if kind in ("people", "customers") and _mail(record.email):
                by_mail.setdefault(_mail(record.email), []).append(record)
        taken: set = set()
        mine = [r for r in rows.values() if r.kind == kind]

        def claim(row: _Row, record, reason: str) -> None:
            if row.match is None and record.id not in taken:
                taken.add(record.id)
                row.match, row.reason = record, reason

        for row in mine:  # e-mail first for everybody, so a name can not take somebody else's record
            mail = _mail(getattr(row.entry, "email", None))
            for record in by_mail.get(mail, []) if mail else []:
                row.candidates.append((record, "same e-mail"))
                claim(row, record, "same e-mail")
        for row in mine:
            mail = _mail(getattr(row.entry, "email", None))
            for record in by_name.get(_key(row.entry.name), []):
                if kind == "accounts" and bool(record.is_personal) != row.entry.is_personal:
                    continue
                other = _mail(getattr(record, "email", None))
                different = bool(mail and other and mail != other)
                if all(record is not c for c, _ in row.candidates):
                    row.candidates.append((record, "same name, different e-mail" if different else "same name"))
                if not different:
                    claim(row, record, "same name")
            if kind in ("accounts", "groups") and row.match is None:
                numbered = re.compile(re.escape(row.entry.name) + r" \(\d+\)", re.IGNORECASE)
                for record in existing if any(c.id in taken for c, _ in row.candidates) else []:
                    if kind == "accounts" and bool(record.is_personal) != row.entry.is_personal:
                        continue
                    if numbered.fullmatch(record.name or ""):  # what an earlier import made of a second record with this name
                        claim(row, record, "same name")
            if kind == "accounts" and row.match is None:
                row.candidates += [(r, "similar name") for r in existing if bool(r.is_personal) == row.entry.is_personal
                                   and all(r is not c for c, _ in row.candidates) and _similar_account(r.name, row.entry.name)]
            if row.match is not None and all(row.match is not c for c, _ in row.candidates):
                row.candidates.insert(0, (row.match, row.reason))
            row.action = "use" if row.match is not None else "create"
            row.target = row.match


def _decide(db: Session, plan: SharePlan) -> None:
    rows, options = plan.rows, plan.options
    for ref, decision in options.decisions.items():
        row = rows.get(ref)
        if row is None:
            raise AccountExportError(f"decisions: '{ref}' is not in this file")
        row.action, row.target = decision["action"], None
        if row.action != "use":
            continue
        wanted = decision.get("id") or (row.match.id if row.match is not None else None)
        row.target = db.query(_MODEL[row.kind]).filter(_MODEL[row.kind].id == wanted).first() if wanted else None
        label = f"{_LABEL[row.kind].capitalize()} '{row.entry.name}'"
        if row.target is None:
            plan.blockers.append(f"{label}: the chosen existing record {wanted or ''} does not exist (any more).".replace("  ", " "))
        elif row.kind == "accounts" and bool(row.target.is_personal) != row.entry.is_personal:
            plan.blockers.append(f"{label}: a personal account cannot be combined with a normal one.")

    for kind in ("groups", "accounts"):
        names = {(r[0] or "").casefold() for r in db.query(_MODEL[kind].name)}
        for row in plan.of(kind):
            row.name = row.entry.name
            if row.action != "create":
                continue
            number = 2
            while row.name.casefold() in names:
                row.name, number = f"{row.entry.name} ({number})", number + 1
            if kind == "groups" or row.name != row.entry.name:
                names.add(row.name.casefold())
    for row in rows.values():
        row.name = row.name or row.entry.name
        if row.action == "use" and row.target is not None and options.fill_empty:
            row.fills = [f for f in _FILL_FIELDS[row.kind] if getattr(row.target, f) in (None, "") and getattr(row.entry, f)]
            if row.kind == "people" and row.entry.role and row.target.role_id is None and not row.target.role_type:
                row.fills.append("role")

    known = {r.name.casefold() for r in db.query(Role)}
    for row in plan.of("people"):
        role = (row.entry.role or "").strip()
        if role and role.casefold() not in known and (row.action == "create" or "role" in row.fills):
            known.add(role.casefold())
            plan.new_roles.append(role)


def _resolve_links(db: Session, plan: SharePlan) -> None:
    lost = 0
    for ref, wanted in plan.options.links.items():
        if ref not in plan.rows or plan.rows[ref].kind == "groups":
            raise AccountExportError(f"links: '{ref}' is not an account, person or customer contact of this file")
        other = "groups" if plan.rows[ref].kind == "accounts" else "accounts"
        for value in wanted:
            if isinstance(value, str) and (value not in plan.rows or plan.rows[value].kind != other):
                raise AccountExportError(f"links: '{value}' is not one of the {other} in this file")
    ids: Dict[str, set] = {"groups": set(), "accounts": set()}
    for ref, wanted in plan.options.links.items():
        ids["groups" if plan.rows[ref].kind == "accounts" else "accounts"].update(v for v in wanted if isinstance(v, int))
    found = {kind: {r.id: r for r in db.query(_MODEL[kind]).filter(_MODEL[kind].id.in_(wanted))} for kind, wanted in ids.items()}
    for ref, row in plan.rows.items():
        if row.kind == "groups" or row.action == "skip":
            continue
        other = "groups" if row.kind == "accounts" else "accounts"
        for value in dict.fromkeys(plan.options.links.get(ref, getattr(row.entry, other))):
            if isinstance(value, int):
                if value in found[other]:
                    row.links.append((None, found[other][value]))
                else:
                    plan.blockers.append(f"'{row.entry.name}': the chosen {_LABEL[other]} {value} does not exist (any more).")
            elif value in plan.rows and plan.rows[value].kind == other:
                if plan.rows[value].action == "skip":
                    lost += 1
                else:
                    row.links.append((plan.rows[value], None))
    if lost:
        plan.warnings.append(f"{lost} link(s) to skipped accounts or groups are not imported.")


def build_plan(db: Session, share: ShareFile, options: Optional[ShareOptions] = None, content_allowed: bool = True) -> SharePlan:
    """What the import does with every record of the file. Writes nothing; ``apply_plan`` carries out exactly this."""
    options = options or ShareOptions()
    rows = {entry.ref: _Row(kind=kind, entry=entry) for kind in KINDS for entry in getattr(share, kind)}
    plan = SharePlan(share, options, rows, content=bool(share.full and share.content and options.content and content_allowed))
    if share.full and options.content and not content_allowed:
        plan.warnings.append("The notes and activities in this file are not imported: \"Account export and import\" is switched off (Settings, Admin, Features).")
    _match_rows(db, share, rows)
    _decide(db, plan)
    _resolve_links(db, plan)
    archived = [r.target.name for r in rows.values() if r.action == "use" and r.target is not None and r.target.archived_at is not None]
    if archived:
        plan.warnings.append(f"{len(archived)} matched record(s) are in your archive and stay there: {', '.join(archived[:5])}{', …' if len(archived) > 5 else ''}.")
    if plan.content and not plan.blockers:
        _plan_content(db, plan)
    return plan


def _content_run(db: Session, plan: SharePlan, item, dry: bool) -> Optional[bundles._Run]:
    row = plan.rows.get(item.account)
    if row is None or row.kind != "accounts" or row.action == "skip":
        return None

    def targets(kind: str) -> Dict[str, Any]:
        return {r.entry.ref: r.target for r in plan.of(kind) if r.action != "skip"}

    shared = bundles.SharedImport(row.target, row.target.name if row.target is not None else row.name, targets("people"), targets("customers"))
    run = bundles._Run(db, item.bundle, bundles._default_options(item.bundle, None), dry=dry, shared=shared)
    run.execute()
    return run


def _plan_content(db: Session, plan: SharePlan) -> None:
    from app.sponsor import NoteLimitReached, room_for

    counts: Dict[str, Dict[str, int]] = {}
    new_notes = 0

    def add(section: str, new: int, existing: int) -> None:
        entry = counts.setdefault(section, {"new": 0, "existing": 0})
        entry["new"] += new
        entry["existing"] += existing

    for item in plan.share.content:
        run = _content_run(db, plan, item, dry=True)
        if run is None:
            continue
        for section in run.sections:
            if section not in ("people", "customers", "clusters"):
                add(section, run.created.get(section, 0), run.skipped.get(section, 0))
        added = _import_linkedin(db, plan, item, run.account, dry=True)
        add("linkedin", *added)
        if any(run.created.values()) or added[0]:
            new_notes += run.created.get("notes", 0) + 1  # and the audit note
        plan.warnings += [f"{run.target_name}: {w}" for w in run.warnings]
    plan.content_counts = counts
    try:
        room_for(db, new_notes)
    except NoteLimitReached as full:
        plan.blockers.append(f"{full} You can still import without notes and activities.")


# --------------------------------------------------------------------------- import: carrying it out


@as_source("import")
def apply_plan(db: Session, plan: SharePlan) -> Dict[str, Any]:
    """Import the file (one transaction, nothing is written on failure). ``ImportBlocked`` when the plan has blockers."""
    if plan.blockers:
        raise ImportBlocked(plan.blockers)
    touched: set = set()  # existing accounts whose team changed: their notes carry the names in the search index
    warnings = list(plan.warnings)
    index_ids: List[int] = []
    imported: List[Dict[str, Any]] = []
    try:
        _write_records(db, plan)
        links_added = _write_links(db, plan, touched)
        if plan.content:
            runs: Dict[str, bundles._Run] = {}
            for item in plan.share.content:
                run = _content_run(db, plan, item, dry=False)
                if run is None:
                    continue
                runs[item.account] = run
                added = _import_linkedin(db, plan, item, run.account, dry=False)
                if any(run.created.values()) or added[0]:
                    run.bundle.exported_at = plan.share.exported_at
                    result, ids = bundles._finish_import(db, run)
                    index_ids += ids
                    imported.append({k: result[k] for k in ("account_id", "account_name", "created", "audit_note_id")} | {"linkedin": added[0]})
            _write_cross_links(db, plan, runs)
        db.commit()
    except Exception:
        db.rollback()
        raise
    queued = bundles._queue_reindex(db, index_ids)
    if touched:
        from app.services.embedding_queue import note_ids_of_account, requeue_notes

        queued += requeue_notes(db, [i for account_id in touched for i in note_ids_of_account(db, account_id) if i not in index_ids])
    return {
        "summary": _summary(plan),
        "records": [{"ref": r.entry.ref, "kind": r.kind, "name": r.target.name, "id": r.target.id, "action": r.action, "filled": r.fills}
                    for r in plan.rows.values() if r.action != "skip"],
        "new_roles": plan.new_roles,
        "links_added": links_added,
        "content": imported if plan.content else None,
        "warnings": warnings,
        "reindex_queued": queued,
    }


def _write_records(db: Session, plan: SharePlan) -> None:
    file_roles = {r.name.casefold(): r for r in plan.share.roles}
    roles = {r.name.casefold(): r for r in db.query(Role)}
    for name in plan.new_roles:
        look = file_roles.get(name.casefold())
        roles[name.casefold()] = role = Role(
            name=name, description=look.description if look else None, color=look.color if look else None, icon_name=look.icon_name if look else None)
        db.add(role)
    db.flush()
    for row in plan.rows.values():
        entry = row.entry
        role = roles.get((getattr(entry, "role", None) or "").strip().casefold())
        if row.action == "use":
            for name in row.fills:
                if name == "role":
                    row.target.role_id, row.target.role_type = role.id, role.name
                else:
                    setattr(row.target, name, getattr(entry, name))
        elif row.action == "create":
            values = {f: getattr(entry, f) for f in _FILL_FIELDS[row.kind]} | {"name": row.name, "archived_at": _dt(entry.archived_at)}
            if plan.share.full and _dt(entry.created_at):
                values["created_at"] = _dt(entry.created_at)
            if row.kind == "people":
                values |= {"role_id": role.id if role else None, "role_type": role.name if role else None,
                           "show_in_main_filter": entry.show_in_main_filter}
            if row.kind == "accounts":
                values["is_personal"] = entry.is_personal
                if plan.share.full:
                    health = entry.health.model_dump() if entry.health else {}
                    values |= {f: _date(v) if f.endswith("_until") else v for f, v in health.items()}
            row.target = _MODEL[row.kind](**values)
            if row.kind == "accounts" and entry.opportunity_links:
                row.target.salesforce_opportunities_links = entry.opportunity_links
            db.add(row.target)
    db.flush()


def _write_links(db: Session, plan: SharePlan, touched: set) -> Dict[str, int]:
    tables = {"accounts": (account_clusters, "account_id", "cluster_id"), "people": (person_accounts, "person_id", "account_id"),
              "customers": (customer_accounts, "customer_id", "account_id")}
    attribute = {"accounts": "clusters", "people": "accounts", "customers": "accounts"}
    added = {kind: 0 for kind in tables}
    for kind, (table, own, other) in tables.items():
        have = {(r[0], r[1]) for r in db.query(table.c[own], table.c[other])}
        for row in plan.of(kind):
            for linked_row, record in row.links:
                record = record if linked_row is None else linked_row.target
                if (row.target.id, record.id) in have:
                    continue
                have.add((row.target.id, record.id))
                getattr(row.target, attribute[kind]).append(record)
                added[kind] += 1
                if kind == "people" and (linked_row is None or linked_row.action == "use"):
                    touched.add(record.id)
    db.flush()
    return added


def _import_linkedin(db: Session, plan: SharePlan, item, account: Optional[Account], dry: bool) -> Tuple[int, int]:
    """LinkedIn contacts (same address or name) and messages (same text and time) of one account. Returns (new, existing)."""
    new = existing = 0
    contacts = db.query(LinkedInContact).filter(LinkedInContact.account_id == account.id).all() if account is not None else []
    by_url = {c.linkedin_url.strip().rstrip("/").casefold(): c for c in contacts if c.linkedin_url}
    by_name = {c.name.strip().casefold(): c for c in contacts}
    refs: Dict[str, LinkedInContact] = {}
    for entry in item.linkedin_contacts:
        url = (entry.linkedin_url or "").strip().rstrip("/").casefold()
        known = by_url.get(url) if url else None
        if known is None:
            same = by_name.get(entry.name.strip().casefold())
            known = same if same is not None and not (url and same.linkedin_url) else None
        if known is not None:
            existing += 1
            refs[entry.ref] = known
            continue
        new += 1
        if dry:
            continue
        customer = plan.rows.get(entry.customer_ref or "")
        row = LinkedInContact(
            account_id=account.id, customer_id=customer.target.id if customer is not None and customer.target is not None else None,
            created_at=_dt(entry.created_at) or datetime.utcnow(), updated_at=_dt(entry.updated_at) or datetime.utcnow(), status_changed_at=_dt(entry.status_changed_at), info_updated_at=_dt(entry.info_updated_at),
            **{f: getattr(entry, f) for f in ("name", "title", "linkedin_url", "status", "notes", "info", "info_tldr")},
        )
        db.add(row)
        db.flush()
        refs[entry.ref] = row
    sent = {(m.message, _ts(m.created_at)) for m in db.query(LinkedInOutreach).filter(LinkedInOutreach.account_id == account.id)} if account is not None else set()
    for entry in item.linkedin_messages:
        if (entry.message, _ts(entry.created_at)) in sent:
            existing += 1
            continue
        new += 1
        if not dry:
            contact = refs.get(entry.contact_ref or "")
            db.add(LinkedInOutreach(
                account_id=account.id, contact_id=contact.id if contact is not None else None,
                created_at=_dt(entry.created_at) or datetime.utcnow(), updated_at=_dt(entry.updated_at) or datetime.utcnow(),
                **{f: getattr(entry, f) for f in ("recipient_name", "message", "prompt_name", "template_names", "product_names", "llm_model_used")},
            ))
    if not dry:
        db.flush()
    return new, existing


def _write_cross_links(db: Session, plan: SharePlan, runs: Dict[str, bundles._Run]) -> None:
    def note(account: str, ref: str) -> Optional[int]:
        slot = runs[account].note_slots.get(ref) if account in runs else None
        return slot.db_id if slot is not None else None

    def item(slots: str):
        def find(account: str, ref: str) -> Optional[int]:
            slot = getattr(runs[account], slots).get(ref) if account in runs else None
            return slot[0].id if slot is not None and slot[0] is not None else None
        return find

    activity, opportunity = item("activity_slots"), item("opportunity_slots")
    joins = {
        "activity_note": (ActionItemNote, "action_item_id", "note_id", activity, note),
        "opportunity_note": (OpportunityNote, "opportunity_id", "note_id", opportunity, note),
        "opportunity_activity": (OpportunityActionItem, "opportunity_id", "action_item_id", opportunity, activity),
    }
    db.flush()
    for link in plan.share.cross_links:
        if link.kind == "parent_note":
            child, parent = note(link.from_account, link.from_ref), note(link.to_account, link.to_ref)
            if child and parent and child != parent:
                db.query(Note).filter(Note.id == child, Note.parent_note_id.is_(None)).update(
                    {"parent_note_id": parent, "updated_at": Note.updated_at}, synchronize_session=False)
            continue
        if link.kind == "note_link":
            kind = link.link_type if link.link_type in {t.value for t in NoteLinkType} else NoteLinkType.RELATED.value
            model, values = NoteLink, {"source_note_id": note(link.from_account, link.from_ref), "target_note_id": note(link.to_account, link.to_ref), "link_type": kind}
        else:
            model, own, other, find_own, find_other = joins[link.kind]
            values = {own: find_own(link.from_account, link.from_ref), other: find_other(link.to_account, link.to_ref)}
        ends = [v for k, v in values.items() if k != "link_type"]
        if None in ends or (link.kind == "note_link" and ends[0] == ends[1]):
            continue
        if db.query(model).filter_by(**values).first() is None:
            db.add(model(**values))
            db.flush()


# --------------------------------------------------------------------------- what callers see


def _summary(plan: SharePlan) -> Dict[str, Dict[str, int]]:
    return {kind: {action: sum(r.action == action for r in plan.of(kind)) for action in ACTIONS} for kind in KINDS}


def _detail(kind: str, record) -> Optional[str]:
    """The line under a name that tells two records apart."""
    if kind == "groups":
        return record.description
    if kind == "accounts":
        parts = [record.location_city, record.regional_zuordnung]
    else:
        role = getattr(record, "role", None)
        parts = [role if isinstance(role, str) else getattr(role, "name", None), record.title, record.email]
    return " · ".join(p for p in parts if p) or None


def plan_to_dict(plan: SharePlan) -> Dict[str, Any]:
    """The preview: every record with its proposal, the records it could be, and its links."""
    share = plan.share
    return {
        "file": {
            "bundle_id": share.bundle_id, "exported_at": share.exported_at, "source": share.source.model_dump(), "full": share.full,
            "contains_sensitive": share.contains_sensitive, "export_warnings": share.export_warnings,
        },
        "records": [{
            "ref": r.entry.ref,
            "kind": r.kind,
            "name": r.entry.name,
            "detail": _detail(r.kind, r.entry),
            "action": r.action,
            "proposed_action": "use" if r.match is not None else "create",
            "target": {"id": r.target.id, "name": r.target.name} if r.target is not None else None,
            "new_name": r.name if r.action == "create" else None,
            "fills": r.fills,
            "candidates": [{"id": c.id, "name": c.name, "detail": _detail(r.kind, c), "reason": reason, "archived": c.archived_at is not None}
                           for c, reason in r.candidates[:MAX_CANDIDATES]],
            "links": [{"ref": linked.entry.ref, "name": linked.target.name if linked.target is not None else linked.name} if linked is not None else {"id": record.id, "name": record.name}
                      for linked, record in r.links],
        } for r in plan.rows.values()],
        "summary": _summary(plan),
        "new_roles": plan.new_roles,
        "content": plan.content_counts,
        "warnings": plan.warnings,
        "blockers": plan.blockers,
    }
