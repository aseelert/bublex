"""
Attachment storage: in the database or in a folder
==================================================

Attachment bytes (``note_images``) live either in the ``data`` BLOB (the default, "database") or, when the
user chose it in Settings, as one file per attachment in a folder (``note_images.storage_path`` is then the
path relative to that folder and ``data`` is empty).

Reading is transparent: ``NoteImage.data`` returns the bytes from wherever they are. Writing: new rows follow the
setting (``backup_settings.attachment_storage`` = ``database`` | ``folder``, ``attachment_folder``, default
``<database dir>/files``) through the ``before_insert`` hook at the bottom of this module, so none of the code
that creates attachments (upload, voice notes, e-mail capture, account import) needed a change.

Rules
-----
* A file is written atomically (temp file, fsync, rename) and only then does the row point at it.
* Moving existing attachments (``start_move``) is per file: copy, verify size and SHA-256, update the row
  (``storage_path`` set, ``data`` cleared) in one transaction, and only then remove the source. A database backup is
  taken first. It is resumable (rerun: only attachments still in the old place are touched) and reversible (move
  them back into the database). A missing or damaged file is reported and skipped, never guessed.
* Deleting an attachment (or its note) removes its file after the transaction commits (``Session.after_commit``);
  a rollback keeps the file. ``delete_for_notes`` does the same for the bulk deletes.
* The folder cannot be changed while attachments are stored in it (move them back first).

Related Files: app/models/note_image.py, app/api/attachment_storage.py (REST), app/services/backup_service.py (files archive).
"""
import hashlib
import logging
import os
import threading
import time
import uuid
from datetime import datetime
from pathlib import Path
from typing import Any, Dict, List, Optional

from sqlalchemy import event, text
from sqlalchemy.engine import Connection, Engine
from sqlalchemy.orm import Session, object_session

logger = logging.getLogger(__name__)

MODE_DATABASE = "database"
MODE_FOLDER = "folder"
DEFAULT_SUBDIR = "files"


class AttachmentFileMissing(FileNotFoundError):
    """The attachment is stored in a folder but its file is not there."""


# ------------------------------------------------------------------ settings

def _db_file_of(bind: Any) -> Optional[Path]:
    if isinstance(bind, Session):
        bind = bind.get_bind()
    engine = bind.engine if hasattr(bind, "engine") else bind
    url = getattr(engine, "url", None)
    if url is None or url.get_backend_name() != "sqlite" or not url.database or url.database == ":memory:":
        return None
    return Path(url.database)


def default_folder(bind: Any) -> str:
    """``<database dir>/files`` for the database ``bind`` is connected to."""
    db_file = _db_file_of(bind)
    if db_file is None:
        from app.db_backup import resolve_sqlite_path

        return str(Path(resolve_sqlite_path()).parent / DEFAULT_SUBDIR)
    return str(db_file.resolve().parent / DEFAULT_SUBDIR)


def read_settings(conn: Any) -> Dict[str, Any]:
    """``{mode, folder, folder_is_default}`` from ``backup_settings``; the database default if the row/columns are missing.

    ``conn`` is a Connection or a Session (anything with ``execute``/``get_bind``).
    """
    mode, folder = MODE_DATABASE, None
    try:
        row = conn.execute(text("SELECT attachment_storage, attachment_folder FROM backup_settings WHERE id = 1")).first()
        if row:
            mode = row[0] if row[0] in (MODE_DATABASE, MODE_FOLDER) else MODE_DATABASE
            folder = (row[1] or "").strip() or None
    except Exception:  # noqa: BLE001 - columns/table not there yet (older database); SQLite keeps the transaction usable
        pass
    resolved = os.path.abspath(os.path.expanduser(folder)) if folder else default_folder(conn)
    return {"mode": mode, "folder": resolved, "folder_is_default": folder is None}


def safe_path(root: str, relative: str) -> str:
    """``root/relative`` and nothing outside ``root``."""
    full = os.path.abspath(os.path.join(root, relative))
    if os.path.commonpath([os.path.abspath(root), full]) != os.path.abspath(root):
        raise ValueError("attachment path escapes the attachment folder")
    return full


def relative_path_for(image_id: str) -> str:
    return f"{image_id[:2]}/{image_id}"


# ------------------------------------------------------------------ file io

def write_file(root: str, relative: str, content: bytes) -> str:
    """Atomically write ``content`` to ``root/relative``; returns the absolute path."""
    target = safe_path(root, relative)
    os.makedirs(os.path.dirname(target), exist_ok=True)
    tmp = f"{target}.{os.getpid()}.{uuid.uuid4().hex[:8]}.tmp"
    try:
        with open(tmp, "wb") as handle:
            handle.write(content)
            handle.flush()
            os.fsync(handle.fileno())
        os.replace(tmp, target)
    finally:
        try:
            os.remove(tmp)
        except FileNotFoundError:
            pass
    return target


def read_file(root: str, relative: str) -> bytes:
    path = safe_path(root, relative)
    try:
        with open(path, "rb") as handle:
            return handle.read()
    except FileNotFoundError as exc:
        raise AttachmentFileMissing(f"attachment file is missing: {relative}") from exc


def sha256(content: bytes) -> str:
    return hashlib.sha256(content).hexdigest()


def read_bytes(image: Any) -> bytes:
    """The bytes of a ``NoteImage`` wherever they are stored."""
    if image.storage_path:
        session = object_session(image)
        if session is None:
            raise RuntimeError("an attachment stored in a folder can only be read while it belongs to a session")
        return read_file(read_settings(session)["folder"], image.storage_path)
    return bytes(image.data_blob or b"")


def write_bytes(image: Any, content: bytes) -> None:
    """Replace the bytes of an attachment in the place where it lives now."""
    if image.storage_path:
        session = object_session(image)
        if session is None:
            raise RuntimeError("an attachment stored in a folder can only be written while it belongs to a session")
        write_file(read_settings(session)["folder"], image.storage_path, content)
    else:
        image.data_blob = content


# ------------------------------------------------------------------ deletion

_PENDING_KEY = "attachment_file_deletes"


def _schedule_delete(session: Optional[Session], path: str) -> None:
    if session is None:
        _remove_quietly(path)
        return
    session.info.setdefault(_PENDING_KEY, []).append(path)


def _remove_quietly(path: str) -> None:
    try:
        os.remove(path)
        parent = os.path.dirname(path)
        try:
            os.rmdir(parent)  # drop an empty shard folder, never a non-empty one
        except OSError:
            pass
    except FileNotFoundError:
        pass
    except OSError as exc:
        logger.warning("Could not delete attachment file %s: %s", path, exc)


def delete_for_notes(db: Session, note_ids: List[int]) -> int:
    """Bulk-delete the attachment rows of notes and (after commit) their files. Returns the number of rows.
    A picture another note still uses moves to that note instead."""
    if not note_ids:
        return 0
    from app.models.note_image import NoteImage
    from app.services.image_refs import rehome_shared_images

    rehome_shared_images(db, note_ids)

    paths = [p for (p,) in db.query(NoteImage.storage_path).filter(NoteImage.note_id.in_(note_ids), NoteImage.storage_path.isnot(None)).all()]
    count = db.query(NoteImage).filter(NoteImage.note_id.in_(note_ids)).delete(synchronize_session=False)
    if paths:
        root = read_settings(db)["folder"]
        for rel in paths:
            _schedule_delete(db, safe_path(root, rel))
    return count


@event.listens_for(Session, "after_commit")
def _after_commit(session: Session) -> None:
    for path in session.info.pop(_PENDING_KEY, []):
        _remove_quietly(path)


@event.listens_for(Session, "after_rollback")
def _after_rollback(session: Session) -> None:
    session.info.pop(_PENDING_KEY, None)


def place_new_attachment(connection: Connection, target: Any) -> None:
    """``NoteImage`` ``before_insert``: size, and write the bytes to the folder when the setting says so."""
    blob = target.data_blob or b""
    if target.size_bytes is None and blob:
        target.size_bytes = len(blob)
    if target.storage_path or not blob:
        return
    settings = read_settings(connection)
    if settings["mode"] != MODE_FOLDER:
        return
    if not target.id:
        target.id = str(uuid.uuid4())
    relative = relative_path_for(target.id)
    write_file(settings["folder"], relative, blob)
    target.storage_path = relative
    target.data_blob = b""


def schedule_file_removal(connection: Connection, target: Any) -> None:
    """``NoteImage`` ``after_delete``: remove the file after the transaction commits."""
    if target.storage_path:
        root = read_settings(connection)["folder"]
        _schedule_delete(object_session(target), safe_path(root, target.storage_path))


# ------------------------------------------------------------------ status

def _counts(engine: Engine) -> Dict[str, Any]:
    with engine.connect() as conn:
        row = conn.execute(text(
            "SELECT "
            "SUM(CASE WHEN storage_path IS NULL AND length(data) > 0 THEN 1 ELSE 0 END), "
            "SUM(CASE WHEN storage_path IS NULL AND length(data) > 0 THEN length(data) ELSE 0 END), "
            "SUM(CASE WHEN storage_path IS NOT NULL THEN 1 ELSE 0 END), "
            "SUM(CASE WHEN storage_path IS NOT NULL THEN COALESCE(size_bytes, 0) ELSE 0 END) FROM note_images"
        )).first()
    return {
        "in_database": int(row[0] or 0), "in_database_bytes": int(row[1] or 0),
        "in_folder": int(row[2] or 0), "in_folder_bytes": int(row[3] or 0),
    }


def status(engine: Engine) -> Dict[str, Any]:
    with engine.connect() as conn:
        settings = read_settings(conn)
    folder = settings["folder"]
    missing = 0
    try:
        with engine.connect() as conn:
            for (rel,) in conn.execute(text("SELECT storage_path FROM note_images WHERE storage_path IS NOT NULL")):
                if not os.path.isfile(safe_path(folder, rel)):
                    missing += 1
    except Exception:  # noqa: BLE001
        pass
    return {**settings, **_counts(engine), "missing_files": missing, "move": move_state()}


def orphan_files(engine: Engine, limit: int = 1000) -> List[str]:
    """Files in the folder that no row points at (e.g. left by a rolled back upload). Report only."""
    with engine.connect() as conn:
        folder = read_settings(conn)["folder"]
        known = {rel for (rel,) in conn.execute(text("SELECT storage_path FROM note_images WHERE storage_path IS NOT NULL"))}
    found: List[str] = []
    if os.path.isdir(folder):
        for dirpath, _dirs, names in os.walk(folder):
            for name in names:
                rel = os.path.relpath(os.path.join(dirpath, name), folder).replace(os.sep, "/")
                if rel not in known and not name.endswith(".tmp"):
                    found.append(rel)
                    if len(found) >= limit:
                        return found
    return found


def set_settings(engine: Engine, mode: Optional[str], folder: Optional[str]) -> Dict[str, Any]:
    """Store the choice. Raises ``ValueError`` for an invalid folder or a folder change while files are in the old one."""
    if mode is not None and mode not in (MODE_DATABASE, MODE_FOLDER):
        raise ValueError("storage must be 'database' or 'folder'")
    with engine.connect() as conn:
        current = read_settings(conn)
    in_folder = _counts(engine)["in_folder"]
    new_folder = current["folder"]
    folder_text = None
    if folder is not None:
        folder_text = folder.strip()
        new_folder = os.path.abspath(os.path.expanduser(folder_text)) if folder_text else default_folder(engine)
        if new_folder != current["folder"] and in_folder:
            raise ValueError("attachments are stored in the current folder: move them back into the database first")
    new_mode = mode or current["mode"]
    if new_mode == MODE_FOLDER:
        try:
            os.makedirs(new_folder, exist_ok=True)
            probe = os.path.join(new_folder, f".write-test-{uuid.uuid4().hex[:8]}")
            with open(probe, "wb") as handle:
                handle.write(b"ok")
            os.remove(probe)
        except OSError as exc:
            raise ValueError(f"the folder cannot be written to: {exc}") from exc
    with engine.begin() as conn:
        if conn.execute(text("SELECT 1 FROM backup_settings WHERE id = 1")).first() is None:
            raise ValueError("backup settings do not exist yet; open Settings once")
        conn.execute(text("UPDATE backup_settings SET attachment_storage = :m WHERE id = 1"), {"m": new_mode})
        if folder is not None:
            conn.execute(text("UPDATE backup_settings SET attachment_folder = :f WHERE id = 1"), {"f": folder_text or None})
    return status(engine)


# ------------------------------------------------------------------ moving

_move_lock = threading.Lock()
_move: Dict[str, Any] = {"state": "idle"}


def move_state() -> Dict[str, Any]:
    return dict(_move)


def _db_free_backup(engine: Engine) -> Optional[str]:
    db_file = _db_file_of(engine)
    if db_file is None or not db_file.exists():
        return None
    from app.db_backup import backup_sqlite

    target = db_file.parent / "pre-move-backups" / f"{db_file.stem}.pre-attachment-move-{datetime.now().strftime('%Y%m%d-%H%M%S')}{db_file.suffix}"
    backup_sqlite(str(db_file), str(target))
    return str(target)


def _candidates(engine: Engine, direction: str) -> List[str]:
    where = "storage_path IS NULL AND length(data) > 0" if direction == "to_folder" else "storage_path IS NOT NULL"
    with engine.connect() as conn:
        return [r[0] for r in conn.execute(text(f"SELECT id FROM note_images WHERE {where} ORDER BY created_at, id"))]


def _move_one(engine: Engine, folder: str, image_id: str, direction: str) -> Optional[str]:
    """Move one attachment; returns an error text or None."""
    with engine.begin() as conn:
        from app.database import begin_immediate

        begin_immediate(conn)  # write lock up front (busy timeout honoured); one file per transaction
        row = conn.execute(text("SELECT storage_path, data FROM note_images WHERE id = :i"), {"i": image_id}).first()
        if row is None:
            return None
        path, blob = row[0], bytes(row[1] or b"")
        if direction == "to_folder":
            if path or not blob:
                return None  # already moved (resume) or empty
            rel = relative_path_for(image_id)
            write_file(folder, rel, blob)
            copied = read_file(folder, rel)
            if len(copied) != len(blob) or sha256(copied) != sha256(blob):
                _remove_quietly(safe_path(folder, rel))
                return "verification of the copy failed"
            conn.execute(text("UPDATE note_images SET storage_path = :p, data = :e, size_bytes = COALESCE(size_bytes, :n) WHERE id = :i AND storage_path IS NULL"),
                         {"p": rel, "e": b"", "n": len(blob), "i": image_id})
            return None
        # to_database
        if not path:
            return None
        try:
            content = read_file(folder, path)
        except AttachmentFileMissing:
            return "the file is missing in the folder"
        conn.execute(text("UPDATE note_images SET data = :d, storage_path = NULL, size_bytes = COALESCE(size_bytes, :n) WHERE id = :i AND storage_path = :p"),
                     {"d": content, "n": len(content), "i": image_id, "p": path})
        written = conn.execute(text("SELECT length(data) FROM note_images WHERE id = :i"), {"i": image_id}).scalar()
        if written != len(content):
            raise RuntimeError("verification of the database copy failed")
    if direction == "to_database":
        _remove_quietly(safe_path(folder, path))
    return None


def _run_move(engine: Engine, direction: str) -> None:
    try:
        with engine.connect() as conn:
            folder = read_settings(conn)["folder"]
        ids = _candidates(engine, direction)
        _move.update(total=len(ids), done=0, failed=0, errors=[], state="running")
        if direction == "to_folder":
            os.makedirs(folder, exist_ok=True)
        for image_id in ids:
            try:
                error = _move_one(engine, folder, image_id, direction)
            except Exception as exc:  # noqa: BLE001 - one bad attachment must not stop the others
                logger.exception("Moving attachment %s failed", image_id)
                error = f"{type(exc).__name__}: {exc}"
            if error:
                _move["failed"] += 1
                if len(_move["errors"]) < 20:
                    _move["errors"].append({"id": image_id, "error": error})
            else:
                _move["done"] += 1
        _move.update(state="done" if not _move["failed"] else "done_with_errors", finished_at=datetime.now().isoformat(timespec="seconds"))
    except Exception as exc:  # noqa: BLE001
        logger.exception("Attachment move failed")
        _move.update(state="failed", error=f"{type(exc).__name__}: {exc}", finished_at=datetime.now().isoformat(timespec="seconds"))
    finally:
        _move_lock.release()


def start_move(engine: Engine, direction: str, background: bool = True) -> Dict[str, Any]:
    """Back up the database, then move attachments in the background (or inline for tests). Raises ``ValueError`` when busy or unsafe."""
    if direction not in ("to_folder", "to_database"):
        raise ValueError("direction must be 'to_folder' or 'to_database'")
    if not _move_lock.acquire(blocking=False):
        raise ValueError("a move is already running")
    try:
        with engine.connect() as conn:
            folder = read_settings(conn)["folder"]
        if direction == "to_folder":
            os.makedirs(folder, exist_ok=True)
        _move.clear()
        _move.update(state="backing_up", direction=direction, started_at=datetime.now().isoformat(timespec="seconds"), total=0, done=0, failed=0, errors=[])
        _move["backup"] = _db_free_backup(engine)
    except Exception as exc:  # noqa: BLE001 - nothing moved
        _move.update(state="failed", error=f"Backup before moving failed, nothing was moved: {exc}")
        _move_lock.release()
        raise ValueError(_move["error"]) from exc
    from app import database as _database

    # The move runs on the background engine (long busy timeout) so it never fails a request and queues behind them.
    worker_engine = _database.background_engine if engine is _database.engine else engine
    if background:
        threading.Thread(target=_run_move, args=(worker_engine, direction), daemon=True, name="attachment-move").start()
    else:
        _run_move(worker_engine, direction)
    return move_state()


# ------------------------------------------------------------------ backups of the folder

def archive_files_folder(engine: Engine, dest: str) -> Optional[str]:
    """Zip (stored, no compression) every file in the attachment folder to ``dest``; None when the folder is empty."""
    import zipfile

    with engine.connect() as conn:
        folder = read_settings(conn)["folder"]
    if not os.path.isdir(folder):
        return None
    entries = []
    for dirpath, _dirs, names in os.walk(folder):
        for name in names:
            if name.endswith(".tmp") or name.startswith(".write-test-"):
                continue
            full = os.path.join(dirpath, name)
            entries.append((full, os.path.relpath(full, folder).replace(os.sep, "/")))
    if not entries:
        return None
    os.makedirs(os.path.dirname(os.path.abspath(dest)), exist_ok=True)
    tmp = f"{dest}.{os.getpid()}.tmp"
    try:
        with zipfile.ZipFile(tmp, "w", zipfile.ZIP_STORED) as archive:
            for full, rel in entries:
                try:
                    archive.write(full, rel)
                except FileNotFoundError:
                    continue  # deleted while archiving
        os.replace(tmp, dest)
    finally:
        try:
            os.remove(tmp)
        except FileNotFoundError:
            pass
    return dest


def restore_files_archive(archive: str, folder: str) -> Dict[str, int]:
    """Extract a files archive into ``folder``: add missing files, keep existing ones of the same size. Never deletes."""
    import zipfile

    added = skipped = 0
    with zipfile.ZipFile(archive) as zf:
        for info in zf.infolist():
            if info.is_dir():
                continue
            target = safe_path(folder, info.filename)
            if os.path.isfile(target) and os.path.getsize(target) == info.file_size:
                skipped += 1
                continue
            write_file(folder, info.filename, zf.read(info))
            added += 1
    return {"added": added, "skipped": skipped}

