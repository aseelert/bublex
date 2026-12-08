"""
Storage maintenance: compact the database, clean up migration copies
====================================================================

* ``compact_database``: takes a verified backup (``<db dir>/pre-compact-backups``), runs ``VACUUM`` and
  checkpoints the WAL, and reports the size before and after (main file + ``-wal`` + ``-shm``).
  Only the two newest pre-compact backups are kept.
* ``plan_migration_backup_cleanup`` / ``cleanup_migration_backups``: the folder
  ``<db dir>/migration-backups`` holds the copy the migration runner takes before an upgrade. Rule
  (``KEEP_NEWEST`` / ``KEEP_DAYS``): keep the newest 3 copies and every copy younger than 14 days, delete
  the rest, and never delete the newest copy. ``database.init_db`` applies it after a successful startup
  migration; Settings, Databases shows the rule, the list of what would be removed and a "Clean up now" button.

Related Files: app/api/database.py (endpoints), app/migrations/runner.py (creates the copies),
app/db_backup.py (backup_sqlite, WAL safe).
"""
import logging
import os
import re
import shutil
import time
from datetime import datetime, timedelta
from pathlib import Path
from typing import Any, Dict, List, Optional

from sqlalchemy import text
from sqlalchemy.engine import Engine

from app.db_backup import BackupError, backup_sqlite

logger = logging.getLogger(__name__)

KEEP_NEWEST = 3
KEEP_DAYS = 14
KEEP_PRE_COMPACT = 2

_MIGRATION_COPY = re.compile(r"^(?P<stem>.+)\.pre-migration-(?:[A-Za-z0-9_]+-)?(?P<stamp>\d{8}-\d{6})(?P<ext>\.[A-Za-z0-9]+)$")
_COMPACT_COPY = re.compile(r"^.+\.pre-compact-\d{8}-\d{6}\.[A-Za-z0-9]+$")


def sqlite_file(engine: Engine) -> Optional[Path]:
    url = engine.url
    if url.get_backend_name() != "sqlite" or not url.database or url.database == ":memory:":
        return None
    return Path(url.database)


def file_sizes(db_file: Path) -> Dict[str, int]:
    sizes = {"db": 0, "wal": 0, "shm": 0}
    for suffix, key in (("", "db"), ("-wal", "wal"), ("-shm", "shm")):
        try:
            sizes[key] = os.stat(f"{db_file}{suffix}").st_size
        except OSError:
            pass
    sizes["total"] = sizes["db"] + sizes["wal"] + sizes["shm"]
    return sizes


# ------------------------------------------------------------------ compact

def compact_database(engine: Engine) -> Dict[str, Any]:
    """Backup, ``VACUUM``, checkpoint. Raises ``BackupError`` (nothing changed) when the backup or the free space is missing."""
    db_file = sqlite_file(engine)
    if db_file is None or not db_file.exists():
        raise BackupError("compacting needs a file-based SQLite database")
    before = file_sizes(db_file)
    free = shutil.disk_usage(db_file.parent).free
    needed = before["db"] * 2 + 64 * 1024 * 1024  # backup copy + VACUUM temporary copy + headroom
    if free < needed:
        raise BackupError(f"not enough free disk space: about {needed // (1024 * 1024)} MB needed, {free // (1024 * 1024)} MB free")

    target_dir = db_file.parent / "pre-compact-backups"
    stamp = datetime.now().strftime("%Y%m%d-%H%M%S")
    backup_path = target_dir / f"{db_file.stem}.pre-compact-{stamp}{db_file.suffix}"
    backup_sqlite(str(db_file), str(backup_path))  # verified, WAL safe

    started = time.monotonic()
    with engine.connect().execution_options(isolation_level="AUTOCOMMIT") as conn:
        conn.execute(text("VACUUM"))
        try:
            conn.execute(text("PRAGMA wal_checkpoint(TRUNCATE)")).fetchall()
        except Exception as exc:  # noqa: BLE001 - not in WAL mode
            logger.info("wal_checkpoint skipped: %s", exc)
    after = file_sizes(db_file)
    _prune_pre_compact(target_dir)
    logger.info("Compacted %s: %d -> %d bytes (backup %s)", db_file.name, before["total"], after["total"], backup_path.name)
    return {
        "backup": str(backup_path),
        "before": before,
        "after": after,
        "saved_bytes": before["total"] - after["total"],
        "duration_ms": int((time.monotonic() - started) * 1000),
    }


def _prune_pre_compact(directory: Path) -> None:
    try:
        copies = sorted((p for p in directory.iterdir() if _COMPACT_COPY.match(p.name)), key=lambda p: p.name, reverse=True)
    except OSError:
        return
    for old in copies[KEEP_PRE_COMPACT:]:
        try:
            old.unlink()
        except OSError as exc:
            logger.warning("Could not remove old pre-compact backup %s: %s", old.name, exc)


# ------------------------------------------------------------------ migration copies

def _copy_time(path: Path) -> datetime:
    match = _MIGRATION_COPY.match(path.name)
    if match:
        try:
            return datetime.strptime(match.group("stamp"), "%Y%m%d-%H%M%S")
        except ValueError:
            pass
    return datetime.fromtimestamp(path.stat().st_mtime)


def plan_migration_backup_cleanup(directory: Path, now: Optional[datetime] = None) -> Dict[str, Any]:
    """What the clean-up would do: ``{rule, kept: [...], remove: [...], total_bytes, remove_bytes}``. Deletes nothing."""
    now = now or datetime.now()
    copies: List[Dict[str, Any]] = []
    if directory.is_dir():
        for path in directory.iterdir():
            if not path.is_file() or not _MIGRATION_COPY.match(path.name):
                continue
            size = path.stat().st_size
            for suffix in ("-wal", "-shm"):
                side = Path(f"{path}{suffix}")
                if side.exists():
                    size += side.stat().st_size
            copies.append({"name": path.name, "created_at": _copy_time(path), "size_bytes": size})
    copies.sort(key=lambda c: (c["created_at"], c["name"]), reverse=True)
    cutoff = now - timedelta(days=KEEP_DAYS)
    kept, remove = [], []
    for index, copy in enumerate(copies):
        if index < KEEP_NEWEST or copy["created_at"] >= cutoff:  # index 0 is the newest: always kept
            kept.append(copy)
        else:
            remove.append(copy)
    iso = lambda items: [{**c, "created_at": c["created_at"].isoformat(timespec="seconds")} for c in items]  # noqa: E731
    return {
        "rule": f"Keep the newest {KEEP_NEWEST} copies and every copy younger than {KEEP_DAYS} days; the newest copy is never deleted.",
        "keep_newest": KEEP_NEWEST,
        "keep_days": KEEP_DAYS,
        "kept": iso(kept),
        "remove": iso(remove),
        "total_bytes": sum(c["size_bytes"] for c in copies),
        "remove_bytes": sum(c["size_bytes"] for c in remove),
    }


def cleanup_migration_backups(directory: Path, now: Optional[datetime] = None) -> Dict[str, Any]:
    plan = plan_migration_backup_cleanup(directory, now)
    deleted: List[str] = []
    for copy in plan["remove"]:
        path = directory / copy["name"]
        try:
            for suffix in ("", "-wal", "-shm"):
                try:
                    os.remove(f"{path}{suffix}")
                except FileNotFoundError:
                    pass
            deleted.append(copy["name"])
            logger.info("Deleted old migration copy: %s", copy["name"])
        except OSError as exc:
            logger.warning("Could not delete migration copy %s: %s", copy["name"], exc)
    return {"deleted": deleted, "deleted_bytes": sum(c["size_bytes"] for c in plan["remove"] if c["name"] in deleted), "rule": plan["rule"]}


def migration_backup_dir(engine: Engine) -> Optional[Path]:
    db_file = sqlite_file(engine)
    return db_file.parent / "migration-backups" if db_file else None


def prune_migration_backups_for_engine(engine: Engine) -> Dict[str, Any]:
    directory = migration_backup_dir(engine)
    if directory is None or not directory.is_dir():
        return {"deleted": [], "deleted_bytes": 0}
    return cleanup_migration_backups(directory)
