"""
Shortcuts API (#277)
====================

Small endpoints for Apple Shortcuts and Siri: the actions of the Bublex Mac app, and *Get Contents of URL* on an iPhone
(with a script token). Behind the feature flag ``shortcuts`` (default off, 403 while off). Everything stays between the
device and your own Bublex. No database change.

    GET  /api/shortcuts/accounts?q=   active accounts, the best matches of a spoken name first
    POST /api/shortcuts/note          {"text", "title"?, "account"? | "account_id"?}
    POST /api/shortcuts/activity      {"title", "due_date"?, "account"? | "account_id"?}
    GET  /api/shortcuts/today         open activities due today and overdue ones, plus ``spoken``, a sentence to read out

A spoken name that fits several accounts, or none, creates nothing: 409 with ``candidates`` or 404. Without an account the
entry goes on the default account. Personal accounts are left out of ``today``, because it is read aloud.
"""
from datetime import date
from typing import Any, Dict, List, Optional

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from app.api.mcp_overview import best_matches
from app.database import get_db
from app.features import is_enabled
from app.models.account import Account
from app.models.action_item import ActionItem, ActionItemStatus
from app.schemas.action_item import ActionItemCreate
from app.schemas.note import NoteCreate
from app.services.archive_filter import exclude_archived_accounts, exclude_personal_accounts
from app.services.default_account import get_or_create_default_account
from app.services.email_capture import escape_body

router = APIRouter(prefix="/shortcuts")
FLAG = "shortcuts"
SPOKEN = 5


def require(db: Session) -> None:
    if not is_enabled(db, FLAG):
        raise HTTPException(status_code=403, detail="Shortcuts and Siri are switched off in Bublex (Settings → Connected tools).")


class _Target(BaseModel):
    account: Optional[str] = Field(None, max_length=200, description="Spoken or typed account name")
    account_id: Optional[int] = None


class NoteIn(_Target):
    text: str = Field(min_length=1, max_length=100_000)
    title: Optional[str] = Field(None, max_length=500)


class ActivityIn(_Target):
    title: str = Field(min_length=1, max_length=500)
    due_date: Optional[date] = None


def _active(db: Session) -> List[Account]:
    return db.query(Account).filter(Account.archived_at.is_(None)).order_by(Account.name).all()


def _account(db: Session, target: _Target) -> Optional[Account]:
    if target.account_id is not None:
        account = db.get(Account, target.account_id)
        if account is None or account.archived_at is not None:
            raise HTTPException(status_code=404, detail="This account no longer exists or is archived.")
        return account
    name = (target.account or "").strip()
    if not name:
        return None
    top, _ = best_matches(name, _active(db), limit=6)
    if len(top) == 1:
        return top[0]
    if not top:
        raise HTTPException(status_code=404, detail=f"No account is called {name}. Nothing was created.")
    names = [a.name for a in top]
    raise HTTPException(status_code=409, detail={"message": f"{name} fits {len(names)} accounts: {', '.join(names)}. Nothing was created.", "candidates": [{"id": a.id, "name": a.name} for a in top]})


def _plain(value: str) -> str:
    return " ".join(value.split())


@router.get("/accounts")
def shortcut_accounts(q: str = Query("", max_length=200), db: Session = Depends(get_db)) -> List[Dict[str, Any]]:
    """Accounts to choose from; with ``q`` the ones that fit the name."""
    require(db)
    rows = _active(db)
    if q.strip():
        top, more = best_matches(q, rows, limit=20)
        rows = top or list(more or [])
    return [{"id": a.id, "name": a.name} for a in rows]


@router.post("/note", status_code=201)
def shortcut_note(body: NoteIn, db: Session = Depends(get_db)):
    """A new internal note. Without a title the first words of the text become the title."""
    from app.api.notes import create_note

    require(db)
    text = body.text.strip()
    if not text:
        raise HTTPException(status_code=422, detail="The note is empty.")
    account = _account(db, body) or get_or_create_default_account(db)
    first = _plain(text.split("\n", 1)[0])
    title = _plain(body.title or "") or (first if len(first) <= 80 else first[:80].rsplit(" ", 1)[0] + "…")
    note = create_note(account.id, NoteCreate(title=title, content=escape_body(text), due_date=date.today()), db)
    return {"id": note["id"], "title": title, "account": account.name, "route": f"/notes/{note['id']}", "spoken": f"Note saved for {account.name}."}


@router.post("/activity", status_code=201)
def shortcut_activity(body: ActivityIn, db: Session = Depends(get_db)):
    """A new open activity."""
    from app.api.action_items import create_action_item

    require(db)
    title = _plain(body.title)
    if not title:
        raise HTTPException(status_code=422, detail="The activity has no title.")
    account = _account(db, body)
    item = create_action_item(ActionItemCreate(title=title, due_date=body.due_date, account_id=account.id if account else None), db)
    where = f" for {account.name}" if account else ""
    due = f", due {body.due_date.strftime('%d.%m.%Y')}" if body.due_date else ""
    return {"id": item["id"], "title": title, "account": account.name if account else None, "route": f"/activity?activity={item['id']}", "spoken": f"Activity saved{where}{due}."}


@router.get("/today")
def shortcut_today(db: Session = Depends(get_db)):
    """What is due today and what is overdue."""
    require(db)
    today = date.today()
    query = db.query(ActionItem, Account.name).join(Account, Account.id == ActionItem.account_id).filter(
        ActionItem.status.in_([ActionItemStatus.OPEN, ActionItemStatus.IN_PROGRESS]), ActionItem.is_archived.is_(False), ActionItem.due_date <= today)
    query = exclude_personal_accounts(exclude_archived_accounts(query, ActionItem.account_id), ActionItem.account_id)
    items = [{"id": a.id, "title": a.title, "account": name, "due_date": a.due_date, "overdue": a.due_date < today}
             for a, name in query.order_by(ActionItem.due_date.desc(), ActionItem.id).all()]
    return {"date": today, "items": items, "spoken": _spoken(items)}


def _spoken(items: List[Dict[str, Any]]) -> str:
    due = [i for i in items if not i["overdue"]]
    late = len(items) - len(due)
    if not items:
        return "Nothing is due today."
    parts = []
    if due:
        names = ", ".join(f"{i['title']} for {i['account']}" for i in due[:SPOKEN])
        more = f", and {len(due) - SPOKEN} more" if len(due) > SPOKEN else ""
        parts.append(f"{len(due)} due today: {names}{more}.")
    else:
        parts.append("Nothing is due today.")
    if late:
        parts.append(f"{late} {'is' if late == 1 else 'are'} overdue.")
    return " ".join(parts)
