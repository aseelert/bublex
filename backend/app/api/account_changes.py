"""
Since your last visit
=====================

    GET /api/accounts/{account_id}/changes?since=ISO[&limit=20]

What changed on one account after ``since`` (an ISO timestamp, UTC when it has no offset): new notes, updated notes
(created earlier), activities created / completed / now overdue (open, due date reached after ``since``), opportunities
that are new or were changed (``updated_at``; the detail names stage and amount), and new attached files. Archived notes,
activities and opportunities are left out.

Response: ``{account_id, since, counts: {notes_new, notes_updated, activities_created, activities_completed,
activities_overdue, opportunities_new, opportunities_changed, files_new}, items: [{type, id, title, date, detail,
note_id?}], total}``. ``items`` is sorted newest first and cut at ``limit`` (default 20, max 100); ``counts`` always cover
everything. Sensitive notes return their title only (no detail, no file names). Nothing is stored; the "last visit" is kept
in the browser.
"""
from __future__ import annotations

from datetime import date, datetime, timedelta, timezone
from typing import Any, Dict, List, Optional

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy.orm import Session

from app.database import get_db
from app.models.account import Account as AccountModel
from app.models.action_item import ActionItem as ActionItemModel, ActionItemStatus
from app.models.note import Note as NoteModel
from app.models.note_image import NoteImage
from app.models.opportunity import Opportunity as OpportunityModel

router = APIRouter()

COUNT_KEYS = ("notes_new", "notes_updated", "activities_created", "activities_completed", "activities_overdue",
              "opportunities_new", "opportunities_changed", "files_new")
ACTIVE = (ActionItemStatus.OPEN, ActionItemStatus.IN_PROGRESS)


def parse_since(value: str) -> datetime:
    """ISO text to naive UTC (how SQLite hands timestamps back)."""
    try:
        parsed = datetime.fromisoformat(value.strip().replace("Z", "+00:00"))
    except ValueError:
        raise ValueError("since must be an ISO date or timestamp")
    if parsed.tzinfo is not None:
        parsed = parsed.astimezone(timezone.utc).replace(tzinfo=None)
    return parsed


def _iso(value: Optional[datetime]) -> Optional[str]:
    if value is None:
        return None
    return (value.replace(tzinfo=timezone.utc) if value.tzinfo is None else value).isoformat()


def _money(amount: Optional[float], currency: Optional[str]) -> str:
    return f"{amount:,.0f} {currency or ''}".replace(",", ".").strip()


def build_changes(db: Session, account_id: int, since: datetime, limit: int = 20) -> Dict[str, Any]:
    account = db.query(AccountModel).filter(AccountModel.id == account_id).first()
    if not account:
        raise LookupError("Account not found")
    counts = {k: 0 for k in COUNT_KEYS}
    items: List[Dict[str, Any]] = []

    notes = db.query(NoteModel).filter(NoteModel.account_id == account_id, NoteModel.is_archived.is_(False),
                                       NoteModel.updated_at > since).all()
    for n in notes:
        is_new = bool(n.created_at and n.created_at > since)
        counts["notes_new" if is_new else "notes_updated"] += 1
        items.append({"type": "note_new" if is_new else "note_updated", "id": n.id, "title": n.title or "(no title)",
                      "date": _iso(n.created_at if is_new else n.updated_at), "detail": None, "note_id": n.id})
    # a note created after `since` always has updated_at > since; the query above covers both

    acts = db.query(ActionItemModel).filter(ActionItemModel.account_id == account_id, ActionItemModel.is_archived.is_(False)).all()
    today = date.today()
    for a in acts:
        status = a.status
        if a.created_at and a.created_at > since:
            counts["activities_created"] += 1
            items.append({"type": "activity_created", "id": a.id, "title": a.title, "date": _iso(a.created_at),
                          "detail": a.due_date.strftime("%d.%m.%Y") if a.due_date else None})
        if a.completed_at and a.completed_at > since and status == ActionItemStatus.COMPLETED:
            counts["activities_completed"] += 1
            items.append({"type": "activity_completed", "id": a.id, "title": a.title, "date": _iso(a.completed_at), "detail": None})
        if status in ACTIVE and a.due_date and a.due_date < today and a.due_date >= since.date():
            counts["activities_overdue"] += 1
            items.append({"type": "activity_overdue", "id": a.id, "title": a.title,
                          "date": datetime.combine(a.due_date, datetime.min.time()).replace(tzinfo=timezone.utc).isoformat(),
                          "detail": f"due {a.due_date.strftime('%d.%m.%Y')}"})

    opps = db.query(OpportunityModel).filter(OpportunityModel.account_id == account_id, OpportunityModel.archived.is_(False),
                                             OpportunityModel.updated_at > since).all()
    for o in opps:
        is_new = bool(o.created_at and o.created_at > since)
        counts["opportunities_new" if is_new else "opportunities_changed"] += 1
        detail = ", ".join(p for p in (o.stage, _money(o.amount, o.currency) if o.amount else None) if p) or None
        items.append({"type": "opportunity_new" if is_new else "opportunity_changed", "id": o.id, "title": o.title,
                      "date": _iso(o.created_at if is_new else o.updated_at), "detail": detail})

    files = (db.query(NoteImage, NoteModel).join(NoteModel, NoteModel.id == NoteImage.note_id)
             .filter(NoteModel.account_id == account_id, NoteModel.is_archived.is_(False), NoteImage.kind == "file",
                     NoteImage.created_at > since).all())
    for f, n in files:
        counts["files_new"] += 1
        items.append({"type": "file_new", "id": n.id, "title": "(file in a sensitive note)" if n.is_sensitive
                      else (f.original_filename or f.filename), "date": _iso(f.created_at),
                      "detail": None if n.is_sensitive else n.title, "note_id": n.id})

    items.sort(key=lambda i: i["date"] or "", reverse=True)
    return {"account_id": account_id, "since": _iso(since), "counts": counts, "items": items[:limit], "total": len(items)}


@router.get("/accounts/{account_id}/changes")
def get_account_changes(account_id: int, since: str = Query(..., description="ISO timestamp"),
                        limit: int = Query(20, ge=1, le=100), db: Session = Depends(get_db)):
    try:
        return build_changes(db, account_id, parse_since(since), limit)
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc))
    except LookupError as exc:
        raise HTTPException(status_code=404, detail=str(exc))
