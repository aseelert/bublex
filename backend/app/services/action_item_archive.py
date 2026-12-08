"""Archive flag for activities (action items), shared by the REST API, the MCP tools and the auto-archive job."""
from datetime import datetime
from typing import Optional

from sqlalchemy import text
from sqlalchemy.orm import Session

from app.services.action_item_status import utcnow

ARCHIVED_BY_USER = "user"
ARCHIVED_BY_AUTO = "auto"


def set_archived(
    db: Session,
    action_item_id: int,
    archived: bool,
    archived_by: str = ARCHIVED_BY_USER,
    now: Optional[datetime] = None,
) -> None:
    """Set is_archived/archived_at/archived_by with raw SQL so updated_at does not move.

    updated_at drives "completed in period" in the manager report; archiving a finished
    activity must not make it look as if it was just completed (notes archive the same way).
    ``now`` (naive UTC) overrides the archive time, for the auto-archive job and its tests.
    Unarchiving an auto-archived activity also marks it ``auto_archive_exempt`` so the job
    does not archive it again. The caller commits.
    """
    row = db.execute(text("SELECT account_id, title FROM action_items WHERE id = :id"), {"id": action_item_id}).first()
    if row is not None:  # raw SQL below bypasses the ORM hook, so the change history is written by hand
        from app.services import entity_history
        entity_history.record(db, "activity", action_item_id, "archive" if archived else "restore", label=row[1], account_id=row[0])
    if archived:
        db.execute(
            text("UPDATE action_items SET is_archived = 1, archived_at = :at, archived_by = :by WHERE id = :id"),
            {"id": action_item_id, "by": archived_by, "at": (now or utcnow()).strftime("%Y-%m-%d %H:%M:%S")},
        )
    else:
        db.execute(
            text(
                "UPDATE action_items SET is_archived = 0, archived_at = NULL, archived_by = NULL,"
                " auto_archive_exempt = CASE WHEN archived_by = 'auto' THEN 1 ELSE auto_archive_exempt END"
                " WHERE id = :id"
            ),
            {"id": action_item_id},
        )
