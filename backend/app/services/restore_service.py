"""
Restore the live database from a backup while the backend is running
====================================================================

``scripts/restore_database.py`` restores offline. This module does the same from the UI, which
means swapping a SQLite file that the running app has open. The order of steps is what keeps it
safe:

1. Decrypt (when the backup is encrypted) into a private temp directory and **verify** the
   candidate (``PRAGMA integrity_check``, must contain the ``accounts`` and ``notes`` tables).
   Nothing live has been touched yet; any failure here changes nothing.
2. Check free disk space, remember the current Backup settings row.
3. Raise the "restore in progress" flag (other requests get ``503`` for the few seconds the swap
   takes, see ``main.py``) and dispose the SQLAlchemy engine so no pooled connection keeps the old
   file open.
4. ``restore_sqlite``: re-verify, take a **safety copy** of the live database
   (``pre-restore-backups/notes.pre-restore-<stamp>.db``), stage the verified copy next to the live
   file and swap it in atomically. This is the undo: restore that safety copy.
5. Dispose the engine again, run the normal startup upgrade (``init_db``: tables, migrations, keyword
   index) so an older backup is brought up to the current schema, and put the Backup settings
   (directory, schedule, retention, encryption) back to what they were before: restoring data must not
   redirect where backups are written.
6. If step 5 fails, the safety copy is restored automatically (rollback) and the error is reported.
7. Re-queue every note for the search index (the vector store still matches the *old* data, so every note is
   marked pending, the same as a "missing" reindex) and let the sweep remove vectors of notes that no longer exist.
8. Verify: integrity_check plus the note counts of the database against the search index (``verification`` in the
   report; ``GET /api/backup-settings/restore/verify`` runs the same check at any time, for example when the
   index has caught up).

The passphrase is used only to decrypt; it is never logged or stored.
"""
import logging
import os
import shutil
import sqlite3
import tempfile
import threading
from contextlib import contextmanager
from datetime import datetime
from typing import Any, Callable, Dict, List, Optional

from sqlalchemy import Text

from app.backup_crypto import is_encrypted_file, decrypt_file
from app.db_backup import BackupError, restore_sqlite, verify_sqlite

logger = logging.getLogger(__name__)

_lock = threading.Lock()
_state: Dict[str, Any] = {"in_progress": False, "last": None}

_COUNTED_TABLES = (
    "accounts", "notes", "action_items", "persons", "customers", "note_images",
    # content a user can have without any note or account; the "is this installation empty" check needs it (api/starter.py)
    "opportunities", "goals", "goal_groups", "clusters", "linkedin_contacts", "product_highlights", "saved_views",
)


class RestoreFailed(BackupError):
    """The restore did not complete. ``rolled_back`` tells whether the previous database is back in place."""

    def __init__(self, message: str, rolled_back: bool = False, safety_copy: Optional[str] = None):
        super().__init__(message)
        self.rolled_back = rolled_back
        self.safety_copy = safety_copy


def is_restoring() -> bool:
    return bool(_state["in_progress"])


@contextmanager
def database_swap():
    """Hold the restore lock and pause other requests (503) while the live database is swapped or moved."""
    if not _lock.acquire(blocking=False):
        raise BackupError("another restore is already running")
    _state["in_progress"] = True
    try:
        yield
    finally:
        _state["in_progress"] = False
        _lock.release()


def last_report() -> Optional[Dict[str, Any]]:
    return _state["last"]


def table_counts(db_path: str) -> Dict[str, Optional[int]]:
    """Row counts of the main tables of a SQLite file (read-only); ``None`` for a missing table."""
    counts: Dict[str, Optional[int]] = {name: None for name in _COUNTED_TABLES}
    if not os.path.exists(db_path):
        return counts
    try:
        conn = sqlite3.connect(f"file:{os.path.abspath(db_path)}?mode=ro", uri=True, timeout=30)
    except sqlite3.Error:
        return counts
    try:
        existing = {row[0] for row in conn.execute("SELECT name FROM sqlite_master WHERE type = 'table'")}
        for name in _COUNTED_TABLES:
            if name in existing:
                counts[name] = conn.execute(f"SELECT count(*) FROM {name}").fetchone()[0]
    except sqlite3.Error:
        pass
    finally:
        conn.close()
    return counts


def has_own_texts(db_path: str) -> bool:
    """Templates, roles or prompts the user made or changed. Bublex itself puts built-in ones into a new database, so
    a count says nothing. A file that cannot be read counts as "yes": the answer decides whether it may be replaced."""
    from app.database import _CANONICAL_ROLES
    from app.models.ai_settings import AISettings

    built_in = {column.name: column.default.arg for column in AISettings.__table__.columns
                if isinstance(column.type, Text) and column.default is not None}
    try:
        conn = sqlite3.connect(f"file:{os.path.abspath(db_path)}?mode=ro", uri=True, timeout=30)
    except sqlite3.Error:
        return True
    try:
        conn.row_factory = sqlite3.Row
        if conn.execute("SELECT 1 FROM note_templates WHERE NOT coalesce(is_system, 0)").fetchone():
            return True
        if conn.execute("SELECT 1 FROM prompts").fetchone():  # the prompt library holds only the user's own
            return True
        for role in conn.execute("SELECT name, description, color, icon_name FROM roles"):
            if role["name"] not in _CANONICAL_ROLES or role["description"] or role["color"] or role["icon_name"]:
                return True
        prompts = conn.execute("SELECT * FROM ai_settings").fetchone()
        return bool(prompts) and any((prompts[name] or text) != text for name, text in built_in.items())
    except sqlite3.Error:
        return True
    finally:
        conn.close()


def public_message(exc: Exception, *files: str) -> str:
    """An error for the page: files by their name, without the folders of this computer. The log has the paths."""
    from app.db_backup import resolve_sqlite_path

    message = str(exc)
    paths = [*files, resolve_sqlite_path(), getattr(exc, "safety_copy", None) or ""]
    folders = {os.path.dirname(form(path)) for path in paths if path for form in (str, os.path.abspath, os.path.realpath)}
    folders |= {tempfile.gettempdir(), os.path.realpath(tempfile.gettempdir())}
    for folder in sorted(folders - {"", os.sep}, key=len, reverse=True):
        message = message.replace(folder + os.sep, "").replace(folder, "its folder")
    return message


def _read_backup_settings(db_path: str) -> Optional[Dict[str, Any]]:
    if not os.path.exists(db_path):
        return None
    try:
        conn = sqlite3.connect(f"file:{os.path.abspath(db_path)}?mode=ro", uri=True, timeout=30)
    except sqlite3.Error:
        return None
    try:
        conn.row_factory = sqlite3.Row
        row = conn.execute("SELECT * FROM backup_settings WHERE id = 1").fetchone()
        return dict(row) if row else None
    except sqlite3.Error:
        return None
    finally:
        conn.close()


def _write_backup_settings(db_path: str, values: Dict[str, Any]) -> None:
    conn = sqlite3.connect(db_path, timeout=30)
    try:
        columns = {row[1] for row in conn.execute("PRAGMA table_info(backup_settings)")}
        keep = {k: v for k, v in values.items() if k in columns and k not in ("id", "created_at")}
        if not keep:
            return
        assignments = ", ".join(f"{name} = ?" for name in keep)
        cursor = conn.execute(f"UPDATE backup_settings SET {assignments} WHERE id = 1", list(keep.values()))
        if cursor.rowcount == 0:
            names = ", ".join(["id"] + list(keep))
            marks = ", ".join(["?"] * (len(keep) + 1))
            conn.execute(f"INSERT INTO backup_settings ({names}) VALUES ({marks})", [1] + list(keep.values()))
        conn.commit()
    finally:
        conn.close()


def _restore_attachment_files(backup_path: str, engine: Any, passphrase: Optional[str]) -> List[str]:
    """Put back the attachment files that belong to the backup (``files_<date>.zip[.enc]`` next to it).

    Adds missing files, never deletes or overwrites a file of the same size. A failure here does not undo the
    database restore (the files stay in the archive); it is reported as a step.
    """
    import re

    from app.services import attachment_store

    name = os.path.basename(backup_path)
    match = re.match(r"^notes_(\d{4}-\d{2}-\d{2})\.db(?:\.enc)?$", name)
    if not match:
        return []
    directory = os.path.dirname(os.path.abspath(backup_path))
    archive = next((os.path.join(directory, f"files_{match.group(1)}{ext}") for ext in (".zip", ".zip.enc")
                    if os.path.isfile(os.path.join(directory, f"files_{match.group(1)}{ext}"))), None)
    if not archive:
        return []
    workdir = None
    try:
        with engine.connect() as conn:
            folder = attachment_store.read_settings(conn)["folder"]
        source = archive
        if is_encrypted_file(archive):
            if not passphrase:
                return ["The attachment files archive is encrypted and no passphrase was given: files were not restored"]
            workdir = tempfile.mkdtemp(prefix="bublex-restore-files-")
            source = os.path.join(workdir, "files.zip")
            decrypt_file(archive, source, passphrase)
        result = attachment_store.restore_files_archive(source, folder)
        return [f"Restored attachment files from {os.path.basename(archive)}: {result['added']} added, {result['skipped']} already there"]
    except Exception as exc:  # noqa: BLE001
        logger.warning("Attachment files could not be restored: %s", exc)
        return [f"The attachment files could not be restored ({exc.__class__.__name__}); the archive {os.path.basename(archive)} is kept"]
    finally:
        if workdir:
            shutil.rmtree(workdir, ignore_errors=True)


def requeue_search_index() -> int:
    """Mark every note pending and queue it; the sweep also drops vectors of notes that are gone."""
    from app.database import SessionLocal
    from app.models.note import Note
    from app.services.embedding_queue import embedding_queue, mark_pending

    db = SessionLocal()
    try:
        ids = [row[0] for row in db.query(Note.id).all()]
        if ids:
            mark_pending(db, ids)
    finally:
        db.close()
    from app.services import vector_store

    if not vector_store.enabled():  # search by meaning off (#114): the notes wait as pending, Milvus stays closed
        return len(ids)
    if ids:
        embedding_queue.enqueue(ids)
    embedding_queue.startup_sweep()
    return len(ids)


def _default_verify() -> Dict[str, Any]:
    """integrity_check plus database-vs-index note counts of the restored database (see services/doctor.py)."""
    from app.database import SessionLocal
    from app.services.doctor import verify_consistency

    db = SessionLocal()
    try:
        return verify_consistency(db)
    finally:
        db.close()


def _default_upgrade() -> None:
    from app.database import init_db

    init_db()


def _check_disk_space(live_path: str, candidate: str) -> None:
    needed = os.path.getsize(candidate) * 3 + 64 * 1024 * 1024  # staged copy + safety copy + headroom
    free = shutil.disk_usage(os.path.dirname(os.path.abspath(live_path)) or ".").free
    if free < needed:
        raise BackupError(
            f"not enough free disk space next to the database: about {needed // (1024 * 1024)} MB needed, "
            f"{free // (1024 * 1024)} MB free"
        )


def restore_backup(
    backup_path: str,
    live_path: str,
    engine: Any,
    passphrase: Optional[str] = None,
    upgrade: Optional[Callable[[], None]] = None,
    requeue: Optional[Callable[[], int]] = None,
    safety_dir: Optional[str] = None,
    verify: Optional[Callable[[], Dict[str, Any]]] = None,
) -> Dict[str, Any]:
    """
    Replace the live database with ``backup_path`` (plain or encrypted). Returns a report of what was done.

    Raises ``BackupError`` when nothing was changed (bad backup, wrong passphrase, no disk space,
    restore already running) and ``RestoreFailed`` when the swap was attempted but failed afterwards
    (``rolled_back`` tells whether the previous database was put back).
    """
    if not _lock.acquire(blocking=False):
        raise BackupError("another restore is already running")
    workdir: Optional[str] = None
    started = datetime.now()
    steps: List[str] = []
    try:
        candidate = backup_path
        if is_encrypted_file(backup_path):
            if not passphrase:
                raise BackupError("this backup is encrypted: a passphrase is required")
            workdir = tempfile.mkdtemp(prefix="bublex-restore-")
            candidate = os.path.join(workdir, "decrypted.db")
            decrypt_file(backup_path, candidate, passphrase)
            steps.append("Decrypted the backup into a private temporary folder")
        tables = verify_sqlite(candidate, min_tables={"accounts", "notes"})
        steps.append(f"Verified the backup: integrity_check ok, {len(tables)} tables")
        _check_disk_space(live_path, candidate)

        before = table_counts(live_path)
        backup_counts = table_counts(candidate)
        saved_settings = _read_backup_settings(live_path)

        _state["in_progress"] = True
        engine.dispose()
        safety_copy: Optional[str] = None
        try:
            safety_copy = restore_sqlite(candidate, live_path, safety_dir=safety_dir)
        finally:
            engine.dispose()
        steps.append(
            f"Saved the previous database as {os.path.basename(safety_copy)}" if safety_copy else "There was no previous database to save"
        )
        steps.append("Replaced the database with the backup")

        try:
            (upgrade or _default_upgrade)()
            steps.append("Brought the restored database up to the current schema (migrations)")
            if saved_settings:
                _write_backup_settings(live_path, saved_settings)
                steps.append("Kept the current Backup settings (directory, schedule, retention, encryption)")
            verify_sqlite(live_path)
            steps.extend(_restore_attachment_files(backup_path, engine, passphrase))
        except Exception as exc:  # noqa: BLE001 - anything after the swap triggers the rollback
            logger.error("Restore failed after the swap (%s); rolling back", exc.__class__.__name__, exc_info=True)
            rolled_back = False
            if safety_copy:
                try:
                    engine.dispose()
                    restore_sqlite(safety_copy, live_path, safety_dir=safety_dir)
                    engine.dispose()
                    rolled_back = True
                except Exception:  # noqa: BLE001
                    logger.error("Rollback to the safety copy failed", exc_info=True)
            raise RestoreFailed(
                f"The restored database could not be upgraded ({exc}). "
                + ("The previous database was put back." if rolled_back else f"The previous database is saved at {safety_copy}."),
                rolled_back=rolled_back,
                safety_copy=safety_copy,
            ) from exc

        after = table_counts(live_path)
        queued = 0
        try:
            queued = (requeue or requeue_search_index)()
            from app.services import vector_store

            if vector_store.enabled():
                steps.append(f"Queued {queued} note(s) for re-indexing of the search index")
            else:  # #114: no vector file is restored or needed; the notes are indexed once search by meaning is on
                steps.append("Search by meaning is off: no search index to rebuild (the notes are indexed when it is switched on)")
        except Exception as exc:  # noqa: BLE001 - the restore itself succeeded
            logger.warning("Could not queue the search index rebuild: %s", exc)
            steps.append("Could not queue the search index rebuild; run Reindex all in Settings, AI / Ollama")

        verification = None
        try:
            verification = (verify or _default_verify)()
            steps.append(f"Checked the restored data: {verification['summary']}")
        except Exception as exc:  # noqa: BLE001 - the restore itself succeeded
            logger.warning("Post-restore check skipped: %s", exc)
            steps.append("The post-restore check could not run; open Settings, Admin, Doctor to run it")

        report = {
            "success": True,
            "verification": verification,
            "restored_from": os.path.basename(backup_path),
            "encrypted": candidate != backup_path,
            "safety_copy": safety_copy,
            "safety_copy_name": os.path.basename(safety_copy) if safety_copy else None,
            "before": before,
            "backup_contents": backup_counts,
            "after": after,
            "notes_queued_for_reindex": queued,
            "steps": steps,
            "started_at": started.isoformat(timespec="seconds"),
            "finished_at": datetime.now().isoformat(timespec="seconds"),
            "undo": (
                f"To undo, restore {os.path.basename(safety_copy)} from the safety copies in Settings, Backup & Scheduler."
                if safety_copy
                else None
            ),
        }
        _state["last"] = report
        logger.info("Database restored from %s (safety copy %s)", report["restored_from"], report["safety_copy_name"])
        return report
    finally:
        if workdir:
            shutil.rmtree(workdir, ignore_errors=True)
        _state["in_progress"] = False
        _lock.release()
