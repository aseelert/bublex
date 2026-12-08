"""One definition of the activity and note numbers every screen shows.

Badges, page headers, statistics, the Today digest and the MCP tools all count with these rules, so the
same word means the same number everywhere:

    open        status ``open`` or ``in_progress`` and not archived  (``OPEN_STATUSES``)
    completed   status ``completed`` and not archived
    cancelled   status ``cancelled`` and not archived
    active      open + completed + cancelled (everything not archived)
    archived    ``is_archived`` is true (any status)
    total       active + archived
    overdue     open and due before today
    due_today   open and due today
    due_soon    open and due after today, within ``due_soon_days`` (Settings, Activities; default 7)

Scope (the same for every number): activities of archived accounts are never counted; activities of
personal accounts only with ``include_private``; an explicit ``account_id`` always works (the account may
be personal).
"""
from datetime import date, datetime, timedelta
from typing import Any, Dict, List, Optional

from sqlalchemy import func
from sqlalchemy.orm import Session

from app.models.action_item import ActionItem, ActionItemStatus
from app.models.note import Note
from app.services.archive_filter import exclude_archived_accounts, exclude_personal_accounts

OPEN_STATUSES = (ActionItemStatus.OPEN, ActionItemStatus.IN_PROGRESS)
DEFAULT_DUE_SOON_DAYS = 7


def activity_counts(
    db: Session,
    *,
    account_id: Optional[int] = None,
    account_ids: Optional[List[int]] = None,
    include_private: bool = False,
    include_archived_accounts: bool = False,
    today: Optional[date] = None,
    due_soon_days: int = DEFAULT_DUE_SOON_DAYS,
    created_from: Optional[datetime] = None,
    created_to: Optional[datetime] = None,
) -> Dict[str, Any]:
    """Every activity number in one dict: open, in_progress (part of open), completed, cancelled, active,
    archived, total, overdue, due_soon, open_accounts (accounts that have open work).

    ``account_ids`` is an already scoped list (statistics); ``created_from`` / ``created_to`` narrow by creation date."""
    today = today or date.today()
    query = db.query(ActionItem.status, ActionItem.is_archived, ActionItem.due_date, ActionItem.account_id)
    if account_id:
        query = query.filter(ActionItem.account_id == account_id)
    elif account_ids:
        query = query.filter(ActionItem.account_id.in_(account_ids))
    else:
        query = exclude_archived_accounts(query, ActionItem.account_id, include_archived_accounts)
        query = exclude_personal_accounts(query, ActionItem.account_id, include_private)
    if created_from is not None:
        query = query.filter(ActionItem.created_at >= created_from)
    if created_to is not None:
        query = query.filter(ActionItem.created_at < created_to)
    counts: Dict[str, Any] = {
        "open": 0, "in_progress": 0, "completed": 0, "cancelled": 0, "active": 0, "archived": 0, "total": 0,
        "overdue": 0, "due_today": 0, "due_soon": 0, "open_accounts": 0,
    }
    open_accounts = set()
    soon = today + timedelta(days=max(due_soon_days, 0))
    for status, archived, due, acct in query.all():
        counts["total"] += 1
        if archived:
            counts["archived"] += 1
            continue
        counts["active"] += 1
        value = status.value if isinstance(status, ActionItemStatus) else str(status)
        if value in ("open", "in_progress"):
            counts["open"] += 1  # "open" = open + in progress
            if value == "in_progress":
                counts["in_progress"] += 1
            open_accounts.add(acct)
            if due is not None:
                if due < today:
                    counts["overdue"] += 1
                elif due == today:
                    counts["due_today"] += 1
                elif due <= soon:
                    counts["due_soon"] += 1
        else:
            counts[value] += 1
    counts["open_accounts"] = len(open_accounts)
    return counts


def note_counts(db: Session, *, account_id: Optional[int] = None, include_private: bool = False) -> Dict[str, int]:
    """Notes: ``active`` (not archived), ``archived``, ``total``; same account scope as the activities."""
    query = db.query(Note.is_archived, func.count(Note.id))
    if account_id:
        query = query.filter(Note.account_id == account_id)
    else:
        query = exclude_personal_accounts(exclude_archived_accounts(query, Note.account_id), Note.account_id, include_private)
    active = archived = 0
    for is_archived, count in query.group_by(Note.is_archived).all():
        if is_archived:
            archived += count
        else:
            active += count
    return {"active": active, "archived": archived, "total": active + archived}


def open_per_account(db: Session, account_ids: List[int]) -> Dict[int, int]:
    """Open (open + in progress, not archived) activities per account."""
    if not account_ids:
        return {}
    rows = (
        db.query(ActionItem.account_id, func.count(ActionItem.id))
        .filter(ActionItem.account_id.in_(account_ids), ActionItem.is_archived.is_(False), ActionItem.status.in_(OPEN_STATUSES))
        .group_by(ActionItem.account_id)
        .all()
    )
    return {account_id: total for account_id, total in rows}
