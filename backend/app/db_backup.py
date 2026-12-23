"""
Safe database backup and restore helpers
========================================

Copying a live SQLite file with ``shutil.copy2`` can produce a torn backup: the app
may be mid-write (or hold changes in the ``-wal`` file), so the copy is not a
consistent snapshot. These helpers never copy the live file byte for byte.

SQLite (``notes.db``):
    - ``backup_sqlite`` uses the sqlite3 online backup API, which reads one consistent
      snapshot even while another connection has a write transaction open (uncommitted
      changes are simply not part of the snapshot).
    - The snapshot is written to a temporary file next to the target, verified
      (``PRAGMA integrity_check`` plus a table-list comparison with the source) and only
      then atomically renamed into place. A failed verification raises ``BackupError``
      and leaves any previous backup untouched.
    - ``restore_sqlite`` verifies the backup, takes a safety copy of the live database,
      and swaps the verified copy in atomically.

Milvus Lite (``milvus_lite.db``):
    The vector store is a rebuildable cache (see ``scripts/reindex_embeddings.py``), so
    ``backup_file_best_effort`` only does a cheap temp-copy-and-rename and refuses a copy
    if the source changed while it was being read.

Retention:
    ``prune_backups`` only deletes files matching the strict backup name pattern
    ``<base>_YYYY-MM-DD.db`` and always keeps a minimum number of the newest ones.

Path resolution:
    ``resolve_sqlite_path`` derives the live SQLite file from ``app.config.DATABASE_URL`` (the
    very value the app engine is created from), so the scheduler, the Backup settings API and
    the restore script all act on the file the app really uses. It falls back to the legacy
    ``<project>/database/structured/notes.db`` only when the URL is not a file-backed SQLite URL.

Related Files:
    - backend/scripts/backup_databases.py: Scheduled/manual backup runner
    - backend/scripts/restore_database.py: Offline restore command
    - backend/app/migrations/runner.py: Pre-migration backup uses backup_sqlite
"""
import logging
import os
import re
import shutil
import sqlite3
import time
from datetime import datetime, timedelta
from pathlib import Path
from typing import List, Optional, Sequence, Set, Tuple, Union

logger = logging.getLogger(__name__)

# Newest backups of each kind that retention pruning never touches, however old they are.
MIN_BACKUPS_TO_KEEP = 3


def default_sqlite_path() -> str:
    """The default location: ``<data dir>/structured/notes.db`` (``<project>/database`` unless BUBLEX_DATA_DIR is set)."""
    from app import config
    return str(Path(config.DATA_DIR) / "structured" / "notes.db")


def resolve_sqlite_path(database_url: Optional[str] = None) -> str:
    """
    Absolute path of the live SQLite file, derived from the configured ``DATABASE_URL``.

    Uses the same source as the app engine (``app.config.DATABASE_URL``) unless ``database_url``
    is given. Relative paths resolve against the current working directory, exactly as
    SQLAlchemy/sqlite3 open them. Falls back to the legacy default for URLs that do not name a
    SQLite file (in-memory, other backends, unparsable values).
    """
    from sqlalchemy.engine import make_url
    from app import config

    url_text = database_url if database_url is not None else config.DATABASE_URL
    try:
        url = make_url(url_text)
    except Exception:
        logger.warning("DATABASE_URL could not be parsed; using the default database path")
        return default_sqlite_path()
    name = url.database
    if url.get_backend_name() != "sqlite" or not name or name == ":memory:" or name.startswith("file::memory:"):
        logger.warning("DATABASE_URL is not a file-backed SQLite database; using the default database path")
        return default_sqlite_path()
    if name.startswith("file:") and str(url.query.get("uri", "")).lower() in ("true", "1"):
        name = name[len("file:"):].split("?", 1)[0]
    return os.path.abspath(name)


def resolve_milvus_path() -> str:
    """Path of the Milvus Lite file, from the configured ``MILVUS_DATA_PATH`` (as the app uses it)."""
    from app import config
    return os.path.join(os.path.abspath(config.MILVUS_DATA_PATH), "milvus_lite.db")


class BackupError(Exception):
    """A backup or restore could not be completed or failed verification."""


class UnreadableBackupError(BackupError):
    """The file is not a Bublex database, or it is damaged."""


def backup_name_pattern(base_filename: str, extension: Union[str, Sequence[str]] = ".db") -> "re.Pattern[str]":
    """Regex matching exactly ``<base>_YYYY-MM-DD<ext>`` (the only names retention may delete).

    ``extension`` may be a list (``[".db", ".db.enc"]``) to match plain and encrypted backups alike.
    """
    extensions = [extension] if isinstance(extension, str) else list(extension)
    alternatives = "|".join(re.escape(ext) for ext in extensions)
    return re.compile(rf"^{re.escape(base_filename)}_(\d{{4}}-\d{{2}}-\d{{2}})(?:{alternatives})$")


def _table_names(conn: sqlite3.Connection) -> Set[str]:
    rows = conn.execute("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").fetchall()
    return {row[0] for row in rows}


def _remove_quietly(*paths: str) -> None:
    for path in paths:
        try:
            os.remove(path)
        except FileNotFoundError:
            pass
        except OSError as exc:
            logger.warning("Could not remove %s: %s", path, exc)


def verify_sqlite(path: str, min_tables: Optional[Set[str]] = None, max_tables: Optional[Set[str]] = None) -> Set[str]:
    """
    Open a database file read-only and check it. Returns its table names.

    Raises BackupError when the file cannot be opened, ``PRAGMA integrity_check`` does not
    report ``ok``, it lacks a table in ``min_tables`` or holds one outside ``max_tables``.
    """
    try:
        conn = sqlite3.connect(f"file:{Path(path).resolve().as_posix()}?mode=ro", uri=True, timeout=30)
    except sqlite3.Error as exc:
        raise UnreadableBackupError(f"cannot open {path}: {exc}") from exc
    try:
        try:
            result = [row[0] for row in conn.execute("PRAGMA integrity_check").fetchall()]
            tables = _table_names(conn)
        except sqlite3.Error as exc:
            raise UnreadableBackupError(f"{path} is not a readable SQLite database: {exc}") from exc
    finally:
        conn.close()
    if result != ["ok"]:
        raise UnreadableBackupError(f"integrity_check failed for {path}: {'; '.join(map(str, result[:5]))}")
    if min_tables is not None and not min_tables <= tables:
        raise UnreadableBackupError(f"{path} is missing tables: {sorted(min_tables - tables)}")
    if max_tables is not None and not tables <= max_tables:
        raise UnreadableBackupError(f"{path} has unexpected tables: {sorted(tables - max_tables)}")
    return tables


def _snapshot_to(source: str, target: str) -> Tuple[Set[str], Set[str]]:
    """Write a consistent snapshot of ``source`` to ``target``; return the source table names seen before and after."""
    src = sqlite3.connect(source, timeout=30)
    try:
        tables_before = _table_names(src)
        dst = sqlite3.connect(target)
        try:
            src.backup(dst)
            # A snapshot of a WAL database is flagged WAL; make it a self-contained file with no -wal/-shm sidecars.
            dst.execute("PRAGMA journal_mode = DELETE")
            dst.commit()
        finally:
            dst.close()
        tables_after = _table_names(src)
    finally:
        src.close()
    return tables_before, tables_after


def _fsync_file(path: str) -> None:
    fd = os.open(path, os.O_RDONLY)
    try:
        os.fsync(fd)
    finally:
        os.close(fd)


def backup_sqlite(source: str, dest: str) -> str:
    """
    Back up the SQLite database ``source`` to ``dest`` (snapshot, verify, atomic rename).

    Returns ``dest``. Raises BackupError if the source is missing or the copy fails
    verification; ``dest`` (e.g. a previous backup of the same day) is then left as it was.
    """
    if not os.path.exists(source):
        raise BackupError(f"source database does not exist: {source}")
    os.makedirs(os.path.dirname(os.path.abspath(dest)), exist_ok=True)
    tmp = f"{dest}.{os.getpid()}.tmp"
    _remove_quietly(tmp)
    try:
        tables_before, tables_after = _snapshot_to(source, tmp)
        verify_sqlite(tmp, min_tables=tables_before, max_tables=tables_after)
        _fsync_file(tmp)
        os.replace(tmp, dest)
    except BackupError:
        raise
    except (sqlite3.Error, OSError) as exc:
        raise BackupError(f"backup of {source} failed: {exc}") from exc
    finally:
        _remove_quietly(tmp, f"{tmp}-wal", f"{tmp}-shm", f"{tmp}-journal")
    return dest


def backup_file_best_effort(source: str, dest: str, attempts: int = 3, retry_delay: float = 1.0) -> str:
    """
    Copy a file we cannot snapshot transactionally (the Milvus Lite store) via temp file + rename.

    The copy only counts when the source's size and mtime did not change while it was read
    and the copy has the same size; otherwise it is retried and finally reported as a failure.
    """
    if not os.path.exists(source):
        raise BackupError(f"source file does not exist: {source}")
    os.makedirs(os.path.dirname(os.path.abspath(dest)), exist_ok=True)
    tmp = f"{dest}.{os.getpid()}.tmp"
    try:
        for attempt in range(1, attempts + 1):
            before = os.stat(source)
            with open(source, "rb") as src, open(tmp, "wb") as dst:
                while True:
                    block = src.read(1024 * 1024)
                    if not block:
                        break
                    dst.write(block)
                dst.flush()
                os.fsync(dst.fileno())
            after = os.stat(source)
            unchanged = (before.st_size, before.st_mtime_ns) == (after.st_size, after.st_mtime_ns)
            if unchanged and os.path.getsize(tmp) == after.st_size:
                os.replace(tmp, dest)
                return dest
            logger.info("%s changed while being copied (attempt %d/%d)", source, attempt, attempts)
            if attempt < attempts:
                time.sleep(retry_delay)
        raise BackupError(f"{source} kept changing while being copied")
    except OSError as exc:
        raise BackupError(f"backup of {source} failed: {exc}") from exc
    finally:
        _remove_quietly(tmp)


def prune_backups(
    backup_dir: str,
    base_filename: str,
    retention_days: int,
    min_keep: int = MIN_BACKUPS_TO_KEEP,
    now: Optional[datetime] = None,
    extension: Union[str, Sequence[str]] = ".db",
) -> List[str]:
    """
    Delete backups of ``base_filename`` older than ``retention_days``; returns the deleted file names.

    Only files named exactly ``<base>_YYYY-MM-DD<ext>`` are considered, and the ``min_keep``
    newest of them are always kept (counted over all given extensions together, so plain
    backups from before encryption was switched on age out normally).
    """
    if not os.path.isdir(backup_dir):
        return []
    pattern = backup_name_pattern(base_filename, extension)
    cutoff = (now or datetime.now()) - timedelta(days=retention_days)
    dated = []
    for name in os.listdir(backup_dir):
        match = pattern.match(name)
        if not match or not os.path.isfile(os.path.join(backup_dir, name)):
            continue
        try:
            dated.append((datetime.strptime(match.group(1), "%Y-%m-%d"), name))
        except ValueError:
            continue  # e.g. 2026-13-45: looks like a backup but is not a date, leave it alone
    dated.sort(reverse=True)
    deleted = []
    for backup_date, name in dated[max(min_keep, 0):]:
        if backup_date >= cutoff:
            continue
        try:
            os.remove(os.path.join(backup_dir, name))
            deleted.append(name)
            logger.info("Deleted old backup: %s", name)
        except OSError as exc:
            logger.warning("Could not delete old backup %s: %s", name, exc)
    return deleted


def restore_sqlite(backup_path: str, live_path: str, safety_dir: Optional[str] = None) -> Optional[str]:
    """
    Replace the live database ``live_path`` with the backup ``backup_path``.

    The backend must be stopped. The backup is verified first, an existing live database is
    copied to ``safety_dir`` (default ``<live dir>/pre-restore-backups``; a raw file copy when the
    live file is itself corrupt) before anything is overwritten, and the verified copy is swapped in atomically. Returns the safety copy path
    (None when there was no live database). Raises BackupError and changes nothing on failure.
    """
    verify_sqlite(backup_path)
    live = Path(live_path)
    safety_copy = None
    if live.exists():
        target_dir = Path(safety_dir) if safety_dir else live.parent / "pre-restore-backups"
        stamp = datetime.now().strftime("%Y%m%d-%H%M%S")
        safety_copy = str(target_dir / f"{live.stem}.pre-restore-{stamp}{live.suffix}")
        # Never reuse a name: a second restore in the same second (a rollback, or "undo") must not
        # overwrite the safety copy it is about to restore from.
        counter = 1
        while os.path.exists(safety_copy):
            safety_copy = str(target_dir / f"{live.stem}.pre-restore-{stamp}-{counter}{live.suffix}")
            counter += 1
        try:
            backup_sqlite(str(live), safety_copy)
        except BackupError as exc:
            # Restoring is exactly what you do when the live database is damaged, so an unreadable
            # live file must not block it: keep a raw copy (with any -wal/-shm sidecars) instead.
            logger.warning("Live database could not be snapshotted (%s); keeping a raw copy instead", exc)
            target_dir.mkdir(parents=True, exist_ok=True)
            for suffix in ("", "-wal", "-shm"):
                if os.path.exists(f"{live}{suffix}"):
                    shutil.copy2(f"{live}{suffix}", f"{safety_copy}{suffix}")
    live.parent.mkdir(parents=True, exist_ok=True)
    staged = str(live) + ".restore.tmp"
    _remove_quietly(staged)
    try:
        backup_sqlite(backup_path, staged)
        # A leftover -wal/-shm from the old database would be replayed onto the restored file.
        _remove_quietly(f"{live}-wal", f"{live}-shm", f"{live}-journal")
        os.replace(staged, str(live))
    finally:
        _remove_quietly(staged)
    verify_sqlite(str(live))
    return safety_copy
