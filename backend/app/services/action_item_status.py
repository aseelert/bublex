"""Status changes for activities (action items), shared by the REST API and the MCP tools.

Every code path that assigns an activity's status goes through ``set_status`` so that
``completed_at`` (the clock for auto-archiving, see auto_archive.py) is maintained in one place.
"""
from datetime import datetime, timezone
from typing import Optional, Set

from sqlalchemy.orm import Session

from app.models.action_item import ActionItem, ActionItemNote, ActionItemStatus


def utcnow() -> datetime:
    """Naive UTC, the same convention as the database's CURRENT_TIMESTAMP columns."""
    return datetime.now(timezone.utc).replace(tzinfo=None)


def set_status(item: ActionItem, status: ActionItemStatus, now: Optional[datetime] = None) -> None:
    """Assign ``status`` and keep ``completed_at`` in step.

    * becoming completed stamps ``completed_at`` and clears ``auto_archive_exempt`` (a fresh
      completion starts a new auto-archive clock, even if an earlier one was restored by hand)
    * leaving completed clears ``completed_at``
    * re-assigning the same status changes nothing, so an edit of a finished activity never
      moves its completion date
    """
    status = ActionItemStatus(status)
    was_completed = item.status == ActionItemStatus.COMPLETED
    item.status = status
    if status == ActionItemStatus.COMPLETED:
        if not was_completed:
            item.completed_at = now or utcnow()
            item.auto_archive_exempt = False
    else:
        item.completed_at = None


def linked_note_ids(db: Session, action_item_id: int) -> Set[int]:
    """Notes an activity is linked to now. They may stay linked when a note was moved to another account."""
    return {row.note_id for row in db.query(ActionItemNote.note_id).filter(ActionItemNote.action_item_id == action_item_id)}
