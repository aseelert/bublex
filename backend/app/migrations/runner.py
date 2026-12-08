"""
Migration runner
================

Applies pending migrations in order and records every attempt in the
``schema_migrations`` table (id, status, timestamp, duration, backend version,
git commit, checksum, error). A failed migration is recorded and stops the run;
the app keeps starting so the failure can be diagnosed in Settings → Admin and
retried with ``POST /api/admin/migrations/run`` once fixed.

Before the first pending migration is applied to an existing SQLite database, the
database is snapshotted (sqlite3 online backup, verified) to
``<db dir>/migration-backups/`` (``<db>.pre-migration-<first pending id>-<timestamp>.db``) so a failed upgrade can be rolled back by restoring
that copy.

Scripts run with SQLite foreign-key enforcement switched off (the app itself runs with
it on, see ``app.database.enable_sqlite_foreign_keys``); a script that could leave
dangling references must repair them itself, as ``0012_orphan_cleanup`` does.
"""
import hashlib
import inspect
import json
import logging
import shutil
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional

from sqlalchemy import inspect as sa_inspect, text
from sqlalchemy.engine import Engine

from app.database import begin_without_foreign_keys
from app.db_backup import BackupError, backup_sqlite
from app.migrations.base import Migration
from app.migrations.registry import MIGRATIONS
from app.version import version_info

logger = logging.getLogger(__name__)

STATUS_APPLIED = "applied"
STATUS_FAILED = "failed"

_CREATE_HISTORY = """
CREATE TABLE IF NOT EXISTS schema_migrations (
    id VARCHAR(100) PRIMARY KEY,
    description VARCHAR(500),
    status VARCHAR(20) NOT NULL,
    applied_at DATETIME,
    duration_ms INTEGER,
    backend_version VARCHAR(50),
    git_commit VARCHAR(50),
    git_branch VARCHAR(200),
    checksum VARCHAR(64),
    error TEXT
)
"""


def migration_checksum(migration: Migration) -> str:
    """Fingerprint of the script source, to detect edits after it was applied."""
    try:
        source = inspect.getsource(inspect.getmodule(migration.up))
    except (OSError, TypeError):
        source = migration.id + migration.description
    return hashlib.sha256(source.encode("utf-8")).hexdigest()[:16]


def _ensure_history_table(engine: Engine) -> None:
    with engine.begin() as conn:
        conn.execute(text(_CREATE_HISTORY))


def _history(engine: Engine) -> Dict[str, Dict[str, Any]]:
    with engine.connect() as conn:
        rows = conn.execute(text("SELECT * FROM schema_migrations")).mappings().all()
    return {row["id"]: dict(row) for row in rows}


def _sqlite_file(engine: Engine) -> Optional[Path]:
    url = engine.url
    if url.get_backend_name() != "sqlite" or not url.database or url.database == ":memory:":
        return None
    path = Path(url.database)
    return path if path.exists() else None


def _has_user_data(engine: Engine) -> bool:
    """True when the database holds user rows (an empty fresh install needs no backup)."""
    tables = set(sa_inspect(engine).get_table_names())
    with engine.connect() as conn:
        return any(
            conn.execute(text(f"SELECT 1 FROM {table} LIMIT 1")).first() is not None
            for table in ("accounts", "notes", "persons", "action_items")
            if table in tables
        )


_last_backup: Dict[str, Any] = {}


def _state_file(engine: Engine) -> Optional[Path]:
    db_file = _sqlite_file(engine)
    return db_file.with_name(f"{db_file.stem}.migration-backup-state.json") if db_file else None


def last_backup_state(engine: Optional[Engine] = None) -> Dict[str, Any]:
    """What the backup before the last migration run did: ``{status: ok|failed|skipped, path, error, migration_id, at}``.

    Kept in memory and in ``<db>.migration-backup-state.json`` next to the database so Settings, Admin and the Today digest still
    show it after an auto-reload. ``{}`` when no migration ever ran in this data folder.
    """
    if _last_backup:
        return dict(_last_backup)
    path = _state_file(engine) if engine is not None else None
    if path is not None and path.is_file():
        try:
            return json.loads(path.read_text("utf-8"))
        except (OSError, ValueError):
            return {}
    return {}


def _remember_backup(engine: Engine, state: Dict[str, Any]) -> None:
    _last_backup.clear()
    _last_backup.update(state)
    path = _state_file(engine)
    if path is None:
        return
    try:
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(json.dumps(state), "utf-8")
    except OSError as exc:
        logger.warning("Could not save the migration backup state: %s", exc)


def _backup_before_migrating(engine: Engine, migration_id: str = "") -> Optional[str]:
    """Online backup (sqlite3 backup API, integrity-checked) of the live database before pending migrations run.

    Named ``<db>.pre-migration-<first pending id>-<YYYYmmdd-HHMMSS>.db`` in ``<db dir>/migration-backups/``. Never raises:
    a failure is logged loudly, remembered (``last_backup_state``) and shown in Settings, Admin and the Today digest,
    and the migrations still run (a database that cannot be backed up must still be able to start).
    """
    db_file = _sqlite_file(engine)
    if db_file is None or not _has_user_data(engine):
        return None
    stamp = datetime.now().strftime("%Y%m%d-%H%M%S")
    label = f"-{migration_id}" if migration_id else ""
    target = db_file.parent / "migration-backups" / f"{db_file.stem}.pre-migration{label}-{stamp}{db_file.suffix}"
    state: Dict[str, Any] = {"status": "ok", "path": str(target), "error": None, "migration_id": migration_id or None,
                             "at": datetime.now().strftime("%Y-%m-%dT%H:%M:%S")}
    try:
        target.parent.mkdir(parents=True, exist_ok=True)
        try:
            backup_sqlite(str(db_file), str(target))  # consistent, verified snapshot (never a torn copy)
        except BackupError as exc:
            # A database that already fails integrity_check must still start (the runner never crashes
            # startup) and still get a rollback copy, so fall back to a raw copy incl. any -wal/-shm.
            logger.warning("Verified snapshot before migrating failed (%s); keeping a raw copy instead", exc)
            for suffix in ("", "-wal", "-shm"):
                if Path(f"{db_file}{suffix}").exists():
                    shutil.copy2(f"{db_file}{suffix}", f"{target}{suffix}")
            state["status"] = "unverified"
            state["error"] = f"The snapshot could not be verified ({exc}); a raw copy was kept instead."
        logger.info("Database copied to %s before applying migrations", target)
    except Exception as exc:  # noqa: BLE001 - never block startup
        logger.error("BACKUP BEFORE MIGRATING FAILED: %s. The migrations run without a rollback copy; take a backup by hand.", exc, exc_info=True)
        state.update(status="failed", path=None, error=f"{type(exc).__name__}: {exc}")
        _remember_backup(engine, state)
        return None
    _remember_backup(engine, state)
    return str(target)


def _record(engine: Engine, migration: Migration, status: str, duration_ms: int, error: Optional[str]) -> None:
    info = version_info()
    with engine.begin() as conn:
        conn.execute(text("DELETE FROM schema_migrations WHERE id = :id"), {"id": migration.id})
        conn.execute(
            text(
                "INSERT INTO schema_migrations (id, description, status, applied_at, duration_ms, backend_version,"
                " git_commit, git_branch, checksum, error) VALUES (:id, :description, :status, :applied_at,"
                " :duration_ms, :backend_version, :git_commit, :git_branch, :checksum, :error)"
            ),
            {
                "id": migration.id,
                "description": migration.description,
                "status": status,
                "applied_at": datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M:%S"),
                "duration_ms": duration_ms,
                "backend_version": info["version"],
                "git_commit": info["git_commit"],
                "git_branch": info["git_branch"],
                "checksum": migration_checksum(migration),
                "error": error,
            },
        )


def run_migrations(engine: Engine, migrations: Optional[List[Migration]] = None) -> Dict[str, Any]:
    """Apply all pending migrations. Returns ``{"applied": [...], "failed": id|None, "backup": path|None}``."""
    migrations = MIGRATIONS if migrations is None else migrations
    _ensure_history_table(engine)
    history = _history(engine)
    pending = [m for m in migrations if history.get(m.id, {}).get("status") != STATUS_APPLIED]
    result: Dict[str, Any] = {"applied": [], "failed": None, "backup": None}
    if not pending:
        return result

    result["backup"] = _backup_before_migrating(engine, pending[0].id)
    for migration in pending:
        started = time.monotonic()
        try:
            if migration.transactional:
                # FK enforcement is off while a script runs (table rebuilds would otherwise
                # cascade into child tables); it is back on for the app afterwards.
                with begin_without_foreign_keys(engine) as conn:
                    migration.up(conn)
            else:
                migration.up(None)
        except Exception as exc:  # recorded, never crashes startup
            logger.exception("Migration %s failed", migration.id)
            _record(engine, migration, STATUS_FAILED, int((time.monotonic() - started) * 1000), f"{type(exc).__name__}: {exc}")
            result["failed"] = migration.id
            break
        _record(engine, migration, STATUS_APPLIED, int((time.monotonic() - started) * 1000), None)
        result["applied"].append(migration.id)
        logger.info("Applied migration %s", migration.id)
    return result


def migration_status(engine: Engine, migrations: Optional[List[Migration]] = None) -> Dict[str, Any]:
    """Audit view: expected vs applied migrations and an overall ``state``.

    state: ``ok`` everything applied and unchanged · ``pending`` scripts not yet
    applied · ``failed`` last attempt failed · ``drift`` an applied script's
    checksum changed · ``ahead`` the database has migrations this code does not
    know (older backend running against a newer database).
    """
    migrations = MIGRATIONS if migrations is None else migrations
    _ensure_history_table(engine)
    history = _history(engine)
    known = {m.id: m for m in migrations}

    entries: List[Dict[str, Any]] = []
    for m in migrations:
        row = history.get(m.id)
        expected_checksum = migration_checksum(m)
        if row is None:
            state = "pending"
        elif row["status"] == STATUS_FAILED:
            state = "failed"
        elif row["checksum"] != expected_checksum:
            state = "drift"
        else:
            state = "applied"
        entries.append({
            "id": m.id,
            "description": m.description,
            "state": state,
            "applied_at": row["applied_at"] if row else None,
            "duration_ms": row["duration_ms"] if row else None,
            "backend_version": row["backend_version"] if row else None,
            "git_commit": row["git_commit"] if row else None,
            "git_branch": row["git_branch"] if row else None,
            "checksum_applied": row["checksum"] if row else None,
            "checksum_expected": expected_checksum,
            "error": row["error"] if row else None,
        })
    unknown = [
        {"id": rid, "description": row["description"], "state": "unknown", "applied_at": row["applied_at"],
         "git_commit": row["git_commit"], "backend_version": row["backend_version"]}
        for rid, row in history.items() if rid not in known
    ]

    states = {e["state"] for e in entries}
    if unknown:
        overall = "ahead"
    elif "failed" in states:
        overall = "failed"
    elif "drift" in states:
        overall = "drift"
    elif "pending" in states:
        overall = "pending"
    else:
        overall = "ok"

    return {
        "state": overall,
        "expected_latest": migrations[-1].id if migrations else None,
        "applied_latest": next((e["id"] for e in reversed(entries) if e["state"] == "applied"), None),
        "migrations": entries,
        "unknown": unknown,
        "pre_migration_backup": last_backup_state(engine),
        "backend": version_info(),
    }
