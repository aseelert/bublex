"""
Timeline
========

    GET /api/accounts/{account_id}/timeline
    GET /api/customers/{customer_id}/timeline
    GET /api/persons/{person_id}/timeline
        ?types=note,email,activity,opportunity,file,linkedin &since=ISO &limit=50 &cursor=...

One newest-first list of what happened, built from the existing tables (nothing is stored, no history table):

- ``note``: a note was created (title, note type, date). ``email``: the same for notes of type e-mail.
- ``activity``: an activity was created, is due (``event`` = ``due``) or was completed.
- ``opportunity``: created, changed (``updated_at``; detail = stage and amount) and checked (``last_checked``).
- ``file``: an attachment was added to a note.
- ``linkedin``: a LinkedIn outreach message was logged (account timeline and customer timeline only).

Filters: ``types`` (comma list of the types above), ``since`` (ISO date or timestamp, UTC when it has no offset; only
events at or after it), ``limit`` (default 50, max 200) and ``cursor`` (the ``next_cursor`` of the previous page).
Archived notes, activities and opportunities are left out. Sensitive notes show their title only (no detail, no file
names). The person timeline holds the notes and activities the person is assigned to, the customer timeline those
linked to the customer plus the LinkedIn outreaches to them.

Response: ``{subject: {kind, id}, items: [{key, type, event, ref_id, note_id?, title, date, detail}], total, has_more,
next_cursor}``. ``total`` counts all matching events; ``next_cursor`` is ``null`` on the last page. Keyset pagination:
events are ordered by (date, key) descending and the cursor is the last returned pair, so new events never shift pages.
"""
from __future__ import annotations

from datetime import date, datetime, timezone
from typing import Any, Dict, List, Optional

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy.orm import Session

from app.api.account_changes import _iso, _money, parse_since
from app.database import get_db
from app.models.account import Account as AccountModel
from app.models.action_item import ActionItem as ActionItemModel, ActionItemStatus, ActionItemNote
from app.models.customer import Customer as CustomerModel, note_customers, action_item_customers
from app.models.linkedin import LinkedInContact, LinkedInOutreach
from app.models.note import Note as NoteModel, NoteAssignment
from app.models.note_image import NoteImage
from app.models.action_item import ActionItemPerson
from app.models.opportunity import Opportunity as OpportunityModel
from app.models.person import Person as PersonModel

router = APIRouter()

TYPES = ("note", "email", "activity", "opportunity", "file", "linkedin")
MAX_LIMIT = 200


def parse_types(value: Optional[Any]) -> Optional[set]:
    """'note,email' (or a list) to a set of known types; ValueError on an unknown one."""
    if value is None or value == "" or value == []:
        return None
    parts = value if isinstance(value, (list, tuple)) else str(value).split(",")
    chosen = {str(p).strip().lower() for p in parts if str(p).strip()}
    unknown = chosen - set(TYPES)
    if unknown:
        raise ValueError(f"unknown type {', '.join(sorted(unknown))}; use {', '.join(TYPES)}")
    return chosen or None


def _day(value: date) -> str:
    return datetime.combine(value, datetime.min.time()).replace(tzinfo=timezone.utc).isoformat()


def _sort_key(item: Dict[str, Any]):
    return (item["date"] or "", item["key"])


def _encode(item: Dict[str, Any]) -> str:
    return f"{item['date'] or ''}|{item['key']}"


def _decode(cursor: str):
    if "|" not in cursor:
        raise ValueError("invalid cursor")
    date_part, key = cursor.split("|", 1)
    return date_part, key


def _note_events(db: Session, note_filter, want: Optional[set], since_iso: Optional[str]) -> List[Dict[str, Any]]:
    out: List[Dict[str, Any]] = []
    notes = db.query(NoteModel).filter(NoteModel.is_archived.is_(False), *note_filter).all()
    by_id = {n.id: n for n in notes}
    for n in notes:
        kind = "email" if n.meeting_type == "email" else "note"
        if want is None or kind in want:
            out.append({"key": f"note-{n.id}", "type": kind, "event": "created", "ref_id": n.id, "note_id": n.id,
                        "title": n.title or "(no title)", "date": _iso(n.created_at),
                        "detail": None if n.is_sensitive else n.meeting_type})
    if (want is None or "file" in want) and by_id:
        files = db.query(NoteImage).filter(NoteImage.note_id.in_(list(by_id)), NoteImage.kind == "file").all()
        for f in files:
            n = by_id[f.note_id]
            out.append({"key": f"file-{f.id}", "type": "file", "event": "added", "ref_id": n.id, "note_id": n.id,
                        "title": "(file in a sensitive note)" if n.is_sensitive else (f.original_filename or f.filename),
                        "date": _iso(f.created_at), "detail": None if n.is_sensitive else n.title})
    return out


def _activity_events(acts: List[ActionItemModel], want: Optional[set]) -> List[Dict[str, Any]]:
    if want is not None and "activity" not in want:
        return []
    out: List[Dict[str, Any]] = []
    for a in acts:
        if a.created_at:
            out.append({"key": f"activity-{a.id}-created", "type": "activity", "event": "created", "ref_id": a.id,
                        "title": a.title, "date": _iso(a.created_at),
                        "detail": f"due {a.due_date.strftime('%d.%m.%Y')}" if a.due_date else None})
        if a.due_date:
            out.append({"key": f"activity-{a.id}-due", "type": "activity", "event": "due", "ref_id": a.id,
                        "title": a.title, "date": _day(a.due_date), "detail": a.status.value if a.status else None})
        if a.completed_at and a.status == ActionItemStatus.COMPLETED:
            out.append({"key": f"activity-{a.id}-completed", "type": "activity", "event": "completed", "ref_id": a.id,
                        "title": a.title, "date": _iso(a.completed_at), "detail": None})
    return out


def _opportunity_events(opps: List[OpportunityModel], want: Optional[set]) -> List[Dict[str, Any]]:
    if want is not None and "opportunity" not in want:
        return []
    out: List[Dict[str, Any]] = []
    for o in opps:
        detail = ", ".join(p for p in (o.stage, _money(o.amount, o.currency) if o.amount else None) if p) or None
        out.append({"key": f"opportunity-{o.id}-created", "type": "opportunity", "event": "created", "ref_id": o.id,
                    "title": o.title, "date": _iso(o.created_at), "detail": detail})
        created, updated = _iso(o.created_at), _iso(o.updated_at)
        if updated and created and updated[:19] != created[:19]:
            out.append({"key": f"opportunity-{o.id}-changed", "type": "opportunity", "event": "changed", "ref_id": o.id,
                        "title": o.title, "date": updated, "detail": detail})
        if o.last_checked:
            out.append({"key": f"opportunity-{o.id}-checked", "type": "opportunity", "event": "checked", "ref_id": o.id,
                        "title": o.title, "date": _day(o.last_checked), "detail": None})
    return out


def _linkedin_events(rows: List[LinkedInOutreach], want: Optional[set]) -> List[Dict[str, Any]]:
    if want is not None and "linkedin" not in want:
        return []
    out = []
    for r in rows:
        text = (r.message or "").strip().replace("\n", " ")
        out.append({"key": f"linkedin-{r.id}", "type": "linkedin", "event": "sent", "ref_id": r.id,
                    "title": f"LinkedIn message to {r.recipient_name}" if r.recipient_name else "LinkedIn message",
                    "date": _iso(r.created_at), "detail": text[:120] or None})
    return out


def _collect(db: Session, kind: str, subject_id: int, want: Optional[set]) -> List[Dict[str, Any]]:
    open_acts = ActionItemModel.is_archived.is_(False)
    if kind == "account":
        if not db.query(AccountModel.id).filter(AccountModel.id == subject_id).first():
            raise LookupError("Account not found")
        events = _note_events(db, [NoteModel.account_id == subject_id], want, None)
        acts = db.query(ActionItemModel).filter(ActionItemModel.account_id == subject_id, open_acts).all()
        opps = db.query(OpportunityModel).filter(OpportunityModel.account_id == subject_id,
                                                 OpportunityModel.archived.is_(False)).all()
        outreaches = db.query(LinkedInOutreach).filter(LinkedInOutreach.account_id == subject_id).all()
        return events + _activity_events(acts, want) + _opportunity_events(opps, want) + _linkedin_events(outreaches, want)
    if kind == "customer":
        if not db.query(CustomerModel.id).filter(CustomerModel.id == subject_id).first():
            raise LookupError("Customer not found")
        ids = db.query(note_customers.c.note_id).filter(note_customers.c.customer_id == subject_id)
        events = _note_events(db, [NoteModel.id.in_(ids)], want, None)
        act_ids = db.query(action_item_customers.c.action_item_id).filter(action_item_customers.c.customer_id == subject_id)
        acts = db.query(ActionItemModel).filter(ActionItemModel.id.in_(act_ids), open_acts).all()
        contacts = db.query(LinkedInContact.id).filter(LinkedInContact.customer_id == subject_id)
        outreaches = db.query(LinkedInOutreach).filter(LinkedInOutreach.contact_id.in_(contacts)).all()
        return events + _activity_events(acts, want) + _linkedin_events(outreaches, want)
    if not db.query(PersonModel.id).filter(PersonModel.id == subject_id).first():
        raise LookupError("Person not found")
    ids = db.query(NoteAssignment.note_id).filter(NoteAssignment.person_id == subject_id)
    events = _note_events(db, [NoteModel.id.in_(ids)], want, None)
    act_ids = db.query(ActionItemPerson.action_item_id).filter(ActionItemPerson.person_id == subject_id)
    acts = db.query(ActionItemModel).filter(ActionItemModel.id.in_(act_ids), open_acts).all()
    return events + _activity_events(acts, want)


def build_timeline(db: Session, kind: str, subject_id: int, types: Optional[Any] = None, since: Optional[str] = None,
                   limit: int = 50, cursor: Optional[str] = None) -> Dict[str, Any]:
    """The timeline of an account, customer or person. Raises ValueError (bad filter) or LookupError (unknown subject)."""
    want = parse_types(types)
    since_iso = _iso(parse_since(since)) if since else None
    limit = max(1, min(int(limit or 50), MAX_LIMIT))
    events = _collect(db, kind, subject_id, want)
    events = [e for e in events if e["date"] and (since_iso is None or e["date"] >= since_iso)]
    events.sort(key=_sort_key, reverse=True)
    total = len(events)
    if cursor:
        after = _decode(cursor)
        events = [e for e in events if _sort_key(e) < after]
    page = events[:limit]
    has_more = len(events) > limit
    return {"subject": {"kind": kind, "id": subject_id}, "items": page, "total": total, "has_more": has_more,
            "next_cursor": _encode(page[-1]) if has_more and page else None}


def _respond(db, kind, subject_id, types, since, limit, cursor):
    try:
        return build_timeline(db, kind, subject_id, types, since, limit, cursor)
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc))
    except LookupError as exc:
        raise HTTPException(status_code=404, detail=str(exc))


@router.get("/accounts/{account_id}/timeline")
def get_account_timeline(account_id: int, types: Optional[str] = Query(None), since: Optional[str] = Query(None),
                         limit: int = Query(50, ge=1, le=MAX_LIMIT), cursor: Optional[str] = Query(None),
                         db: Session = Depends(get_db)):
    return _respond(db, "account", account_id, types, since, limit, cursor)


@router.get("/customers/{customer_id}/timeline")
def get_customer_timeline(customer_id: int, types: Optional[str] = Query(None), since: Optional[str] = Query(None),
                          limit: int = Query(50, ge=1, le=MAX_LIMIT), cursor: Optional[str] = Query(None),
                          db: Session = Depends(get_db)):
    return _respond(db, "customer", customer_id, types, since, limit, cursor)


@router.get("/persons/{person_id}/timeline")
def get_person_timeline(person_id: int, types: Optional[str] = Query(None), since: Optional[str] = Query(None),
                        limit: int = Query(50, ge=1, le=MAX_LIMIT), cursor: Optional[str] = Query(None),
                        db: Session = Depends(get_db)):
    return _respond(db, "person", person_id, types, since, limit, cursor)
