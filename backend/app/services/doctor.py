"""Doctor: one read-only health check of this installation, and the restore verification.

``run_doctor(db)`` answers "is everything in order?" in one list of checks, each
``{id, label, status: ok|warning|error, detail}``, plus ``overall`` (the worst status) and ``generated_at``:

    versions   Bublex, Python, Node (the frontend), Ollama reachable and the configured models present
    disk       free space in the data folder
    database   ``PRAGMA integrity_check`` on the live file (read-only connection)
    migrations state of the migration history and the backup taken before the last migration run
    index      notes by embedding status, and whether the vector index agrees with the database ("off", not an
               error, while search by meaning is off, #114)
    backups    age of the newest backup and where the folder is

``verify_consistency(db)`` is the check after a restore: integrity_check plus a comparison of the notes in the
database with the notes the search index knows (status column and, when the vector store can be read, its note ids).

Nothing here changes data or contacts anything except the configured local Ollama. Never any note content.

Used by:
    - app/api/admin.py: GET /api/admin/doctor, GET /api/backup-settings/restore/verify (api/backup_settings.py)
    - app/api/mcp_manage.py: bublex_get_doctor
    - scripts/bublex.sh doctor (``python -m app.services.doctor`` when the backend is not running)
"""
import logging
import os
import platform
import shutil
import subprocess
import sys
from datetime import datetime
from typing import Any, Dict, List, Optional

from sqlalchemy import func
from sqlalchemy.orm import Session

logger = logging.getLogger(__name__)

_ORDER = {"ok": 0, "warning": 1, "error": 2}
MIN_FREE_BYTES = 1024 ** 3  # below 1 GB free is a warning, below 200 MB an error
LOW_FREE_BYTES = 200 * 1024 ** 2


def _check(check_id: str, label: str, status: str, detail: str, **extra: Any) -> Dict[str, Any]:
    return {"id": check_id, "label": label, "status": status, "detail": detail, **extra}


def _human(size: int) -> str:
    for unit in ("B", "KB", "MB", "GB", "TB"):
        if size < 1024 or unit == "TB":
            return f"{size:.1f} {unit}" if unit != "B" else f"{size} B"
        size /= 1024  # type: ignore[assignment]
    return str(size)


def _node_version() -> Optional[str]:
    exe = shutil.which("node") or next((p for p in ("/opt/homebrew/bin/node", "/usr/local/bin/node") if os.path.exists(p)), None)
    if not exe:
        return None
    try:
        out = subprocess.run([exe, "--version"], capture_output=True, text=True, timeout=5, stdin=subprocess.DEVNULL)
        return out.stdout.strip() or None
    except (OSError, subprocess.SubprocessError):
        return None


def _versions_checks() -> List[Dict[str, Any]]:
    from app.services.ollama_service import OllamaService
    from app.version import version_info

    info = version_info()
    checks = [
        _check("bublex", "Bublex", "ok", f"{info.get('version')} ({info.get('git_commit') or 'no git commit'}, {info.get('git_branch') or 'no branch'})"),
        _check("python", "Python", "ok", f"{platform.python_version()} ({platform.system()} {platform.machine()})"),
    ]
    from app import frontend_static

    node = _node_version()
    if not node and frontend_static.enabled():  # single-port mode and the container serve the built web UI: no Node
        checks.append(_check("node", "Node.js", "ok", "not needed: this install serves the built web interface"))
    else:
        checks.append(_check("node", "Node.js", "ok" if node else "warning", node or "not found (only needed to run the web UI from source)"))

    from app.services.ai_switch import ai_enabled

    if not ai_enabled():  # AI switched off (#94): Ollama is not contacted, and that is fine
        checks.append(_check("ollama", "Ollama", "ok", "AI is switched off (Settings, Admin, Features, AI): Ollama is not contacted"))
        return checks
    try:
        ollama = OllamaService()
        models = ollama.list_models()
    except Exception as exc:  # noqa: BLE001
        checks.append(_check("ollama", "Ollama", "error", f"not reachable ({exc.__class__.__name__}): start Ollama or fix the URL in Settings, AI / Ollama"))
        return checks
    checks.append(_check("ollama", "Ollama", "ok", f"reachable at {ollama.base_url}, {len(models)} model(s)"))
    from app.services import vector_store

    needed = {ollama.model, ollama.embedding_model} if vector_store.enabled() else {ollama.model}  # no vectors (#114)
    missing = [name for name in needed if name and ollama.resolve_model_name(name, models) is None]
    if missing:
        checks.append(_check("ollama_models", "Ollama models", "error", "missing: " + ", ".join(sorted(missing)) + " (ollama pull <name>)"))
    else:
        embeddings = f"embeddings {ollama.embedding_model}" if vector_store.enabled() else "embeddings not needed (search by meaning is off)"
        checks.append(_check("ollama_models", "Ollama models", "ok", f"chat {ollama.model}, {embeddings}: present"))
    return checks


def _disk_check() -> Dict[str, Any]:
    from app import config

    path = str(config.DATA_DIR)
    probe = path
    while probe and not os.path.exists(probe) and probe != os.path.dirname(probe):
        probe = os.path.dirname(probe)
    try:
        usage = shutil.disk_usage(probe)
    except OSError as exc:
        return _check("disk", "Disk space", "warning", f"could not read the free space of {path}: {exc}")
    status = "ok" if usage.free >= MIN_FREE_BYTES else ("warning" if usage.free >= LOW_FREE_BYTES else "error")
    return _check("disk", "Disk space", status, f"{_human(usage.free)} free of {_human(usage.total)} ({path})", free_bytes=usage.free)


def _database_check() -> Dict[str, Any]:
    from app.db_backup import BackupError, resolve_sqlite_path, verify_sqlite

    path = resolve_sqlite_path()
    try:
        tables = verify_sqlite(path)
    except BackupError as exc:
        return _check("database", "Database integrity", "error", str(exc))
    return _check("database", "Database integrity", "ok", f"integrity_check ok, {len(tables)} tables ({path})")


def _migrations_check() -> Dict[str, Any]:
    from app.database import engine
    from app.migrations import migration_status

    try:
        status = migration_status(engine)
    except Exception as exc:  # noqa: BLE001
        return _check("migrations", "Migrations", "error", f"could not read the migration history: {exc}")
    state = status["state"]
    pre = status.get("pre_migration_backup") or {}
    detail = f"{state}; latest applied {status.get('applied_latest')}"
    level = "ok" if state == "ok" else ("warning" if state == "pending" else "error")
    if pre.get("status") in ("failed", "unverified"):
        detail += f"; the backup before the last migration run {pre['status']}"
        level = max(level, "warning", key=_ORDER.get)  # type: ignore[arg-type]
    elif pre.get("path"):
        detail += f"; backup before the last run: {os.path.basename(pre['path'])}"
    return _check("migrations", "Migrations", level, detail, pre_migration_backup=pre or None)


def verify_consistency(db: Session) -> Dict[str, Any]:
    """Integrity of the live database and whether the search index agrees with it (the check after a restore)."""
    from app.db_backup import BackupError, resolve_sqlite_path, verify_sqlite
    from app.models.note import Note
    from app.services.embedding_queue import FAILED, INDEXED, PENDING

    problems: List[str] = []
    try:
        verify_sqlite(resolve_sqlite_path())
        integrity = {"ok": True, "detail": "integrity_check ok"}
    except BackupError as exc:
        integrity = {"ok": False, "detail": str(exc)}
        problems.append(f"Database integrity: {exc}")

    def count(*conditions: Any) -> int:
        return db.query(func.count(Note.id)).filter(*conditions).scalar() or 0

    notes = {
        "total": count(),
        "indexed": count(Note.embedding_status == INDEXED),
        "pending": count(Note.embedding_status == PENDING),
        "failed": count(Note.embedding_status == FAILED),
        "unindexed": count(Note.embedding_status.is_(None)),
    }
    index: Dict[str, Any] = {"readable": False, "notes_in_index": None, "missing_in_index": None, "orphans_in_index": None}
    from app.services import vector_store

    store = vector_store.state()
    if not store["enabled"]:
        # Search by meaning is off (#114): no search index is kept, so there is nothing to compare and nothing is wrong.
        index.update(off=store["reason"], off_message=store["message"])
        if store.get("detail"):
            index["error"] = store["detail"]
        # switched off on purpose: ok; could not be opened: a warning (says why), never an error
        status = "error" if not integrity["ok"] else ("warning" if store["reason"] == vector_store.UNAVAILABLE else "ok")
        summary = (f"Search by meaning is off ({store['reason']}): no search index is kept; {notes['total']} notes in the "
                   "database, found by words")
        if store["reason"] == vector_store.UNAVAILABLE:
            summary += f". The vector store could not be opened at start: {store.get('detail') or 'unknown error'}"
        return {"status": status, "summary": summary, "integrity": integrity, "notes": notes, "index": index,
                "problems": problems, "vector_store": store, "checked_at": datetime.now().strftime("%Y-%m-%dT%H:%M:%S")}
    try:
        from app.services.milvus_service import MilvusService

        in_index = set(MilvusService().list_note_ids())
        indexed_ids = {row[0] for row in db.query(Note.id).filter(Note.embedding_status == INDEXED).all()}
        all_ids = {row[0] for row in db.query(Note.id).all()}
        index.update(
            readable=True, notes_in_index=len(in_index),
            missing_in_index=len(indexed_ids - in_index), orphans_in_index=len(in_index - all_ids),
        )
        if index["missing_in_index"]:
            problems.append(f"{index['missing_in_index']} note(s) are marked indexed but have no vectors; run Reindex (missing) in Settings, AI / Ollama")
        if index["orphans_in_index"]:
            problems.append(f"{index['orphans_in_index']} note(s) in the search index no longer exist; a re-embed removes them")
    except Exception as exc:  # noqa: BLE001
        index["error"] = f"{exc.__class__.__name__}: {exc}"
    waiting = notes["pending"] + notes["failed"] + notes["unindexed"]
    summary = (
        f"{notes['total']} notes in the database, {notes['indexed']} indexed"
        + (f", {waiting} waiting for the index" if waiting else "")
        + (f"; the vector store holds {index['notes_in_index']} note(s)" if index["readable"] else "; the vector store could not be read")
    )
    status = "error" if not integrity["ok"] else ("warning" if problems or waiting else "ok")
    return {"status": status, "summary": summary, "integrity": integrity, "notes": notes, "index": index, "problems": problems,
            "checked_at": datetime.now().strftime("%Y-%m-%dT%H:%M:%S")}


def _index_check(db: Session) -> Dict[str, Any]:
    result = verify_consistency(db)
    return _check("index", "Search index", result["status"], result["summary"] + ("; " + "; ".join(result["problems"]) if result["problems"] else ""),
                  notes=result["notes"], index=result["index"])


def _backup_check(db: Session) -> Dict[str, Any]:
    from app.services.backup_health import backup_health

    health = backup_health(db)
    if health["last_backup_at"]:
        when = f"newest backup {health['last_backup_at'][:10]} ({health['age_days']} day(s) old)"
    else:
        when = "no backup yet"
    where = " on the same disk as the database" if health["same_disk"] else ""
    status = "warning" if health["problems"] else "ok"
    extra = "; " + "; ".join(p["title"] for p in health["problems"]) if health["problems"] else ""
    return _check("backups", "Backups", status, f"{when}, folder {health['directory']}{where}{extra}",
                  last_backup_at=health["last_backup_at"], age_days=health["age_days"], same_disk=health["same_disk"])


def run_doctor(db: Session) -> Dict[str, Any]:
    checks: List[Dict[str, Any]] = []
    for build in (_versions_checks, _disk_check, _database_check, _migrations_check, lambda: _index_check(db), lambda: _backup_check(db)):
        try:
            result = build()
            checks.extend(result if isinstance(result, list) else [result])
        except Exception as exc:  # noqa: BLE001 - one broken check must not hide the others
            logger.warning("Doctor check failed: %s", exc, exc_info=True)
            checks.append(_check("internal", "Doctor", "error", f"a check failed: {exc.__class__.__name__}: {exc}"))
    overall = max((c["status"] for c in checks), key=_ORDER.get, default="ok")  # type: ignore[arg-type]
    return {"overall": overall, "checks": checks, "generated_at": datetime.now().strftime("%Y-%m-%dT%H:%M:%S")}


_MARK = {"ok": "OK   ", "warning": "WARN ", "error": "FAIL "}


def format_text(report: Dict[str, Any]) -> str:
    lines = [f"Bublex doctor: {report['overall'].upper()}  ({report['generated_at']})", ""]
    lines += [f"  {_MARK[c['status']]} {c['label']:<20} {c['detail']}" for c in report["checks"]]
    return "\n".join(lines)


def main() -> int:  # pragma: no cover - thin CLI wrapper, used when the backend is not running
    from app.database import SessionLocal

    db = SessionLocal()
    try:
        report = run_doctor(db)
    finally:
        db.close()
    print(format_text(report))
    return 0 if report["overall"] != "error" else 1


if __name__ == "__main__":  # pragma: no cover
    sys.exit(main())
