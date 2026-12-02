"""
Clean-up API ("Tidy up")
========================

One list of things in the data that could be tidied: notes nobody is assigned to, contacts without a
title or e-mail, opportunities without a note, and so on. Everything is computed from live data on
every request; nothing is stored (so there is no database change). "Ignore" is a browser setting of
the Clean-up page only.

Endpoints:
    GET /api/cleanup - the groups below with counts and (limited) items

Query parameters:
    - group: only this group id (the other groups are left out; ``totals`` then covers that group only)
    - limit: items per group, 1-200 (default 50). ``count`` is always the full number of findings.
    - include_private: also tidy up personal accounts (left out by default, like archived accounts)

Response: ``groups`` (each: id, label, hint, severity high | medium | low, count, truncated, items) and
``totals`` (count, quick = findings that have a one-click fix, groups = groups that have findings).
Each item: type (note | customer | person | opportunity | activity | file), id, title, account_id,
account_name, detail (short sentence) and ``fix``: {kind, ...} telling a client what can be done.
Fix kinds: assign_people (note: add a colleague or customer), edit_contact (customer: fill the missing
fields), edit_person (person: fill the title), link_note (opportunity: link a note of the account or
archive it), set_stage (Salesforce / opportunity link: pick a pipeline stage), activity (overdue
activity: done, +1 week or open), open_both (possible duplicate customers: ``ids``), open_note (file
that could not be read: open its note). Navigation-only fixes (open_*) are not counted as ``quick``.

Groups (id, severity):
    - overdue_activities (high): open or in-progress activities, not archived, due before today
    - notes_without_people (medium): notes (not archived) without a colleague and without a customer contact
    - contacts_missing_info (medium): customer contacts without a title or without an e-mail address
    - duplicate_contacts (medium): customer contacts with the same e-mail address, or the same name once
      case, accents, titles ("Dr.", "Prof.") and punctuation are ignored; one item per cluster
    - opportunities_without_note (medium): opportunities and links (not archived) that no note refers to
    - links_without_stage (medium): Salesforce / opportunity links (not archived) without a pipeline stage;
      plain Box or Mural links are fine without one
    - unreadable_files (medium): attached files whose text could not be read (extraction error or unsupported)
    - people_without_title (low): colleagues without a job title (they all have a role, so this matters less)

Notes always have an account (the column is required), so "notes without an account" cannot occur.
Sensitive notes: only the title is returned, never content (a file name is shown for unreadable files).

Related Files:
    - app/api/mcp_overview.py: bublex_get_cleanup (compact rows)
    - frontend/src/components/cleanup/, frontend/src/services/api/cleanup.api.ts
"""
import re
import unicodedata
from datetime import date
from typing import Any, Dict, List, Optional

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session

from app.api.opportunities import is_salesforce_link
from app.database import get_db
from app.models.account import Account
from app.models.action_item import ActionItem, ActionItemStatus
from app.models.customer import Customer, customer_accounts, note_customers
from app.models.note import Note, NoteAssignment
from app.models.note_image import NoteImage
from app.models.opportunity import Opportunity, OpportunityNote
from app.models.person import Person
from app.services.archive_filter import exclude_archived_accounts, exclude_personal_accounts

router = APIRouter()

DEFAULT_LIMIT = 50
MAX_LIMIT = 200

GROUP_META: Dict[str, Dict[str, str]] = {
    "overdue_activities": {"label": "Overdue activities", "severity": "high", "hint": "Open and past their due date"},
    "notes_without_people": {"label": "Notes without people", "severity": "medium", "hint": "Nobody is assigned to these notes"},
    "contacts_missing_info": {"label": "Contacts missing details", "severity": "medium", "hint": "Customer contacts without a title or e-mail"},
    "duplicate_contacts": {"label": "Possible duplicate contacts", "severity": "medium", "hint": "Same e-mail or the same name"},
    "opportunities_without_note": {"label": "Opportunities without a note", "severity": "medium", "hint": "No note refers to them"},
    "links_without_stage": {"label": "Salesforce links without a stage", "severity": "medium", "hint": "Pick a pipeline stage"},
    "unreadable_files": {"label": "Files that could not be read", "severity": "medium", "hint": "No text could be taken from them"},
    "people_without_title": {"label": "Colleagues without a job title", "severity": "low", "hint": "They have a role, a title is optional"},
}
GROUP_IDS = list(GROUP_META)


def _blank(value: Optional[str]) -> bool:
    return value is None or not value.strip()


def _date(value: Any) -> str:
    return value.strftime("%d.%m.%Y") if value else ""


def _item(type_: str, id_: Any, title: str, account_id: Optional[int], account_name: Optional[str], detail: str, fix: Dict[str, Any]) -> Dict[str, Any]:
    return {"type": type_, "id": id_, "title": title, "account_id": account_id, "account_name": account_name, "detail": detail, "fix": fix}


def _account_names(db: Session) -> Dict[int, str]:
    return {row.id: row.name for row in db.query(Account.id, Account.name).all()}


# --------------------------------------------------------------------------- name normalisation

_TITLES = {"dr", "prof", "mr", "mrs", "ms", "herr", "frau", "dipl", "ing", "med", "phd", "mba", "msc", "bsc"}


def normalise_name(name: Optional[str]) -> str:
    """Lower case, no accents, no titles ("Dr.", "Prof."), no punctuation; umlauts become ae/oe/ue, so
    "Dr. Anna Müller", "anna mueller" are the same name; "José" = "Jose"."""
    text = (name or "").casefold()
    text = text.replace("ä", "ae").replace("ö", "oe").replace("ü", "ue").replace("ß", "ss")
    text = "".join(ch for ch in unicodedata.normalize("NFKD", text) if not unicodedata.combining(ch))
    words = [w for w in re.split(r"[^a-z0-9]+", text) if w and w not in _TITLES]
    return " ".join(words)


def find_duplicate_clusters(customers: List[Any]) -> List[List[Any]]:
    """Group customers (objects with id, name, email) that share an e-mail or a normalised name."""
    parent: Dict[int, int] = {c.id: c.id for c in customers}

    def find(x: int) -> int:
        while parent[x] != x:
            parent[x] = parent[parent[x]]
            x = parent[x]
        return x

    def union(a: int, b: int) -> None:
        ra, rb = find(a), find(b)
        if ra != rb:
            parent[max(ra, rb)] = min(ra, rb)

    seen: Dict[str, int] = {}
    for c in customers:
        keys = []
        email = (c.email or "").strip().casefold()
        if email:
            keys.append("e:" + email)
        name = normalise_name(c.name)
        if name and len(name.split()) >= 2:  # a single word ("Anna") is too weak to call a duplicate
            keys.append("n:" + name)
        for key in keys:
            if key in seen:
                union(c.id, seen[key])
            else:
                seen[key] = c.id
    clusters: Dict[int, List[Any]] = {}
    for c in customers:
        clusters.setdefault(find(c.id), []).append(c)
    return [sorted(members, key=lambda m: m.id) for members in clusters.values() if len(members) > 1]


# --------------------------------------------------------------------------- groups
# Each builder returns (count, items) with at most ``limit`` items.


def _overdue_activities(db: Session, limit: int, names: Dict[int, str], today: date, include_private: bool = False):
    q = db.query(ActionItem).filter(
        ActionItem.status.in_((ActionItemStatus.OPEN, ActionItemStatus.IN_PROGRESS)),
        ActionItem.is_archived.is_(False),
        ActionItem.due_date.isnot(None),
        ActionItem.due_date < today,
    )
    q = exclude_personal_accounts(exclude_archived_accounts(q, ActionItem.account_id), ActionItem.account_id, include_private)  # archived and personal accounts are not tidied
    count = q.count()
    rows = q.order_by(ActionItem.due_date.asc(), ActionItem.id.asc()).limit(limit).all()
    items = []
    for a in rows:
        days = (today - a.due_date).days
        items.append(_item("activity", a.id, a.title, a.account_id, names.get(a.account_id),
                           f"Due {_date(a.due_date)}, {days} day{'s' if days != 1 else ''} overdue",
                           {"kind": "activity", "activity_id": a.id, "due_date": a.due_date.isoformat(), "quick": True}))
    return count, items


def _notes_without_people(db: Session, limit: int, names: Dict[int, str], today: date, include_private: bool = False):
    has_person = select(NoteAssignment.note_id).where(NoteAssignment.note_id == Note.id).exists()
    has_customer = select(note_customers.c.note_id).where(note_customers.c.note_id == Note.id).exists()
    q = db.query(Note.id, Note.title, Note.account_id, Note.created_at, Note.is_sensitive).filter(
        Note.is_archived.is_(False), ~has_person, ~has_customer
    )
    q = exclude_personal_accounts(exclude_archived_accounts(q, Note.account_id), Note.account_id, include_private)
    count = q.count()
    rows = q.order_by(Note.created_at.desc(), Note.id.desc()).limit(limit).all()
    items = []
    for r in rows:
        items.append(_item("note", r.id, r.title or "(untitled)", r.account_id, names.get(r.account_id),
                           f"Written {_date(r.created_at)}, nobody assigned" if r.created_at else "Nobody assigned",
                           {"kind": "assign_people", "note_id": r.id, "quick": True}))
    return count, items


def _contacts_missing_info(db: Session, limit: int, names: Dict[int, str], today: date, include_private: bool = False):
    missing = or_(Customer.title.is_(None), func.trim(Customer.title) == "", Customer.email.is_(None), func.trim(Customer.email) == "")
    q = db.query(Customer).filter(missing, Customer.archived_at.is_(None))
    count = q.count()
    rows = q.order_by(Customer.name.asc(), Customer.id.asc()).limit(limit).all()
    first_account = _first_accounts(db, [c.id for c in rows])
    items = []
    for c in rows:
        fields = [f for f, v in (("title", c.title), ("email", c.email)) if _blank(v)]
        aid = first_account.get(c.id)
        items.append(_item("customer", c.id, c.name, aid, names.get(aid) if aid else None,
                           "No " + " and no ".join("e-mail" if f == "email" else f for f in fields),
                           {"kind": "edit_contact", "customer_id": c.id, "missing": fields, "quick": True}))
    return count, items


def _first_accounts(db: Session, customer_ids: List[int]) -> Dict[int, int]:
    if not customer_ids:
        return {}
    rows = db.execute(
        select(customer_accounts.c.customer_id, func.min(customer_accounts.c.account_id))
        .where(customer_accounts.c.customer_id.in_(customer_ids))
        .group_by(customer_accounts.c.customer_id)
    ).all()
    return {cid: aid for cid, aid in rows}


def _duplicate_contacts(db: Session, limit: int, names: Dict[int, str], today: date, include_private: bool = False):
    clusters = find_duplicate_clusters(db.query(Customer.id, Customer.name, Customer.email).filter(Customer.archived_at.is_(None)).all())
    clusters.sort(key=lambda members: members[0].id)
    first_account = _first_accounts(db, [m.id for c in clusters[:limit] for m in c])
    items = []
    for members in clusters[:limit]:
        aid = first_account.get(members[0].id)
        same_email = len({(m.email or "").strip().casefold() for m in members} - {""}) == 1 and all((m.email or "").strip() for m in members)
        items.append(_item("customer", members[0].id, " = ".join(m.name for m in members), aid, names.get(aid) if aid else None,
                           "Same e-mail address" if same_email else "Same name",
                           {"kind": "open_both", "ids": [m.id for m in members]}))
    return len(clusters), items


def _opportunities_without_note(db: Session, limit: int, names: Dict[int, str], today: date, include_private: bool = False):
    has_note = select(OpportunityNote.opportunity_id).where(OpportunityNote.opportunity_id == Opportunity.id).exists()
    q = exclude_personal_accounts(exclude_archived_accounts(db.query(Opportunity).filter(Opportunity.archived.is_(False), ~has_note), Opportunity.account_id), Opportunity.account_id, include_private)
    count = q.count()
    rows = q.order_by(Opportunity.id.desc()).limit(limit).all()
    items = [
        _item("opportunity", o.id, o.title, o.account_id, names.get(o.account_id), "No note refers to it",
              {"kind": "link_note", "opportunity_id": o.id, "link": o.link, "quick": True})
        for o in rows
    ]
    return count, items


def _links_without_stage(db: Session, limit: int, names: Dict[int, str], today: date, include_private: bool = False):
    rows = exclude_personal_accounts(exclude_archived_accounts(
        db.query(Opportunity).filter(Opportunity.archived.is_(False), or_(Opportunity.stage.is_(None), func.trim(Opportunity.stage) == "")),
        Opportunity.account_id,
    ), Opportunity.account_id, include_private).order_by(Opportunity.id.desc()).all()
    rows = [o for o in rows if is_salesforce_link(o.link or "")]
    items = [
        _item("opportunity", o.id, o.title, o.account_id, names.get(o.account_id), "No pipeline stage",
              {"kind": "set_stage", "opportunity_id": o.id, "link": o.link, "quick": True})
        for o in rows[:limit]
    ]
    return len(rows), items


def _unreadable_files(db: Session, limit: int, names: Dict[int, str], today: date, include_private: bool = False):
    q = (
        db.query(NoteImage.id, NoteImage.filename, NoteImage.original_filename, NoteImage.extraction_status, NoteImage.note_id, Note.title, Note.account_id)
        .join(Note, Note.id == NoteImage.note_id)
        .filter(NoteImage.kind == "file", NoteImage.extraction_status.in_(("error", "unsupported")), Note.is_archived.is_(False))
    )
    q = exclude_personal_accounts(exclude_archived_accounts(q, Note.account_id), Note.account_id, include_private)
    count = q.count()
    rows = q.order_by(NoteImage.created_at.desc()).limit(limit).all()
    items = []
    for r in rows:
        why = "Unsupported file type" if r.extraction_status == "unsupported" else "Reading the text failed"
        items.append(_item("file", r.id, r.original_filename or r.filename, r.account_id, names.get(r.account_id),
                           f"{why}, in note “{r.title}”", {"kind": "open_note", "note_id": r.note_id}))
    return count, items


def _people_without_title(db: Session, limit: int, names: Dict[int, str], today: date, include_private: bool = False):
    q = db.query(Person).filter(or_(Person.title.is_(None), func.trim(Person.title) == ""), Person.archived_at.is_(None))
    count = q.count()
    rows = q.order_by(Person.name.asc(), Person.id.asc()).limit(limit).all()
    items = [
        _item("person", p.id, p.name, None, None, "No job title", {"kind": "edit_person", "person_id": p.id, "quick": True})
        for p in rows
    ]
    return count, items


_BUILDERS = {
    "overdue_activities": _overdue_activities,
    "notes_without_people": _notes_without_people,
    "contacts_missing_info": _contacts_missing_info,
    "duplicate_contacts": _duplicate_contacts,
    "opportunities_without_note": _opportunities_without_note,
    "links_without_stage": _links_without_stage,
    "unreadable_files": _unreadable_files,
    "people_without_title": _people_without_title,
}


def build_cleanup(db: Session, group: Optional[str] = None, limit: int = DEFAULT_LIMIT, today: Optional[date] = None, include_private: bool = False) -> Dict[str, Any]:
    """All groups (or one) with counts and at most ``limit`` items each."""
    if group is not None and group not in _BUILDERS:
        raise ValueError(f"Unknown group '{group}'. Choose one of: {', '.join(GROUP_IDS)}")
    limit = max(1, min(int(limit or DEFAULT_LIMIT), MAX_LIMIT))
    today = today or date.today()
    names = _account_names(db)
    groups = []
    for gid in ([group] if group else GROUP_IDS):
        count, items = _BUILDERS[gid](db, limit, names, today, include_private=include_private)
        meta = GROUP_META[gid]
        groups.append({"id": gid, "label": meta["label"], "hint": meta["hint"], "severity": meta["severity"],
                       "count": count, "truncated": count > len(items), "items": items})
    total = sum(g["count"] for g in groups)
    # A group's items are limited; `quick` counts findings, using the group's fix kind for the part that is cut off.
    quick = 0
    for g in groups:
        if not g["items"]:
            continue
        if g["items"][0]["fix"].get("quick"):
            quick += g["count"]
    return {
        "groups": [g for g in groups if g["count"] > 0] if not group else groups,
        "totals": {"count": total, "quick": quick, "groups": sum(1 for g in groups if g["count"] > 0)},
    }


@router.get("/cleanup")
def get_cleanup(
    group: Optional[str] = Query(None, description="Only this group id"),
    limit: int = Query(DEFAULT_LIMIT, ge=1, le=MAX_LIMIT, description="Items per group"),
    include_private: bool = Query(False, description="Also tidy up personal accounts (left out by default)"),
    db: Session = Depends(get_db),
):
    try:
        return build_cleanup(db, group=group, limit=limit, include_private=include_private)
    except ValueError as err:
        raise HTTPException(status_code=422, detail=str(err))
