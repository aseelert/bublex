"""
Notifications API Endpoints
===========================

The feed behind the Today page and the notification bell (BL-009, BL-033). Notifications are
computed from live data on every request; only dismissals and snoozes are stored
(table ``notification_states``). Guarded by the ``today_digest`` feature flag (403 when off).

Endpoints:
    GET  /api/notifications           - The feed (see filters below)
    POST /api/notifications/dismiss   - Dismiss keys, or ``{"all": true}`` for every active notification
    POST /api/notifications/snooze    - Hide keys for ``days`` days (1-3650; the UI offers 1 day, 1 week,
                                        1 month, a custom number of days and "until I undo" = 3650)
    POST /api/notifications/restore   - Undo dismiss / snooze for keys

Query parameters (GET):
    - status: active (default) | snoozed | dismissed | all
    - kind: comma separated kinds: activity_overdue, activity_due_today, activity_due_soon,
      account_stale, opportunity_stale, index_failed, index_pending, backup_stale, update_available, auto_archived, new_notes
    - severity: error | warning | info
    - account_id: only notifications of this account
    - include_new_notes: also add "N new notes in the last 24 hours" (default false)
    - limit: 1-1000 (default 500); ``truncated`` tells when rows were cut

Response: ``thresholds`` (stale_account_days, stale_opportunity_days, due_soon_days from
Settings → Activities), ``counts`` over everything that is true now (active, attention = active
errors and warnings, snoozed, dismissed, by_kind of the active ones), ``total`` after filters and
``notifications``. Each row: key (stable), kind, severity, title, subtitle, entity_type
(activity | account | opportunity | note | index | activities | notes), entity_id, account_id,
account_name, timestamp, date, days (activities: days until due, negative = overdue; stale rows:
days since the last note / check, null = never checked; index_pending / new_notes / auto_archived:
the count), can_complete, state (active | snoozed | dismissed), snoozed_until, dismissed_at.

A key carries the state that produced it (for example the due date), so a dismissed notification
only returns when the data genuinely changes. Dismissals older than 90 days are pruned.
Sensitive notes appear with their title only.

Related Files:
    - app/services/notifications.py: the rules, keys, thresholds and storage
    - app/models/notification_state.py: dismissed / snoozed keys
    - app/api/mcp_overview.py: bublex_get_notifications and friends
    - frontend/src/services/api/notifications.api.ts, components/today/, components/common/NotificationCenter.tsx
"""
from typing import List, Optional

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from app.database import get_db
from app.features import is_enabled
from app.services import notifications as svc

router = APIRouter()


class KeysBody(BaseModel):
    keys: List[str] = Field(..., min_length=1, max_length=svc.MAX_KEYS)


class DismissBody(BaseModel):
    keys: Optional[List[str]] = Field(default=None, max_length=svc.MAX_KEYS)
    all: bool = False
    kinds: Optional[List[str]] = None
    account_id: Optional[int] = None


class SnoozeBody(KeysBody):
    days: int = Field(default=1, ge=1, le=svc.MAX_SNOOZE_DAYS)


def _require_enabled(db: Session) -> None:
    if not is_enabled(db, "today_digest"):
        raise HTTPException(status_code=403, detail="The Today digest is switched off (Settings → Admin → Features).")


def _bad_request(exc: ValueError) -> HTTPException:
    return HTTPException(status_code=422, detail=str(exc))


@router.get("/notifications")
def get_notifications(
    status: str = Query(default="active", description="active | snoozed | dismissed | all"),
    kind: Optional[str] = Query(default=None, description="Comma separated kinds"),
    severity: Optional[str] = Query(default=None, description="error | warning | info"),
    account_id: Optional[int] = Query(default=None, ge=1),
    include_new_notes: bool = Query(default=False),
    limit: int = Query(default=svc.DEFAULT_LIMIT, ge=1, le=svc.MAX_LIMIT),
    db: Session = Depends(get_db),
):
    """The notification feed (computed now) with the stored dismiss / snooze state applied."""
    _require_enabled(db)
    try:
        kinds = svc.clean_list(kind, svc.KINDS, "kind")
        return svc.build_feed(
            db, status=status, kinds=kinds, severity=severity, account_id=account_id,
            limit=limit, include_new_notes=include_new_notes,
        )
    except ValueError as exc:
        raise _bad_request(exc)


@router.post("/notifications/dismiss")
def dismiss_notifications(body: DismissBody, db: Session = Depends(get_db)):
    """Dismiss ``keys``, or every active notification with ``all: true`` (optionally limited by ``kinds`` / ``account_id``). Returns the keys so the caller can offer Undo."""
    _require_enabled(db)
    try:
        if body.all:
            return svc.dismiss_all(db, kinds=svc.clean_list(body.kinds, svc.KINDS, "kinds"), account_id=body.account_id)
        return svc.dismiss(db, body.keys or [])
    except ValueError as exc:
        raise _bad_request(exc)


@router.post("/notifications/snooze")
def snooze_notifications(body: SnoozeBody, db: Session = Depends(get_db)):
    """Hide ``keys`` for ``days`` days; they return afterwards if still true."""
    _require_enabled(db)
    try:
        return svc.snooze(db, body.keys, body.days)
    except ValueError as exc:
        raise _bad_request(exc)


@router.post("/notifications/restore")
def restore_notifications(body: KeysBody, db: Session = Depends(get_db)):
    """Undo a dismiss or snooze."""
    _require_enabled(db)
    try:
        return svc.restore(db, body.keys)
    except ValueError as exc:
        raise _bad_request(exc)
