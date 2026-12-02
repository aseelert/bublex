"""
Activity Settings Model
=======================

Singleton settings row (id=1, like BackupSettings) for the activities feature. Currently
holds the auto-archive rules and the summary of the last auto-archive run.

Fields:
    - auto_archive_enabled: Archive old completed activities automatically (default on)
    - auto_archive_days: Archive when completed more than this many days ago (default 90, min 7)
    - auto_archive_include_cancelled: Also archive cancelled activities (default off); their
      clock is updated_at because cancelling does not record a date
    - last_auto_archive_at, last_auto_archive_count: When the job last ran and how many
      activities it archived (UTC)
    - stale_account_days: An account is "stale" in Today / notifications when its newest note is
      older than this (default 30)
    - stale_opportunity_days: An open opportunity is "stale" when it was not checked for more than
      this many days (default 14, the same rule as the pipeline summary)
    - due_soon_days: Activities due within this many days are listed as "due soon" (default 7)

Related Files:
    - app/services/auto_archive.py: The job, dry-run preview and restore
    - app/api/activity_settings.py: GET/PUT/run/restore endpoints
    - app/migrations/scripts/m0010_auto_archive_activities.py: Creates the table on upgraded databases
    - app/migrations/scripts/m0022_notification_state.py: Adds the three notification thresholds
    - app/services/notifications.py: Reads the thresholds
"""
from sqlalchemy import Column, Integer, Boolean, DateTime, func

from app.database import Base

AUTO_ARCHIVE_DEFAULT_DAYS = 90
AUTO_ARCHIVE_MIN_DAYS = 7
STALE_ACCOUNT_DEFAULT_DAYS = 30
STALE_OPPORTUNITY_DEFAULT_DAYS = 14
DUE_SOON_DEFAULT_DAYS = 7


class ActivitySettings(Base):
    """Activity settings (singleton, id=1)."""

    __tablename__ = "activity_settings"

    id = Column(Integer, primary_key=True, index=True)
    auto_archive_enabled = Column(Boolean, default=True, nullable=False)
    auto_archive_days = Column(Integer, default=AUTO_ARCHIVE_DEFAULT_DAYS, nullable=False)
    auto_archive_include_cancelled = Column(Boolean, default=False, nullable=False)
    last_auto_archive_at = Column(DateTime(timezone=True), nullable=True)
    last_auto_archive_count = Column(Integer, nullable=True)
    stale_account_days = Column(Integer, default=STALE_ACCOUNT_DEFAULT_DAYS, server_default=str(STALE_ACCOUNT_DEFAULT_DAYS), nullable=False)
    stale_opportunity_days = Column(Integer, default=STALE_OPPORTUNITY_DEFAULT_DAYS, server_default=str(STALE_OPPORTUNITY_DEFAULT_DAYS), nullable=False)
    due_soon_days = Column(Integer, default=DUE_SOON_DEFAULT_DAYS, server_default=str(DUE_SOON_DEFAULT_DAYS), nullable=False)
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    updated_at = Column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())

    def __repr__(self):
        return f"<ActivitySettings(id={self.id}, auto_archive_enabled={self.auto_archive_enabled}, days={self.auto_archive_days})>"
