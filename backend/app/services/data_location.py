"""Where the data lives: the choice made at the first start
==========================================================

A new Bublex asks where to keep the database and whether (and where) to make backups. The answer is applied while the
app runs, without a restart:

1. the empty database of this start is copied into the chosen folder (settings made so far travel with it), or the
   Bublex database that is already in that folder is opened;
2. ``config.set_data_dir`` and ``database.use_database`` point the app at it, and ``init_db`` brings it up to date;
3. the folder is written to the data-location file, which ``config.py`` reads at every later start.

Any failure puts the previous folder back. The empty database in the default folder stays where it is; nothing is
deleted. Only an **empty** installation is asked. A filled one is moved with ``data_move.py`` (Settings, Admin), which
also takes the search index, attachments and backups along.

The folder is fixed when it comes from the environment (``BUBLEX_DATA_DIR``, ``DATABASE_URL``, ``MILVUS_DATA_PATH``) or
in a container, where only the mounted volume survives. The backup choice is offered there too.

When the data-location file names a folder that is not there (``config.DATA_LOCATION_MISSING``, for example a drive that
is not connected), the app answers only the setup routes until the folder is back or another one is chosen.

Used by:
    - app/api/setup.py: GET /api/setup, POST /api/setup, /setup/check, /setup/retry
"""
import json
import logging
import os
import shutil
from datetime import datetime
from pathlib import Path
from typing import Any, Callable, Dict, Optional

from app import config, container
from app.db_backup import BackupError, backup_sqlite, resolve_sqlite_path, verify_sqlite
from app.services import restore_service

logger = logging.getLogger(__name__)

DONE_FILE = "setup-done.json"  # in the data folder, so every browser and the Mac app agree that the question was answered
FOLDER_NAME = "Bublex"
SYNC_FOLDERS = {
    "mobile documents": "iCloud Drive", "cloudstorage": "a cloud storage folder", "dropbox": "Dropbox",
    "onedrive": "OneDrive", "google drive": "Google Drive", "box": "Box", "box sync": "Box", "nextcloud": "Nextcloud",
}


class SetupError(ValueError):
    """The choice cannot be used. Nothing was changed."""


class SetupConflict(SetupError):
    """The installation has data already, or the folder holds a database and the caller did not say to use it."""


def inside(path: Path, folder: Path) -> bool:
    try:
        path.resolve().relative_to(folder.resolve())
        return True
    except (ValueError, OSError):
        return False


def database_in(folder: Path) -> Path:
    return Path(folder) / "structured" / "notes.db"


def fixed_by() -> Optional[str]:
    """Why the folder cannot be chosen here: ``container``, ``environment`` or None (it can)."""
    if container.in_container():
        return "container"
    if config.DATA_DIR_SOURCE == "environment" or os.getenv("DATABASE_URL") or os.getenv("MILVUS_DATA_PATH"):
        return "environment"
    return None


def is_empty() -> bool:
    from app.api.starter import is_empty_installation

    return is_empty_installation(restore_service.table_counts(resolve_sqlite_path()))


def target_folder(chosen: str) -> Path:
    """The folder that will hold the data. A folder with other things in it (Documents, an external drive) gets a
    ``Bublex`` folder of its own; an empty folder, a new one or one with a Bublex database is used as it is."""
    text = (chosen or "").strip()
    if not text:
        raise SetupError("Choose a folder for your data.")
    folder = Path(os.path.expanduser(text))
    if not folder.is_absolute():
        raise SetupError("Enter the full path of the folder, starting with /.")
    folder = Path(os.path.normpath(folder))
    if folder in (config.DATA_DIR, config.DEFAULT_DATA_DIR) or database_in(folder).is_file():
        return folder
    if folder.name.lower() == FOLDER_NAME.lower() or not folder.exists():
        return folder
    try:
        used = any(entry.name != ".DS_Store" for entry in folder.iterdir())
    except OSError:
        used = True
    return folder / FOLDER_NAME if used else folder


def _existing_database(folder: Path) -> Optional[Dict[str, Any]]:
    path = database_in(folder)
    if not path.is_file():
        return None
    counts = restore_service.table_counts(str(path))
    if counts["notes"] is None or counts["accounts"] is None:
        raise SetupError(f"{path} is not a Bublex database. Choose another folder.")
    return {"path": str(path), "notes": counts["notes"], "accounts": counts["accounts"],
            "modified_at": datetime.fromtimestamp(path.stat().st_mtime).isoformat(timespec="seconds")}


def nearest_existing(folder: Path) -> Path:
    while not folder.exists() and folder != folder.parent:
        folder = folder.parent
    return folder


def _folder_error(folder: Path) -> Optional[str]:
    """Why nothing can be written there, without creating anything."""
    if folder.exists() and not folder.is_dir():
        return f"{folder} is a file, not a folder."
    parent = nearest_existing(folder)
    if not parent.is_dir() or not os.access(parent, os.W_OK | os.X_OK):
        return f"Bublex may not write to {parent}. Choose another folder."
    return None


def _icloud_home_folder(folder: Path) -> bool:
    """In Documents or Desktop while macOS keeps both in iCloud (they then also exist in the iCloud Drive folder)."""
    home = Path.home()
    try:
        return any(inside(folder, home / name) and (home / "Library/Mobile Documents/com~apple~CloudDocs" / name).exists()
                   for name in ("Documents", "Desktop"))
    except OSError:  # macOS does not let us look
        return False


def _sync_warning(folder: Path) -> Optional[str]:
    if _icloud_home_folder(folder):
        return _synced_by("iCloud Drive")
    for part in folder.parts:
        name = part.lower()
        hit = SYNC_FOLDERS.get(name) or next((v for k, v in SYNC_FOLDERS.items() if k != "box" and name.startswith(k)), None)
        if hit:
            return _synced_by(hit)
    return None


def _synced_by(service: str) -> str:
    return (f"This folder is synced by {service}. Syncing a database while it is in use can damage it. "
            "Keep the database on this computer and put the backups into the synced folder instead.")


def check_data_folder(chosen: str) -> Dict[str, Any]:
    """What would happen with this folder. Changes nothing."""
    out: Dict[str, Any] = {"folder": None, "database": None, "existing": None, "error": None, "warning": None, "free_bytes": None,
                           "browse_from": None}
    try:
        folder = target_folder(chosen)
        out["folder"], out["database"] = str(folder), str(database_in(folder))
        out["browse_from"] = str(nearest_existing(folder))
        if folder not in (config.DATA_DIR, config.DEFAULT_DATA_DIR) and inside(folder, Path(config.BASE_DIR)):
            raise SetupError("This folder belongs to the Bublex program and can be replaced by an update. Choose another folder.")
        problem = _folder_error(folder)
        if problem:
            raise SetupError(problem)
        if folder != config.DATA_DIR:
            out["existing"] = _existing_database(folder)
        out["free_bytes"] = shutil.disk_usage(nearest_existing(folder)).free
        out["warning"] = _sync_warning(folder)
    except SetupError as exc:
        out["error"] = str(exc)
    except OSError as exc:
        out["error"] = f"The folder cannot be used: {exc.strerror or exc}"
    return out


def check_backup_folder(chosen: str) -> Dict[str, Any]:
    out: Dict[str, Any] = {"folder": None, "error": None, "browse_from": None}
    text = (chosen or "").strip()
    folder = Path(os.path.expanduser(text))
    if not text:
        out["error"] = "Choose a folder for the backups."
    elif not folder.is_absolute():
        out["error"] = "Enter the full path of the folder, starting with /."
    else:
        folder = Path(os.path.normpath(folder))
        out["folder"] = str(folder)
        try:
            out["browse_from"] = str(nearest_existing(folder))
            out["error"] = container.backup_dir_problem(str(folder)) or _folder_error(folder)
        except OSError as exc:
            out["error"] = f"The folder cannot be used: {exc.strerror or exc}"
    return out


def status() -> Dict[str, Any]:
    from app.database import SessionLocal
    from app.models.backup_settings import BackupSettings
    from app.services.backup_schedule import backup_time
    from app.services.backup_service import resolve_backup_dir

    missing = config.DATA_LOCATION_MISSING
    empty = is_empty()
    with SessionLocal() as db:
        row = db.query(BackupSettings).filter(BackupSettings.id == 1).first()
        enabled = bool(row.backup_enabled) if row else True
        folder = row.backup_directory if row and row.backup_directory else config.BACKUP_DIR
        retention = row.retention_days if row else config.BACKUP_RETENTION_DAYS
        time = backup_time(row.backup_time if row else None)
    done = (Path(config.DATA_DIR) / DONE_FILE).is_file()
    return {
        "needed": bool(missing) or (empty and not done),
        "missing_folder": str(missing) if missing else None,
        "data": {"folder": str(config.DATA_DIR), "database": resolve_sqlite_path(),
                 "default_folder": str(config.DEFAULT_DATA_DIR), "source": config.DATA_DIR_SOURCE, "fixed_by": fixed_by()},
        "backups": {"enabled": enabled, "folder": resolve_backup_dir(folder), "time": time,
                    "retention_days": retention, "follows_data_folder": not os.getenv("BACKUP_DIR")},
    }


def _write_location(folder: Path) -> None:
    """Remember the folder for the next start; the default folder needs no file."""
    target = config.DATA_LOCATION_FILE
    if folder == config.DEFAULT_DATA_DIR:
        target.unlink(missing_ok=True)
        return
    target.parent.mkdir(parents=True, exist_ok=True)
    tmp = target.with_name(f"{target.name}.{os.getpid()}.tmp")
    tmp.write_text(f"{folder}\n", encoding="utf-8")
    os.replace(tmp, target)


def _close_vector_store() -> None:
    try:
        from app.services.milvus_service import close_clients

        close_clients()
    except Exception as exc:  # noqa: BLE001 - search by meaning is optional
        logger.debug("Closing the vector store failed: %s", exc)


def _open(folder: Path, source: str) -> None:
    from app import database

    config.set_data_dir(folder, source)
    path = Path(resolve_sqlite_path())
    path.parent.mkdir(parents=True, exist_ok=True)
    database.use_database(config.DATABASE_URL)


def switch(folder: Path, fill: Optional[Callable[[], None]] = None, undo: Optional[Callable[[], None]] = None) -> None:
    """Point the running app at ``folder``; on any error the previous folder is back in use.

    ``fill`` puts the data there once the search index is closed, ``undo`` takes it away again after an error.
    The caller holds ``restore_service.database_swap()``."""
    from app.database import init_db
    from app.services import vector_store

    before = (Path(config.DATA_DIR), config.DATA_DIR_SOURCE, config.DATA_LOCATION_MISSING)
    old_location = config.read_data_location()
    target = database_in(folder)
    _close_vector_store()
    try:
        if fill:
            fill()
        _open(folder, "default" if folder == config.DEFAULT_DATA_DIR else "data_location_file")
        init_db()
        verify_sqlite(str(target), min_tables={"accounts", "notes"})
        _write_location(folder)
        config.DATA_LOCATION_MISSING = None
    except Exception as exc:  # noqa: BLE001 - whatever failed, the app must keep a working database
        logger.error("Could not use %s as the data folder; staying with %s", folder, before[0], exc_info=True)
        _open(before[0], before[1])
        config.DATA_LOCATION_MISSING = before[2]
        if old_location is not None:
            _write_location(old_location)
        else:
            config.DATA_LOCATION_FILE.unlink(missing_ok=True)
        if undo:
            undo()
        vector_store.start()
        raise SetupError(f"The folder {folder} could not be used, so nothing was changed: {exc}") from exc
    vector_store.start()  # opens the search index of the new folder in the background
    logger.info("Data folder is now %s", folder)


def _use_with_current_database(folder: Path) -> None:
    """First start: the (empty) database of this start goes along, unless the folder has one."""
    current, target = resolve_sqlite_path(), database_in(folder)
    copy = not target.exists()
    with restore_service.database_swap():
        switch(folder, fill=(lambda: backup_sqlite(current, str(target))) if copy else None,
               undo=(lambda: target.unlink(missing_ok=True)) if copy else None)


def save_backup_folder(folder: str) -> None:
    from app.api.backup_settings import _settings_row
    from app.database import SessionLocal

    with SessionLocal() as db:
        _settings_row(db).backup_directory = folder
        db.commit()


def save_backup_choice(enabled: bool, folder: str) -> None:
    from app.api.backup_settings import _settings_row
    from app.database import SessionLocal

    with SessionLocal() as db:
        row = _settings_row(db)
        row.backup_enabled = enabled
        row.backup_directory = folder
        db.commit()


def mark_done() -> None:
    path = Path(config.DATA_DIR) / DONE_FILE
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps({"answered_at": datetime.now().isoformat(timespec="seconds")}) + "\n", encoding="utf-8")


def apply(data_folder: Optional[str], use_existing: bool, backup_enabled: bool, backup_folder: Optional[str]) -> Dict[str, Any]:
    """Use the chosen folders. ``data_folder`` None keeps the current one, ``backup_folder`` None means ``backups`` in the data folder.

    A database that is already in the folder keeps its own backup settings."""
    missing = config.DATA_LOCATION_MISSING is not None
    if not missing and not is_empty():
        raise SetupConflict("This installation already has data, so its folder cannot be chosen here any more. Move it in Settings, Admin, Data storage.")

    current = Path(config.DATA_DIR)
    wanted = current
    existing = None
    if data_folder:
        checked = check_data_folder(data_folder)
        if checked["error"]:
            raise SetupError(checked["error"])
        wanted, existing = Path(checked["folder"]), checked["existing"]
    if wanted != current and fixed_by():
        raise SetupError("The data folder is set outside the app (environment variable or container volume) and cannot be changed here.")
    if existing and not use_existing:
        raise SetupConflict(f"There is already a Bublex database in {wanted}. Confirm that you want to use it, or choose another folder.")

    if backup_enabled and backup_folder:
        checked = check_backup_folder(backup_folder)
        if checked["error"]:
            raise SetupError(checked["error"])
        backup_folder = checked["folder"]

    if wanted != current:
        try:
            wanted.mkdir(parents=True, exist_ok=True)
        except OSError as exc:
            raise SetupError(f"The folder {wanted} cannot be created: {exc.strerror or exc}") from exc
        problem = container.storage_problem(database_in(wanted).parent)
        if problem:
            raise SetupError(problem)
        if missing:
            with restore_service.database_swap():
                switch(wanted)
        else:
            _use_with_current_database(wanted)
    elif missing:  # stay in the default folder from now on
        config.DATA_LOCATION_FILE.unlink(missing_ok=True)
        config.DATA_LOCATION_MISSING = None

    if existing is None and is_empty():
        save_backup_choice(backup_enabled, backup_folder or config.BACKUP_DIR)
    mark_done()
    return status()


def retry_missing() -> bool:
    """The missing folder may be back (the drive was connected): use it again."""
    folder = config.DATA_LOCATION_MISSING
    if folder is None:
        return True
    if not Path(folder).is_dir():
        return False
    with restore_service.database_swap():
        switch(Path(folder))
    return True
