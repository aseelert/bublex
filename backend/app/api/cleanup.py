"""
Clean-up API ("Tidy up")
========================

One list of things in the data that could be tidied: notes nobody is assigned to, contacts without a
title or e-mail, opportunities without a note, and so on. Everything is computed from live data on
every request; nothing is stored (so there is no database change). "Ignore" is a browser setting of
the Clean-up page only.

Endpoints:
    GET  /api/cleanup - the groups below with counts and (a page of) items
    POST /api/cleanup - the same, with the parameters in a JSON body plus ``ignored`` (the keys the Clean-up page
                        hides, kept in the browser); read-only like GET. A body is used because hundreds of ignored
                        keys do not fit into a URL.

Parameters (query for GET, JSON body for POST):
    - group: only this group id (the other groups are left out; ``totals`` then covers that group only)
    - limit: items per group, 1-200 (default 50)
    - offset: skip this many matching findings first (paging; default 0)
    - q: only findings whose title, account name or detail contains this text (case ignored)
    - account_id: only findings of this account
    - sort: ``default`` (the group's own order: oldest due date first, newest note first, name A-Z, ...) or
      ``account`` (account name A-Z, findings without an account last, then the group's own order)
    - include_private: also tidy up personal accounts (left out by default, like archived accounts)
    - ignored (POST only): finding keys ``<group>:<type>:<id>`` to leave out of items and counts (max 5000)
    - ignored_only (POST only): list only the ignored findings instead (for "Show ignored")

Response: ``groups`` (each: id, label, hint, severity high | medium | low, ``total`` = all findings of the group
that are not ignored, ``count`` = findings that match q / account_id (what is paged), ``ignored`` = ignored findings
that still exist, ``offset``, ``truncated`` = more matching findings after this page, ``items``, and for a single
``group`` also ``accounts`` = [{id, name, count}] of the findings matching q, most first) and ``totals`` (count = sum
of ``total``, quick = findings that have a one-click fix, groups = groups that have findings, ignored).
Groups without findings are left out unless ``group`` is given (a group whose findings are all ignored stays, so
they can be shown again).
Each item: type (note | customer | person | opportunity | activity | file), id, title, account_id,
account_name, detail (short sentence), ``key`` (``<group>:<type>:<id>``, what ``ignored`` takes) and ``fix``:
{kind, ...} telling a client what can be done.
Fix kinds: assign_people (note: add a colleague or customer), edit_contact (customer: fill the missing
fields), edit_person (person: fill the title), link_note (opportunity: link a note of the account or
archive it), set_stage (Salesforce / opportunity link: pick a pipeline stage), activity (overdue
activity: done, +1 week or open; carries ``status`` and ``due_date`` so a client can undo), open_both
(possible duplicate customers: ``ids``), open_note (file that could not be read: open its note).
Navigation-only fixes (open_*) are not counted as ``quick``. Bulk fixes use the normal bulk endpoints
(``POST /api/action-items/bulk``, ``POST /api/notes/bulk``).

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
from pydantic import BaseModel, Field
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
MAX_IGNORED = 5000
SORTS = ("default", "account")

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
# Each builder returns every finding of its group, in the group's own order (paging happens in build_cleanup).


def _overdue_activities(db: Session, names: Dict[int, str], today: date, include_private: bool = False):
    q = db.query(ActionItem).filter(
        ActionItem.status.in_((ActionItemStatus.OPEN, ActionItemStatus.IN_PROGRESS)),
        ActionItem.is_archived.is_(False),
        ActionItem.due_date.isnot(None),
        ActionItem.due_date < today,
    )
    q = exclude_personal_accounts(exclude_archived_accounts(q, ActionItem.account_id), ActionItem.account_id, include_private)  # archived and personal accounts are not tidied
    rows = q.order_by(ActionItem.due_date.asc(), ActionItem.id.asc()).all()
    items = []
    for a in rows:
        days = (today - a.due_date).days
        items.append(_item("activity", a.id, a.title, a.account_id, names.get(a.account_id),
                           f"Due {_date(a.due_date)}, {days} day{'s' if days != 1 else ''} overdue",
                           {"kind": "activity", "activity_id": a.id, "due_date": a.due_date.isoformat(), "status": a.status.value if hasattr(a.status, "value") else str(a.status), "quick": True}))
    return items


def _notes_without_people(db: Session, names: Dict[int, str], today: date, include_private: bool = False):
    has_person = select(NoteAssignment.note_id).where(NoteAssignment.note_id == Note.id).exists()
    has_customer = select(note_customers.c.note_id).where(note_customers.c.note_id == Note.id).exists()
    q = db.query(Note.id, Note.title, Note.account_id, Note.created_at, Note.is_sensitive).filter(
        Note.is_archived.is_(False), ~has_person, ~has_customer
    )
    q = exclude_personal_accounts(exclude_archived_accounts(q, Note.account_id), Note.account_id, include_private)
    rows = q.order_by(Note.created_at.desc(), Note.id.desc()).all()
    items = []
    for r in rows:
        items.append(_item("note", r.id, r.title or "(untitled)", r.account_id, names.get(r.account_id),
                           f"Written {_date(r.created_at)}, nobody assigned" if r.created_at else "Nobody assigned",
                           {"kind": "assign_people", "note_id": r.id, "quick": True}))
    return items


def _contacts_missing_info(db: Session, names: Dict[int, str], today: date, include_private: bool = False):
    missing = or_(Customer.title.is_(None), func.trim(Customer.title) == "", Customer.email.is_(None), func.trim(Customer.email) == "")
    q = db.query(Customer).filter(missing, Customer.archived_at.is_(None))
    rows = q.order_by(Customer.name.asc(), Customer.id.asc()).all()
    first_account = _first_accounts(db, [c.id for c in rows])
    items = []
    for c in rows:
        fields = [f for f, v in (("title", c.title), ("email", c.email)) if _blank(v)]
        aid = first_account.get(c.id)
        items.append(_item("customer", c.id, c.name, aid, names.get(aid) if aid else None,
                           "No " + " and no ".join("e-mail" if f == "email" else f for f in fields),
                           {"kind": "edit_contact", "customer_id": c.id, "missing": fields, "quick": True}))
    return items


def _first_accounts(db: Session, customer_ids: List[int]) -> Dict[int, int]:
    if not customer_ids:
        return {}
    rows = db.execute(
        select(customer_accounts.c.customer_id, func.min(customer_accounts.c.account_id))
        .where(customer_accounts.c.customer_id.in_(customer_ids))
        .group_by(customer_accounts.c.customer_id)
    ).all()
    return {cid: aid for cid, aid in rows}


def _duplicate_contacts(db: Session, names: Dict[int, str], today: date, include_private: bool = False):
    clusters = find_duplicate_clusters(db.query(Customer.id, Customer.name, Customer.email).filter(Customer.archived_at.is_(None)).all())
    clusters.sort(key=lambda members: members[0].id)
    first_account = _first_accounts(db, [m.id for c in clusters for m in c])
    items = []
    for members in clusters:
        aid = first_account.get(members[0].id)
        same_email = len({(m.email or "").strip().casefold() for m in members} - {""}) == 1 and all((m.email or "").strip() for m in members)
        items.append(_item("customer", members[0].id, " = ".join(m.name for m in members), aid, names.get(aid) if aid else None,
                           "Same e-mail address" if same_email else "Same name",
                           {"kind": "open_both", "ids": [m.id for m in members]}))
    return items


def _opportunities_without_note(db: Session, names: Dict[int, str], today: date, include_private: bool = False):
    has_note = select(OpportunityNote.opportunity_id).where(OpportunityNote.opportunity_id == Opportunity.id).exists()
    q = exclude_personal_accounts(exclude_archived_accounts(db.query(Opportunity).filter(Opportunity.archived.is_(False), ~has_note), Opportunity.account_id), Opportunity.account_id, include_private)
    rows = q.order_by(Opportunity.id.desc()).all()
    return [
        _item("opportunity", o.id, o.title, o.account_id, names.get(o.account_id), "No note refers to it",
              {"kind": "link_note", "opportunity_id": o.id, "link": o.link, "quick": True})
        for o in rows
    ]


def _links_without_stage(db: Session, names: Dict[int, str], today: date, include_private: bool = False):
    rows = exclude_personal_accounts(exclude_archived_accounts(
        db.query(Opportunity).filter(Opportunity.archived.is_(False), or_(Opportunity.stage.is_(None), func.trim(Opportunity.stage) == "")),
        Opportunity.account_id,
    ), Opportunity.account_id, include_private).order_by(Opportunity.id.desc()).all()
    rows = [o for o in rows if is_salesforce_link(o.link or "")]
    items = [
        _item("opportunity", o.id, o.title, o.account_id, names.get(o.account_id), "No pipeline stage",
              {"kind": "set_stage", "opportunity_id": o.id, "link": o.link, "quick": True})
        for o in rows
    ]
    return items


def _unreadable_files(db: Session, names: Dict[int, str], today: date, include_private: bool = False):
    q = (
        db.query(NoteImage.id, NoteImage.filename, NoteImage.original_filename, NoteImage.extraction_status, NoteImage.note_id, Note.title, Note.account_id)
        .join(Note, Note.id == NoteImage.note_id)
        .filter(NoteImage.kind == "file", NoteImage.extraction_status.in_(("error", "unsupported")), Note.is_archived.is_(False))
    )
    q = exclude_personal_accounts(exclude_archived_accounts(q, Note.account_id), Note.account_id, include_private)
    rows = q.order_by(NoteImage.created_at.desc()).all()
    items = []
    for r in rows:
        why = "Unsupported file type" if r.extraction_status == "unsupported" else "Reading the text failed"
        items.append(_item("file", r.id, r.original_filename or r.filename, r.account_id, names.get(r.account_id),
                           f"{why}, in note “{r.title}”", {"kind": "open_note", "note_id": r.note_id}))
    return items


def _people_without_title(db: Session, names: Dict[int, str], today: date, include_private: bool = False):
    q = db.query(Person).filter(or_(Person.title.is_(None), func.trim(Person.title) == ""), Person.archived_at.is_(None))
    rows = q.order_by(Person.name.asc(), Person.id.asc()).all()
    return [
        _item("person", p.id, p.name, None, None, "No job title", {"kind": "edit_person", "person_id": p.id, "quick": True})
        for p in rows
    ]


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


def item_key(group_id: str, item: Dict[str, Any]) -> str:
    """Stable key of one finding (``<group>:<type>:<id>``), the same the Clean-up page keeps for "Ignore"."""
    return f"{group_id}:{item['type']}:{item['id']}"


def _matches(item: Dict[str, Any], needle: str) -> bool:
    return any(needle in (item.get(field) or "").casefold() for field in ("title", "account_name", "detail"))


def _account_facets(items: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    counts: Dict[Optional[int], Dict[str, Any]] = {}
    for item in items:
        entry = counts.setdefault(item["account_id"], {"id": item["account_id"], "name": item["account_name"], "count": 0})
        entry["count"] += 1
    return sorted(counts.values(), key=lambda e: (-e["count"], (e["name"] or "~").casefold()))


def build_cleanup(
    db: Session,
    group: Optional[str] = None,
    limit: int = DEFAULT_LIMIT,
    today: Optional[date] = None,
    include_private: bool = False,
    offset: int = 0,
    q: Optional[str] = None,
    account_id: Optional[int] = None,
    sort: str = "default",
    ignored: Optional[Any] = None,
    ignored_only: bool = False,
) -> Dict[str, Any]:
    """All groups (or one) with counts and one page (``offset``, ``limit``) of the matching findings each.

    Findings are computed in full for every group, then the ignored keys are taken out, then ``q`` /
    ``account_id`` filter, ``sort`` orders and ``offset`` / ``limit`` cut the page. Counts are therefore exact.
    """
    if group is not None and group not in _BUILDERS:
        raise ValueError(f"Unknown group '{group}'. Choose one of: {', '.join(GROUP_IDS)}")
    if sort not in SORTS:
        raise ValueError(f"Unknown sort '{sort}'. Choose one of: {', '.join(SORTS)}")
    limit = max(1, min(int(limit or DEFAULT_LIMIT), MAX_LIMIT))
    offset = max(0, int(offset or 0))
    today = today or date.today()
    ignored_keys = set(ignored or ())
    needle = (q or "").strip().casefold()
    names = _account_names(db)
    groups = []
    quick = 0
    for gid in ([group] if group else GROUP_IDS):
        found = _BUILDERS[gid](db, names, today, include_private=include_private)
        waiting = [i for i in found if item_key(gid, i) not in ignored_keys]
        hidden = [i for i in found if item_key(gid, i) in ignored_keys]
        quick += sum(1 for i in waiting if i["fix"].get("quick"))
        pool = hidden if ignored_only else waiting
        if needle:
            pool = [i for i in pool if _matches(i, needle)]
        facets = _account_facets(pool) if group else None
        if account_id is not None:
            pool = [i for i in pool if i["account_id"] == account_id]
        if sort == "account":
            # stable sort: inside one account the group's own order stays
            pool = sorted(pool, key=lambda i: (i["account_name"] is None, (i["account_name"] or "").casefold(), i["account_id"] or 0))
        page = pool[offset:offset + limit]
        for i in page:
            i["key"] = item_key(gid, i)
        meta = GROUP_META[gid]
        entry = {"id": gid, "label": meta["label"], "hint": meta["hint"], "severity": meta["severity"],
                 "total": len(waiting), "count": len(pool), "ignored": len(hidden), "offset": offset,
                 "truncated": len(pool) > offset + len(page), "items": page}
        if facets is not None:
            entry["accounts"] = facets
        groups.append(entry)
    return {
        "groups": groups if group else [g for g in groups if g["total"] > 0 or g["ignored"] > 0],
        "totals": {"count": sum(g["total"] for g in groups), "quick": quick,
                   "groups": sum(1 for g in groups if g["total"] > 0), "ignored": sum(g["ignored"] for g in groups)},
    }


class CleanupQuery(BaseModel):
    """Body of ``POST /api/cleanup``: the GET parameters plus the ignored keys."""

    group: Optional[str] = None
    limit: int = Field(DEFAULT_LIMIT, ge=1, le=MAX_LIMIT)
    offset: int = Field(0, ge=0)
    q: Optional[str] = Field(None, max_length=200)
    account_id: Optional[int] = None
    sort: str = "default"
    include_private: bool = False
    ignored: List[str] = Field(default_factory=list, max_length=MAX_IGNORED)
    ignored_only: bool = False


@router.get("/cleanup")
def get_cleanup(
    group: Optional[str] = Query(None, description="Only this group id"),
    limit: int = Query(DEFAULT_LIMIT, ge=1, le=MAX_LIMIT, description="Items per group"),
    offset: int = Query(0, ge=0, description="Skip this many matching findings (paging)"),
    q: Optional[str] = Query(None, max_length=200, description="Only findings whose title, account or detail contains this"),
    account_id: Optional[int] = Query(None, description="Only findings of this account"),
    sort: str = Query("default", description="default | account"),
    include_private: bool = Query(False, description="Also tidy up personal accounts (left out by default)"),
    db: Session = Depends(get_db),
):
    try:
        return build_cleanup(db, group=group, limit=limit, offset=offset, q=q, account_id=account_id, sort=sort, include_private=include_private)
    except ValueError as err:
        raise HTTPException(status_code=422, detail=str(err))


@router.post("/cleanup")
def query_cleanup(body: CleanupQuery, db: Session = Depends(get_db)):
    """Read-only, like GET; POST only because the ignored keys can be many."""
    try:
        return build_cleanup(db, group=body.group, limit=body.limit, offset=body.offset, q=body.q, account_id=body.account_id,
                             sort=body.sort, include_private=body.include_private, ignored=body.ignored, ignored_only=body.ignored_only)
    except ValueError as err:
        raise HTTPException(status_code=422, detail=str(err))
