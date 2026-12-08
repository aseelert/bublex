"""Is the user's data safe? Backup health (Today digest ``backup_stale`` and the doctor).

Two questions, both answered from files and settings only (no network, no note content):

- **Is the newest backup older than ``STALE_AFTER_DAYS`` days?** The newest of the settings' ``last_backup_at`` and the
  newest ``notes_YYYY-MM-DD`` file in the backup folder counts. Never backed up counts as stale once there are notes.
- **Is the backup folder on the same disk as the database?** Then one disk failure loses both ("system disk only").

``problems`` is the list the Today digest turns into ``backup_stale`` rows. The backup taken before a migration
(``app.migrations.runner.last_backup_state``) is reported here too when it failed.
"""
import os
import re
from datetime import datetime, timedelta
from typing import Any, Dict, List, Optional

from sqlalchemy import text
from sqlalchemy.orm import Session

STALE_AFTER_DAYS = 2
PRE_MIGRATION_SHOW_DAYS = 14
_NOTES_BACKUP = re.compile(r"^notes_(\d{4}-\d{2}-\d{2})\.db(\.enc)?$")


def _newest_backup_file(directory: str) -> Optional[datetime]:
    newest: Optional[datetime] = None
    try:
        names = os.listdir(directory)
    except OSError:
        return None
    for name in names:
        match = _NOTES_BACKUP.match(name)
        if not match:
            continue
        try:
            when = datetime.strptime(match.group(1), "%Y-%m-%d")
        except ValueError:
            continue
        newest = when if newest is None or when > newest else newest
    return newest


def _same_disk(path_a: str, path_b: str) -> Optional[bool]:
    """True when both paths are on one volume (the nearest existing folder is used for a missing path)."""
    try:
        probe = path_b
        while probe and not os.path.exists(probe) and probe != os.path.dirname(probe):
            probe = os.path.dirname(probe)
        return os.stat(path_a).st_dev == os.stat(probe).st_dev
    except OSError:
        return None


def _note_count(db: Session) -> int:
    try:
        return int(db.execute(text("SELECT count(*) FROM notes")).scalar() or 0)
    except Exception:  # noqa: BLE001
        return 0


def backup_health(db: Session, now: Optional[datetime] = None) -> Dict[str, Any]:
    """``{enabled, directory, last_backup_at, age_days, stale, same_disk, notes, pre_migration_backup, problems}``."""
    from app import config
    from app.db_backup import resolve_sqlite_path
    from app.models.backup_settings import BackupSettings
    from app.services.backup_service import resolve_backup_dir

    now = now or datetime.now()
    row = db.query(BackupSettings).filter(BackupSettings.id == 1).first()
    directory = resolve_backup_dir(row.backup_directory if row and row.backup_directory else config.BACKUP_DIR)
    live = resolve_sqlite_path()
    candidates = [d for d in (getattr(row, "last_backup_at", None) if row else None, _newest_backup_file(directory)) if d]
    candidates = [c.replace(tzinfo=None) if getattr(c, "tzinfo", None) else c for c in candidates]
    last = max(candidates) if candidates else None
    notes = _note_count(db)
    age_days = (now - last).days if last else None
    stale = (last is None and notes > 0) or (last is not None and now - last > timedelta(days=STALE_AFTER_DAYS))
    same = _same_disk(live, directory)

    problems: List[Dict[str, str]] = []
    if stale:
        if last is None:
            title, sub = "No backup has been made yet", "Run a backup in Settings, Backup & Scheduler."
        else:
            title = f"The last backup is {age_days} days old"
            sub = f"Newest backup: {last.strftime('%d.%m.%Y')}. Check that Bublex runs at the backup time, or run a backup now."
        problems.append({"id": "stale", "key": f"backup:stale:{last.strftime('%Y-%m-%d') if last else 'never'}", "title": title, "subtitle": sub})
    if same is True and notes > 0:
        problems.append({
            "id": "same_disk", "key": "backup:same_disk:v1",
            "title": "Backups are on the same disk as the database",
            "subtitle": "A disk failure would lose both. Choose a folder on another disk or a cloud-synced folder in Settings, Backup & Scheduler.",
        })
    try:
        from app.database import engine
        from app.migrations.runner import last_backup_state

        pre = last_backup_state(engine)
    except Exception:  # noqa: BLE001
        pre = {}
    if pre.get("status") in ("failed", "unverified") and pre.get("at"):
        try:
            recent = now - datetime.strptime(pre["at"], "%Y-%m-%dT%H:%M:%S") < timedelta(days=PRE_MIGRATION_SHOW_DAYS)
        except ValueError:
            recent = True
        if recent:
            problems.append({
                "id": "pre_migration", "key": "backup:premigration:" + re.sub(r"[^0-9T]", "", pre["at"]),
                "title": "The backup before the last database update failed" if pre["status"] == "failed" else "The backup before the last database update could not be verified",
                "subtitle": "Take a backup now in Settings, Backup & Scheduler. See Settings, Admin, Database migrations.",
            })
    return {
        "enabled": bool(row.backup_enabled) if row else True,
        "directory": directory,
        "last_backup_at": last.strftime("%Y-%m-%dT%H:%M:%S") if last else None,
        "age_days": age_days,
        "stale": bool(stale),
        "same_disk": same,
        "notes": notes,
        "pre_migration_backup": pre,
        "problems": problems,
    }
