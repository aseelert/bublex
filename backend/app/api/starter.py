"""
Starter Databases API
=====================

A ready-made database for a new installation. They are loaded with the existing restore
machinery (verify, safety copy, atomic swap, migrations, re-index), so an older template is
brought up to the current schema like an older backup.

* ``example`` - three made-up accounts with a few people, customer contacts, notes (lineage, links,
                 blockers, tags), activities, opportunities and Box / Mural links. Fictional only.

A template can be loaded only into an **empty** installation (no account, note, activity, contact, colleague,
opportunity, goal, cluster, LinkedIn contact, product or saved view). It never replaces data. Restore must be switched on
(feature flag ``backup_restore``); this is not available through MCP on purpose.

Endpoints:
    GET  /api/starter                - ``is_empty`` and the templates with their row counts.
    POST /api/starter/{id}/load      - Body ``{"confirm": true, "passphrase": "..."}`` (the passphrase only for a
                                       protected template, none ships today; ``400`` when it is missing or wrong, nothing is changed). ``409`` when the installation is not
                                       empty, ``404`` for an unknown template, ``403`` when restore is off.

    POST /api/starter/restore-backup - Body ``{"filename": "notes_YYYY-MM-DD.db[.enc]", "source": "backup", "confirm": true, "passphrase": "..."}``:
                                       restore a backup found in the backup folder (first start, "Restore an existing database").
    POST /api/starter/restore-upload - Multipart form ``file`` (a backup chosen on disk), ``confirm=true``, optional ``passphrase``.
                                       The upload is limited to ``RESTORE_UPLOAD_MAX_MB`` (default 4096, ``413``), is streamed to a
                                       private temporary file that is always removed, and is verified like any restore (``400`` and
                                       nothing changed for a file that is not a Bublex database, a damaged one, an encrypted one
                                       without or with a wrong passphrase). Both restore endpoints give ``409`` unless the installation is
                                       empty, ``403`` when restore is off. The passphrase is never logged or returned.

The files live in ``backend/app/starter/`` and are rebuilt with ``scripts/demo/build_starter_dbs.sh``.

Related Files:
    - app/services/restore_service.py: the swap
    - scripts/demo/build_starter_dbs.sh: builds the templates
    - frontend/src/components/common/StarterDataDialog.tsx
"""
import json
import logging
import os
import shutil
import tempfile
import time
import sqlite3
from datetime import date
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

from fastapi import APIRouter, Depends, File, Form, HTTPException, UploadFile
from pydantic import BaseModel
from sqlalchemy.orm import Session

from app.backup_crypto import is_encrypted_file
from app.database import get_db
from app.db_backup import BackupError, UnreadableBackupError, resolve_sqlite_path
from app.features import is_enabled
from app import config
from app.services import backup_service, restore_service

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/starter")

STARTER_DIR = Path(__file__).resolve().parent.parent / "starter"

TEMPLATES: Dict[str, Dict[str, str]] = {
    "example": {
        "name": "Example",
        "description": "Made-up data that shows the functions: accounts, people, customer contacts, notes with follow-ups, links and blockers, activities, opportunities and Box / Mural links.",
    },
}


class LoadRequest(BaseModel):
    confirm: bool = False
    passphrase: Optional[str] = None  # only for a protected template; plain str so an error never echoes it


def _path(template_id: str) -> Path:
    """The template file: the encrypted ``<id>.db.enc`` when it exists, else the plain ``<id>.db``."""
    encrypted = STARTER_DIR / f"{template_id}.db.enc"
    return encrypted if encrypted.exists() else STARTER_DIR / f"{template_id}.db"


def meta_counts(template_id: str) -> Optional[Dict[str, Any]]:
    """Row counts recorded at build time (``meta.json``); a protected file cannot be opened to count them."""
    try:
        return json.loads((STARTER_DIR / "meta.json").read_text(encoding="utf-8")).get(template_id, {}).get("counts")
    except (OSError, ValueError):
        return None


def built_on(template_id: str) -> Optional[date]:
    """The day the template's relative dates were created (``starter/meta.json``), if recorded."""
    try:
        value = json.loads((STARTER_DIR / "meta.json").read_text(encoding="utf-8")).get(template_id, {}).get("built_on")
        return date.fromisoformat(value) if value else None
    except (OSError, ValueError):
        return None


# (table, column): dates that are relative to "today" in the Example data
_SHIFTED_DATES = (("notes", "due_date"), ("action_items", "due_date"), ("recurring_action_items", "next_generation_date"), ("opportunities", "last_checked"))


def _datetime_columns(conn: sqlite3.Connection) -> List[Tuple[str, str]]:
    """Every DATETIME / TIMESTAMP column of the user tables (not the migration bookkeeping)."""
    out: List[Tuple[str, str]] = []
    tables = [r[0] for r in conn.execute("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'")]
    for table in tables:
        if table in ("schema_migrations", "alembic_version"):
            continue
        for _cid, name, col_type, *_rest in conn.execute(f'PRAGMA table_info("{table}")'):
            t = (col_type or "").upper()
            if "DATETIME" in t or "TIMESTAMP" in t:
                out.append((table, name))
    return out


def shift_dates(live_path: str, days: int) -> int:
    """Move the relative dates of freshly loaded example data forward by ``days`` so overdue / due-today / upcoming look as built."""
    if days == 0:
        return 0
    conn = sqlite3.connect(live_path, timeout=30)
    try:
        for table, column in _SHIFTED_DATES:
            conn.execute(f"UPDATE {table} SET {column} = date({column}, ?) WHERE {column} IS NOT NULL", (f"{days:+d} days",))
        # A monthly example keeps the day of its first date, or it would jump back to another day afterwards
        conn.execute("UPDATE recurring_action_items SET recurrence_day = CAST(strftime('%d', next_generation_date) AS INTEGER) WHERE recurrence_day IS NOT NULL")
        # Timestamps (created, updated, completed, archived ...) move by the same amount, so "quiet for N days",
        # "since last visit" and the week in review look the same on any day the example is loaded.
        for table, column in _datetime_columns(conn):
            conn.execute(
                f'UPDATE "{table}" SET "{column}" = datetime("{column}", ?) '
                f'WHERE "{column}" IS NOT NULL AND datetime("{column}") IS NOT NULL',
                (f"{days:+d} days",),
            )
        conn.commit()
    finally:
        conn.close()
    return days


def is_empty_installation(counts: Dict[str, Any]) -> bool:
    """Nothing the user made: every counted table (``restore_service.table_counts``) is there and has no row.

    A new database has none of them, not even an account. A table that could not be counted (``None``) means "not
    empty", because loading replaces the whole database."""
    return bool(counts) and all(count == 0 for count in counts.values())


def database_is_empty(db_path: str) -> bool:
    """``is_empty_installation`` for a database file; templates, roles and prompts of the user's own count too."""
    return is_empty_installation(restore_service.table_counts(db_path)) and not restore_service.has_own_texts(db_path)


@router.get("")
def list_starters(db: Session = Depends(get_db)):
    """Is this installation empty, and which starter databases are available."""
    templates: List[Dict[str, Any]] = []
    for template_id, meta in TEMPLATES.items():
        path = _path(template_id)
        if not path.exists():
            continue
        protected = is_encrypted_file(str(path))
        counts = (meta_counts(template_id) or {}) if protected else restore_service.table_counts(str(path))
        templates.append({"id": template_id, **meta, "counts": counts, "size_bytes": path.stat().st_size, "encrypted": protected})
    return {"is_empty": database_is_empty(resolve_sqlite_path()), "restore_enabled": is_enabled(db, "backup_restore"), "templates": templates}


@router.post("/{template_id}/load")
def load_starter(template_id: str, request: LoadRequest, db: Session = Depends(get_db)):
    """Load a starter database into an empty installation (restore with a safety copy)."""
    if template_id not in TEMPLATES or not _path(template_id).exists():
        raise HTTPException(status_code=404, detail="Unknown starter database")
    if not is_enabled(db, "backup_restore"):
        raise HTTPException(status_code=403, detail="Restore is switched off (Settings, Admin, Features).")
    if not request.confirm:
        raise HTTPException(status_code=400, detail="Send confirm=true to load the starter database")
    protected = is_encrypted_file(str(_path(template_id)))
    if protected and not request.passphrase:
        raise HTTPException(status_code=400, detail="This starter database is password protected. Enter the password you were given.")
    live_path = resolve_sqlite_path()
    if not database_is_empty(live_path):
        raise HTTPException(status_code=409, detail="This installation already has data. A starter database is only loaded into an empty one.")
    from app.database import engine

    db.close()
    try:
        report = restore_service.restore_backup(str(_path(template_id)), live_path, engine, passphrase=request.passphrase if protected else None)
    except restore_service.RestoreFailed as exc:
        logger.error("Loading starter %s failed: %s", template_id, exc)
        raise HTTPException(status_code=500, detail=restore_service.public_message(exc))
    except BackupError as exc:
        if protected:
            time.sleep(1)  # slows down guessing through the API; the message never contains the password
            raise HTTPException(status_code=400, detail="Nothing was changed: the password is wrong, or the file is damaged.")
        raise HTTPException(status_code=400, detail=f"Nothing was changed: {restore_service.public_message(exc)}")
    shifted = shift_dates(live_path, (date.today() - built_on(template_id)).days) if built_on(template_id) else 0
    _mark_starter_notes(engine)
    return {"loaded": template_id, "dates_shifted_days": shifted, "report": report}


def _mark_starter_notes(engine) -> None:
    """The notes of a starter database are example data: they do not use up the free note limit (app/sponsor.py).
    Only for a template shipped with Bublex; a restored backup keeps the numbers it carries."""
    from app import sponsor

    with engine.begin() as conn:
        sponsor.set_allowance(conn, sponsor.STARTER, sponsor.count_notes(conn))
        sponsor.set_allowance(conn, sponsor.GRANDFATHERED, 0)


# ---- First start: restore an existing database (same guards as a starter: empty installation only) ----

READ_CHUNK = 1024 * 1024


class RestoreBackupRequest(BaseModel):
    filename: str
    source: str = "backup"
    confirm: bool = False
    passphrase: Optional[str] = None  # plain str so an error never echoes it


def _guard_empty_restore(db: Session, confirm: bool) -> str:
    """Flag on, confirmed and the installation empty. Returns the live database path."""
    if not is_enabled(db, "backup_restore"):
        raise HTTPException(status_code=403, detail="Restore is switched off (Settings, Admin, Features).")
    if not confirm:
        raise HTTPException(status_code=400, detail="Send confirm=true to restore the database")
    live_path = resolve_sqlite_path()
    if not database_is_empty(live_path):
        raise HTTPException(status_code=409, detail="This installation already has data. Restoring from the first-start window is only possible into an empty one (use Settings, Backup for the rest).")
    return live_path


def _run_restore(db: Session, path: str, live_path: str, passphrase: Optional[str], name: str):
    """``name``: what the user calls the file; messages never show the path on the server."""
    from app.database import engine

    encrypted = is_encrypted_file(path)
    if encrypted and not passphrase:
        raise HTTPException(status_code=400, detail="this backup is encrypted: a passphrase is required")
    db.close()
    try:
        return restore_service.restore_backup(path, live_path, engine, passphrase=passphrase if encrypted else None)
    except restore_service.RestoreFailed as exc:
        logger.error("First-start restore failed: %s", exc)
        raise HTTPException(status_code=500, detail=restore_service.public_message(exc, path))
    except BackupError as exc:
        if encrypted:
            time.sleep(1)  # slows down guessing; the message never contains the passphrase
            raise HTTPException(status_code=400, detail="Nothing was changed: the passphrase is wrong, or the file is damaged.")
        if isinstance(exc, UnreadableBackupError):
            logger.warning("First-start restore refused: %s", exc)
            raise HTTPException(status_code=400, detail=f"Nothing was changed: \u201c{name}\u201d is not a Bublex backup, or it is damaged.")
        raise HTTPException(status_code=400, detail=f"Nothing was changed: {restore_service.public_message(exc, path)}")


@router.post("/restore-backup")
def restore_listed_backup(request: RestoreBackupRequest, db: Session = Depends(get_db)):
    """Restore a backup from the backup folder into an empty installation."""
    live_path = _guard_empty_restore(db, request.confirm)
    from app.api.backup_settings import _backup_context

    _, backup_dir, _ = _backup_context(db)
    try:
        path = backup_service.resolve_backup_file(request.filename, request.source, backup_dir, live_path)
    except FileNotFoundError:
        raise HTTPException(status_code=404, detail="Backup file not found")
    except BackupError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    return _run_restore(db, path, live_path, request.passphrase, request.filename)


@router.post("/restore-upload")
def restore_uploaded_backup(
    file: UploadFile = File(...),
    confirm: bool = Form(False),
    passphrase: Optional[str] = Form(None),
    db: Session = Depends(get_db),
):
    """Restore a backup file chosen on disk into an empty installation."""
    live_path = _guard_empty_restore(db, confirm)
    limit = config.RESTORE_UPLOAD_MAX_MB * 1024 * 1024
    workdir = tempfile.mkdtemp(prefix="bublex-upload-")
    try:
        os.chmod(workdir, 0o700)
        target = os.path.join(workdir, "upload.bin")  # the client's file name is never used on disk
        size = 0
        with open(target, "wb") as out:
            while True:
                block = file.file.read(READ_CHUNK)
                if not block:
                    break
                size += len(block)
                if size > limit:
                    raise HTTPException(status_code=413, detail=f"The file is larger than the limit of {config.RESTORE_UPLOAD_MAX_MB} MB (RESTORE_UPLOAD_MAX_MB).")
                out.write(block)
        if not size:
            raise HTTPException(status_code=400, detail="The file is empty.")
        return _run_restore(db, target, live_path, passphrase, file.filename or "The file")
    finally:
        shutil.rmtree(workdir, ignore_errors=True)
