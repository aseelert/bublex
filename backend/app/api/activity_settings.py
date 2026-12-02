"""
Activity Settings API Endpoints
===============================

Settings for the activities feature: automatic archiving of old completed activities, and the
thresholds behind the Today page / notification bell (BL-009, BL-033):

    stale_account_days      (7-730, default 30)  account with no note newer than this is "stale"
    stale_opportunity_days  (1-365, default 14)  open opportunity not checked for longer is "stale"
    due_soon_days           (1-30, default 7)    open activities due within this many days are "due soon"

Endpoints:
    GET  /api/activity-settings                     - Settings, live "eligible now" count, last run
    PUT  /api/activity-settings                     - Update the auto-archive rules and the Today thresholds
    POST /api/activity-settings/auto-archive/run    - Run the auto-archive job now
    POST /api/activity-settings/auto-archive/restore - Unarchive every auto-archived activity

Related Files:
    - app/services/auto_archive.py: The job, dry-run preview and restore
    - app/models/activity_settings.py: Singleton settings row
    - frontend/src/components/settings/sections/ActivitiesSection.tsx: Settings UI
"""
from typing import Optional

from fastapi import APIRouter, Depends
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from app.database import get_db
from app.models.activity_settings import AUTO_ARCHIVE_MIN_DAYS
from app.services import auto_archive

router = APIRouter()

MAX_AUTO_ARCHIVE_DAYS = 3650
MIN_STALE_ACCOUNT_DAYS, MAX_STALE_ACCOUNT_DAYS = 7, 730
MIN_STALE_OPPORTUNITY_DAYS, MAX_STALE_OPPORTUNITY_DAYS = 1, 365
MIN_DUE_SOON_DAYS, MAX_DUE_SOON_DAYS = 1, 30


class ActivitySettingsResponse(BaseModel):
    """Auto-archive settings plus the live preview and the last run."""
    auto_archive_enabled: bool
    auto_archive_days: int
    auto_archive_include_cancelled: bool
    eligible_count: int
    auto_archived_count: int
    last_auto_archive_at: Optional[str] = None
    last_auto_archive_count: Optional[int] = None
    stale_account_days: int
    stale_opportunity_days: int
    due_soon_days: int


class ActivitySettingsUpdate(BaseModel):
    """Auto-archive settings update schema."""
    auto_archive_enabled: Optional[bool] = None
    auto_archive_days: Optional[int] = Field(default=None, ge=AUTO_ARCHIVE_MIN_DAYS, le=MAX_AUTO_ARCHIVE_DAYS)
    auto_archive_include_cancelled: Optional[bool] = None
    stale_account_days: Optional[int] = Field(default=None, ge=MIN_STALE_ACCOUNT_DAYS, le=MAX_STALE_ACCOUNT_DAYS)
    stale_opportunity_days: Optional[int] = Field(default=None, ge=MIN_STALE_OPPORTUNITY_DAYS, le=MAX_STALE_OPPORTUNITY_DAYS)
    due_soon_days: Optional[int] = Field(default=None, ge=MIN_DUE_SOON_DAYS, le=MAX_DUE_SOON_DAYS)


class AutoArchiveRunResponse(BaseModel):
    """Result of a manual auto-archive run."""
    archived: int


class AutoArchiveRestoreResponse(BaseModel):
    """Result of "Restore all auto-archived"."""
    restored: int


@router.get("/activity-settings", response_model=ActivitySettingsResponse)
def get_activity_settings(db: Session = Depends(get_db)):
    """Get the auto-archive settings and notification thresholds. Creates the defaults (on, 90 days) if not exists."""
    return auto_archive.get_status(db)


@router.put("/activity-settings", response_model=ActivitySettingsResponse)
def update_activity_settings(update: ActivitySettingsUpdate, db: Session = Depends(get_db)):
    """Update the auto-archive rules and the stale/due-soon thresholds."""
    settings = auto_archive.get_settings(db)
    for field, value in update.model_dump(exclude_none=True).items():
        setattr(settings, field, value)
    db.commit()
    return auto_archive.get_status(db)


@router.post("/activity-settings/auto-archive/run", response_model=AutoArchiveRunResponse)
def run_auto_archive_now(db: Session = Depends(get_db)):
    """Run the job now with the current rules (also when the automatic daily run is switched off)."""
    result = auto_archive.auto_archive_completed(db, respect_enabled=False)
    return AutoArchiveRunResponse(archived=result["archived"])


@router.post("/activity-settings/auto-archive/restore", response_model=AutoArchiveRestoreResponse)
def restore_auto_archived(db: Session = Depends(get_db)):
    """Unarchive every auto-archived activity and exempt them from future auto-archiving."""
    return AutoArchiveRestoreResponse(restored=auto_archive.restore_auto_archived(db))
