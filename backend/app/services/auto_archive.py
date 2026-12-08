"""Automatic archiving of old completed activities.

Rules (Settings → Activities, table ``activity_settings``):

* a completed activity is archived once it was completed more than ``auto_archive_days`` days ago
  (``completed_at``, falling back to ``updated_at`` for a row that somehow has no completion date)
* optionally cancelled activities too; cancelling records no date, so their clock is ``updated_at``
* never touches open / in-progress activities, already archived ones, ones marked
  ``auto_archive_exempt`` (restored by hand), or recurring templates (a different table)
* archiving goes through ``set_archived``: ``updated_at`` does not move and ``archived_by`` is 'auto'

Everything takes ``now`` (naive UTC) so tests can use a fake clock. The job runs daily from the
scheduler in app/main.py after the nightly backup, and once at startup as a catch-up.
"""
from app.services.entity_history import as_source
import logging
from datetime import datetime, timedelta
from typing import Any, Callable, Dict, List, Optional

from sqlalchemy import String, and_, func, or_, type_coerce
from sqlalchemy.orm import Session

from app.models.action_item import ActionItem, ActionItemStatus
from app.models.activity_settings import (
    AUTO_ARCHIVE_DEFAULT_DAYS,
    DUE_SOON_DEFAULT_DAYS,
    STALE_ACCOUNT_DEFAULT_DAYS,
    STALE_OPPORTUNITY_DEFAULT_DAYS,
    ActivitySettings,
)
from app.services.action_item_archive import ARCHIVED_BY_AUTO, set_archived
from app.services.action_item_status import utcnow

logger = logging.getLogger(__name__)


def get_settings(db: Session, create: bool = True) -> ActivitySettings:
    """The singleton settings row, created with the defaults (on, 90 days) on first access.

    With ``create=False`` (read-only callers) a missing row is returned as an unsaved object
    carrying the same defaults.
    """
    settings = db.query(ActivitySettings).filter(ActivitySettings.id == 1).first()
    if not settings:
        defaults = dict(
            id=1,
            auto_archive_enabled=True,
            auto_archive_days=AUTO_ARCHIVE_DEFAULT_DAYS,
            auto_archive_include_cancelled=False,
            stale_account_days=STALE_ACCOUNT_DEFAULT_DAYS,
            stale_opportunity_days=STALE_OPPORTUNITY_DEFAULT_DAYS,
            due_soon_days=DUE_SOON_DEFAULT_DAYS,
        )
        settings = ActivitySettings(**defaults)
        if not create:
            return settings
        db.add(settings)
        db.commit()
        db.refresh(settings)
    return settings


def _eligible_ids(db: Session, settings: ActivitySettings, now: datetime) -> List[int]:
    # Strictly older than N days: an activity completed exactly N days ago waits one more day.
    # Compared as text without microseconds: SQLAlchemy stores datetimes with them but CURRENT_TIMESTAMP
    # columns (updated_at) have none, and '...:00' sorts before '...:00.000000'.
    cutoff = type_coerce((now - timedelta(days=settings.auto_archive_days)).strftime("%Y-%m-%d %H:%M:%S"), String)
    clock_rules = [
        and_(ActionItem.status == ActionItemStatus.COMPLETED, func.coalesce(ActionItem.completed_at, ActionItem.updated_at) < cutoff)
    ]
    if settings.auto_archive_include_cancelled:
        clock_rules.append(and_(ActionItem.status == ActionItemStatus.CANCELLED, ActionItem.updated_at < cutoff))
    rows = (
        db.query(ActionItem.id)
        .filter(
            ActionItem.is_archived.is_(False),
            ActionItem.auto_archive_exempt.is_(False),
            or_(*clock_rules),
        )
        .order_by(ActionItem.id)
        .all()
    )
    return [row[0] for row in rows]


def count_eligible(db: Session, now: Optional[datetime] = None) -> int:
    """Dry run: how many activities the job would archive right now. Changes nothing."""
    return len(_eligible_ids(db, get_settings(db, create=False), now or utcnow()))


@as_source("system")
def auto_archive_completed(db: Session, now: Optional[datetime] = None, respect_enabled: bool = True) -> Dict[str, Any]:
    """Archive every eligible activity and record the run. Idempotent: a second run finds nothing.

    The scheduled job respects ``auto_archive_enabled``; the manual "Run now" passes
    ``respect_enabled=False`` because the user asked for it explicitly.
    """
    now = now or utcnow()
    settings = get_settings(db)
    if respect_enabled and not settings.auto_archive_enabled:
        return {"ran": False, "archived": 0, "ids": []}
    ids = _eligible_ids(db, settings, now)
    for action_item_id in ids:
        set_archived(db, action_item_id, True, archived_by=ARCHIVED_BY_AUTO, now=now)
    settings.last_auto_archive_at = now
    settings.last_auto_archive_count = len(ids)
    db.commit()
    logger.info(f"Auto-archive: archived {len(ids)} completed activities (older than {settings.auto_archive_days} days)")
    return {"ran": True, "archived": len(ids), "ids": ids}


def restore_auto_archived(db: Session) -> int:
    """Unarchive every auto-archived activity and exempt it from the job. Manually archived ones stay archived."""
    ids = [row[0] for row in db.query(ActionItem.id).filter(ActionItem.is_archived.is_(True), ActionItem.archived_by == ARCHIVED_BY_AUTO)]
    for action_item_id in ids:
        set_archived(db, action_item_id, False)
    db.commit()
    logger.info(f"Auto-archive: restored {len(ids)} auto-archived activities")
    return len(ids)


def get_status(db: Session, now: Optional[datetime] = None) -> Dict[str, Any]:
    """Settings, the dry-run count and the last run, for the Settings page and the MCP status tool."""
    settings = get_settings(db, create=False)
    auto_archived_now = db.query(func.count(ActionItem.id)).filter(ActionItem.is_archived.is_(True), ActionItem.archived_by == ARCHIVED_BY_AUTO).scalar()
    return {
        "auto_archive_enabled": bool(settings.auto_archive_enabled),
        "auto_archive_days": settings.auto_archive_days,
        "auto_archive_include_cancelled": bool(settings.auto_archive_include_cancelled),
        "eligible_count": len(_eligible_ids(db, settings, now or utcnow())),
        "auto_archived_count": auto_archived_now or 0,
        "last_auto_archive_at": settings.last_auto_archive_at.isoformat() if settings.last_auto_archive_at else None,
        "last_auto_archive_count": settings.last_auto_archive_count,
        "stale_account_days": settings.stale_account_days or STALE_ACCOUNT_DEFAULT_DAYS,
        "stale_opportunity_days": settings.stale_opportunity_days or STALE_OPPORTUNITY_DEFAULT_DAYS,
        "due_soon_days": settings.due_soon_days or DUE_SOON_DEFAULT_DAYS,
    }


def run_scheduled(session_factory: Optional[Callable[[], Session]] = None, now: Optional[datetime] = None) -> Optional[Dict[str, Any]]:
    """Entry point for the daily job and the startup catch-up: never raises (a failure is logged)."""
    try:
        if session_factory is None:
            from app.database import SessionLocal
            session_factory = SessionLocal
        db = session_factory()
        try:
            return auto_archive_completed(db, now)
        finally:
            db.close()
    except Exception as e:
        logger.error(f"Auto-archive failed: {e}", exc_info=True)
        return None
