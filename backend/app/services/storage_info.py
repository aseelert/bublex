"""Where does this Bublex keep its data, and can it use it? (storage info)

One read-only overview for the "which database am I on?" question before a migration, an update or a restore:

- ``data_folder``  the folder that holds the data, and where that choice came from
  (``BUBLEX_DATA_DIR``, set by ``scripts/bublex.sh`` from ``database/data-location``, or the default ``<project>/database``)
- ``database``     the live SQLite file: path, size, last change, readable/writable, migration state, note and account counts
- ``search_index`` the Milvus Lite file (``<MILVUS_DATA_PATH>/milvus_lite.db``) and how many notes are indexed;
  ``enabled`` / ``off_reason`` say whether search by meaning is on (#114; while off a notice says so)
- ``backups``      the backup folder from Settings, Backup: readable/writable, last backup
- ``code_folder``  the folder the backend runs from, version and commit

Nothing here changes data. ``reveal`` opens one of these known paths in Finder (macOS) and never an arbitrary path.

Used by:
    - app/api/admin.py: GET /api/admin/storage, POST /api/admin/storage/reveal
    - app/api/mcp_manage.py: bublex_get_storage_info (read-only, paths and states, never content)
"""
import os
import platform
import subprocess
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, Optional

from sqlalchemy import text
from sqlalchemy.orm import Session

from app import branding, config, version

REVEAL_TARGETS = ("data_folder", "database", "search_index", "backups", "code_folder")


def _iso(ts: Optional[float]) -> Optional[str]:
    return datetime.fromtimestamp(ts, timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ") if ts else None


def _probe(path: str, is_dir: bool) -> Dict[str, Any]:
    """exists / readable / writable / size / modified for a file or a folder, without raising."""
    p = Path(path)
    out: Dict[str, Any] = {"path": str(p), "exists": False, "readable": False, "writable": False,
                           "size_bytes": None, "modified_at": None, "error": None}
    try:
        exists = p.is_dir() if is_dir else p.is_file()
    except OSError as exc:
        out["error"] = exc.strerror or str(exc)
        return out
    out["exists"] = exists
    if not exists:
        # missing is writable when the nearest existing folder above it is: the app creates it on first use
        parent = p.parent
        while not parent.is_dir() and parent != parent.parent:
            parent = parent.parent
        out["writable"] = parent.is_dir() and os.access(parent, os.W_OK)
        return out
    try:
        if is_dir:
            os.listdir(p)  # macOS privacy blocks (Box, OneDrive, removable drives) fail here, not in os.access
        else:
            with open(p, "rb") as fh:
                fh.read(16)
        out["readable"] = True
    except OSError as exc:
        out["error"] = exc.strerror or str(exc)
    folder = p if is_dir else p.parent
    out["writable"] = out["readable"] and os.access(p, os.W_OK) and os.access(folder, os.W_OK)
    try:
        st = p.stat()
        out["modified_at"] = _iso(st.st_mtime)
        if not is_dir:
            out["size_bytes"] = st.st_size
            for extra in ("-wal", "-shm"):  # SQLite keeps recent writes next to the file
                side = Path(str(p) + extra)
                if side.is_file():
                    out["size_bytes"] += side.stat().st_size
    except OSError:
        pass
    return out


def _status(item: Dict[str, Any]) -> str:
    """ok | read_only | missing | blocked: one word for the UI dot."""
    if item.get("error") and not item.get("readable"):
        return "blocked"
    if not item.get("exists"):
        return "missing"
    if not item.get("writable"):
        return "read_only"
    return "ok"


def _inside(child: str, parent: str) -> bool:
    try:
        Path(child).resolve().relative_to(Path(parent).resolve())
        return True
    except (ValueError, OSError):
        return False


def _data_folder_source() -> str:
    if branding.env("DATA_DIR"):
        marker = Path(config.BASE_DIR) / "database" / "data-location"
        return "data_location_file" if marker.is_file() else "environment"
    return "default"


def paths(db: Session) -> Dict[str, str]:
    """The five known locations (also the only paths ``reveal`` opens)."""
    from app.db_backup import resolve_sqlite_path
    from app.models.backup_settings import BackupSettings
    from app.services.backup_service import resolve_backup_dir

    row = db.query(BackupSettings).filter(BackupSettings.id == 1).first()
    backup_setting = row.backup_directory if row and row.backup_directory else config.BACKUP_DIR
    return {
        "data_folder": str(config.DATA_DIR),
        "database": resolve_sqlite_path(),
        "search_index": str(Path(config.MILVUS_DATA_PATH) / "milvus_lite.db"),
        "backups": resolve_backup_dir(backup_setting),
        "code_folder": str(version._REPO_ROOT),
    }


def _count(db: Session, sql: str) -> Optional[int]:
    try:
        return int(db.execute(text(sql)).scalar() or 0)
    except Exception:  # noqa: BLE001 - an old or broken schema must not break the overview
        return None


def storage_info(db: Session) -> Dict[str, Any]:
    from app.database import engine
    from app.migrations import migration_status
    from app.models.backup_settings import BackupSettings

    where = paths(db)
    data_folder = {**_probe(where["data_folder"], True), "source": _data_folder_source()}

    database = _probe(where["database"], False)
    try:
        mig = migration_status(engine)
        database["migrations"] = {"state": mig.get("state"), "applied_latest": mig.get("applied_latest"),
                                  "expected_latest": mig.get("expected_latest")}
    except Exception as exc:  # noqa: BLE001
        database["migrations"] = {"state": "unknown", "applied_latest": None, "expected_latest": None, "error": str(exc)}
    database["notes"] = _count(db, "SELECT count(*) FROM notes WHERE deleted_at IS NULL")
    database["accounts"] = _count(db, "SELECT count(*) FROM accounts")
    database["journal_mode"] = None
    try:
        database["journal_mode"] = db.execute(text("PRAGMA journal_mode")).scalar()
    except Exception:  # noqa: BLE001
        pass

    search_index = _probe(where["search_index"], False)
    search_index["folder"] = str(Path(where["search_index"]).parent)
    search_index["indexed_notes"] = _count(db, "SELECT count(*) FROM notes WHERE deleted_at IS NULL AND embedding_status = 'indexed'")
    search_index["not_indexed_notes"] = _count(db, "SELECT count(*) FROM notes WHERE deleted_at IS NULL AND (embedding_status IS NULL OR embedding_status IN ('pending', 'failed'))")
    from app.services import vector_store

    store = vector_store.state()  # search by meaning off (#114): no index is kept, nothing "waits" or "failed"
    search_index["enabled"] = store["enabled"]
    search_index["off_reason"] = store["reason"]
    if not store["enabled"]:
        search_index["not_indexed_notes"] = None

    backups = _probe(where["backups"], True)
    row = db.query(BackupSettings).filter(BackupSettings.id == 1).first()
    backups["enabled"] = bool(row.backup_enabled) if row else True
    backups["encrypted"] = bool(getattr(row, "encrypt_backups", False)) if row else False
    last = getattr(row, "last_backup_at", None) if row else None
    backups["last_backup_at"] = last.strftime("%Y-%m-%dT%H:%M:%SZ") if last else None

    code_folder = {**_probe(where["code_folder"], True), **version.version_info()}

    for item in (data_folder, database, search_index, backups, code_folder):
        item["status"] = _status(item)
    database["in_data_folder"] = _inside(where["database"], where["data_folder"])
    search_index["in_data_folder"] = _inside(where["search_index"], where["data_folder"])
    backups["in_data_folder"] = _inside(where["backups"], where["data_folder"])

    problems = []
    if database["status"] != "ok":
        problems.append(f"Database: {database['status'].replace('_', ' ')}")
    if search_index["status"] not in ("ok", "missing") and search_index["enabled"]:
        problems.append(f"Search index: {search_index['status'].replace('_', ' ')}")
    if backups["status"] != "ok" and backups["status"] != "missing":
        problems.append(f"Backups: {backups['status'].replace('_', ' ')}")
    if database["migrations"].get("state") not in ("ok", "applied"):
        problems.append(f"Migrations: {database['migrations'].get('state')}")
    notices = []  # worth knowing, not a fault
    if not database["in_data_folder"]:
        notices.append("The database is outside the data folder (DATABASE_URL points elsewhere)")
    if not store["enabled"]:
        notices.append(store["message"])
    overall = "ok" if not problems else ("error" if database["status"] in ("blocked", "missing") else "warning")
    return {
        "overall": overall,
        "problems": problems,
        "notices": notices,
        "data_folder": data_folder,
        "database": database,
        "search_index": search_index,
        "backups": backups,
        "code_folder": code_folder,
        "can_reveal": platform.system() == "Darwin",
    }


class RevealError(ValueError):
    pass


def reveal(db: Session, target: str) -> str:
    """Show one known location in Finder (``open -R`` selects a file, ``open`` opens a folder). macOS only."""
    if target not in REVEAL_TARGETS:
        raise RevealError(f"Unknown location '{target}'. Use one of: {', '.join(REVEAL_TARGETS)}")
    if platform.system() != "Darwin":
        raise RevealError("Showing a folder works only on macOS. Copy the path instead.")
    path = Path(paths(db)[target])
    if path.is_file():
        cmd = ["open", "-R", str(path)]
    elif path.is_dir():
        cmd = ["open", str(path)]
    elif path.parent.is_dir():
        cmd = ["open", str(path.parent)]
    else:
        raise RevealError(f"{path} does not exist.")
    subprocess.run(cmd, check=False, timeout=10, stdin=subprocess.DEVNULL, capture_output=True)
    return str(path)
