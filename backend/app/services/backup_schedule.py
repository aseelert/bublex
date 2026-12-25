"""When the daily backup runs: at the time saved in Settings, Backup (#192).

The scheduler thread calls ``sync`` every minute and right after a change (``wake``), so a new time, a restored
database or another data folder needs no restart."""
import logging
import threading
from typing import Callable, Optional

import schedule

from app import config

logger = logging.getLogger(__name__)

TAG = "daily-backup"
BUILT_IN_TIME = "02:00"
CHOSEN_BUILT_IN_TIME = "2:00"
wake = threading.Event()
_scheduled: Optional[str] = None


def normalize_time(value: str) -> str:
    """``7:5`` becomes ``07:05``; raises ``ValueError`` for anything that is not a time of the day."""
    hour, minute = (int(part) for part in value.split(":"))
    if not (0 <= hour <= 23 and 0 <= minute <= 59):
        raise ValueError("not a time of the day")
    return f"{hour:02d}:{minute:02d}"


def chosen_time(value: str) -> str:
    """How a time the user chose is saved. The settings are stored with ``02:00`` before anybody chose a time, so a
    chosen 02:00 is written as ``2:00``."""
    at = normalize_time(value)
    return CHOSEN_BUILT_IN_TIME if at == BUILT_IN_TIME else at


def backup_time(saved: Optional[str]) -> str:
    """The time to use for a saved value; ``BACKUP_TIME`` when nothing usable is saved, or only the built-in time
    that nobody chose."""
    for value in (saved, config.BACKUP_TIME):
        try:
            at = normalize_time(value or "")
        except ValueError:
            continue
        if value != BUILT_IN_TIME:
            return at
    return BUILT_IN_TIME


def _saved_time() -> Optional[str]:
    from app.database import SessionLocal
    from app.models.backup_settings import BackupSettings

    with SessionLocal() as db:
        return db.query(BackupSettings.backup_time).filter(BackupSettings.id == 1).scalar()


def sync(job: Callable[[], None]) -> None:
    """Put the daily backup at the saved time. Only the scheduler thread calls this."""
    global _scheduled
    try:
        at = backup_time(_saved_time())
    except Exception:  # noqa: BLE001 - database busy or being replaced: keep the time, the next minute tries again
        logger.debug("Could not read the backup time", exc_info=True)
        at = _scheduled or config.BACKUP_TIME
    if at == _scheduled and schedule.get_jobs(TAG):
        return
    schedule.clear(TAG)
    schedule.every().day.at(at).do(job).tag(TAG)
    _scheduled = at
    logger.info("Daily backups scheduled for %s", at)
