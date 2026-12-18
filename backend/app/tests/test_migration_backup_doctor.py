"""Pre-migration backup, post-restore reindex and verification, backup_stale notification, doctor (temp databases only)."""
import os
import sqlite3
import sys
import tempfile
from datetime import datetime, timedelta
from pathlib import Path

_DB_PATH = os.path.join(tempfile.gettempdir(), "bublex_migration_backup_doctor.db")
for _suffix in ("", "-wal", "-shm"):
    if os.path.exists(_DB_PATH + _suffix):
        os.remove(_DB_PATH + _suffix)
os.environ["DATABASE_URL"] = f"sqlite:///{_DB_PATH}"
sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..")))

import pytest  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402
from sqlalchemy import create_engine, text  # noqa: E402

from app.database import SessionLocal, init_db  # noqa: E402
from app.main import app  # noqa: E402
from app.migrations import runner  # noqa: E402
from app.migrations.base import Migration  # noqa: E402
from app.services import backup_health, doctor, notifications as svc, restore_service  # noqa: E402

init_db()
client = TestClient(app)


def _tmp_engine(tmp_path, name="live.db"):
    path = tmp_path / name
    conn = sqlite3.connect(path)
    conn.executescript("CREATE TABLE accounts (id INTEGER PRIMARY KEY, name TEXT); INSERT INTO accounts (name) VALUES ('Acme Retail');")
    conn.commit()
    conn.close()
    return create_engine(f"sqlite:///{path}"), path


def _noop(conn):
    return None


def _migration(mid="9001_test"):
    return Migration(id=mid, description="test", up=_noop)


# ------------------------------------------------------------------ (1) pre-migration backup

def test_backup_before_pending_migration_is_named_verified_and_taken_once(tmp_path):
    engine, path = _tmp_engine(tmp_path)
    runner._last_backup.clear()
    result = runner.run_migrations(engine, [_migration()])
    assert result["failed"] is None and result["applied"] == ["9001_test"]
    backup = Path(result["backup"])
    assert backup.parent.name == "migration-backups"
    assert backup.name.startswith("live.pre-migration-9001_test-") and backup.suffix == ".db"
    conn = sqlite3.connect(backup)
    try:
        assert conn.execute("PRAGMA integrity_check").fetchone()[0] == "ok"
        assert conn.execute("SELECT name FROM accounts").fetchone()[0] == "Acme Retail"
    finally:
        conn.close()
    state = runner.last_backup_state(engine)
    assert state["status"] == "ok" and state["path"] == str(backup) and state["migration_id"] == "9001_test"
    assert runner.migration_status(engine, [_migration()])["pre_migration_backup"]["status"] == "ok"

    # nothing pending: no second backup, the remembered state is unchanged
    again = runner.run_migrations(engine, [_migration()])
    assert again == {"applied": [], "failed": None, "backup": None}
    assert len(list((tmp_path / "migration-backups").glob("*.db"))) == 1


def test_backup_failure_never_blocks_the_migration_and_is_reported(tmp_path, monkeypatch):
    engine, path = _tmp_engine(tmp_path)
    runner._last_backup.clear()

    def boom(*args, **kwargs):
        raise OSError("disk full")

    monkeypatch.setattr(runner, "backup_sqlite", boom)
    monkeypatch.setattr(runner.shutil, "copy2", boom)
    result = runner.run_migrations(engine, [_migration("9002_test")])
    assert result["applied"] == ["9002_test"] and result["failed"] is None and result["backup"] is None
    state = runner.last_backup_state(engine)
    assert state["status"] == "failed" and "disk full" in state["error"] and state["path"] is None
    assert runner.migration_status(engine, [_migration("9002_test")])["pre_migration_backup"]["status"] == "failed"


def test_empty_database_gets_no_backup(tmp_path):
    path = tmp_path / "empty.db"
    sqlite3.connect(path).close()
    engine = create_engine(f"sqlite:///{path}")
    assert runner.run_migrations(engine, [_migration("9003_test")])["backup"] is None


def test_migration_status_endpoint_exposes_the_backup_state():
    body = client.get("/api/admin/migrations").json()
    assert "pre_migration_backup" in body


def test_old_and_new_migration_copy_names_are_both_cleaned_up():
    from app.services import storage_maintenance

    for name in ("notes.pre-migration-20260101-101010.db", "notes.pre-migration-0030_x-20260101-101010.db"):
        assert storage_maintenance._MIGRATION_COPY.match(name)


# ------------------------------------------------------------------ (2) restore: reindex + verification

def test_restore_requeues_the_index_and_reports_the_verification(tmp_path):
    from app.db_backup import backup_sqlite

    live = tmp_path / "live" / "notes.db"
    live.parent.mkdir()
    for path, titles in ((live, ["a", "b"]), (tmp_path / "older.db", ["x"])):
        conn = sqlite3.connect(path)
        conn.executescript(
            "CREATE TABLE accounts (id INTEGER PRIMARY KEY, name TEXT); CREATE TABLE notes (id INTEGER PRIMARY KEY, title TEXT);"
            "INSERT INTO accounts (name) VALUES ('Acme');"
        )
        conn.executemany("INSERT INTO notes (title) VALUES (?)", [(t,) for t in titles])
        conn.commit()
        conn.close()
    backup = str(tmp_path / "notes_2026-10-01.db")
    backup_sqlite(str(tmp_path / "older.db"), backup)
    engine = create_engine(f"sqlite:///{live}")
    queued, verified = [], []
    report = restore_service.restore_backup(
        backup, str(live), engine, upgrade=lambda: None,
        requeue=lambda: queued.append(1) or 1,
        verify=lambda: verified.append(1) or {"summary": "1 notes, 0 indexed", "status": "warning"},
    )
    assert queued == [1] and verified == [1]
    assert report["notes_queued_for_reindex"] == 1
    assert report["verification"]["status"] == "warning"
    assert any("Queued 1 note" in s for s in report["steps"]) and any("Checked the restored data" in s for s in report["steps"])


def test_default_requeue_marks_every_note_pending():
    account = client.post("/api/accounts", json={"name": "Reindex Account"}).json()["id"]
    note = client.post(f"/api/accounts/{account}/notes", json={"account_id": account, "title": "n", "content": "c"}).json()["id"]
    db = SessionLocal()
    try:
        db.execute(text("UPDATE notes SET embedding_status = 'indexed' WHERE id = :i"), {"i": note})
        db.commit()
    finally:
        db.close()
    from app.services import embedding_queue

    enqueued = []
    original = embedding_queue.embedding_queue.enqueue
    sweep = embedding_queue.embedding_queue.startup_sweep
    embedding_queue.embedding_queue.enqueue = lambda ids: enqueued.extend(ids)
    embedding_queue.embedding_queue.startup_sweep = lambda: None
    try:
        assert restore_service.requeue_search_index() >= 1
    finally:
        embedding_queue.embedding_queue.enqueue = original
        embedding_queue.embedding_queue.startup_sweep = sweep
    assert note in enqueued
    db = SessionLocal()
    try:
        assert db.execute(text("SELECT embedding_status FROM notes WHERE id = :i"), {"i": note}).scalar() == "pending"
    finally:
        db.close()


def test_verify_endpoint_shape():
    body = client.get("/api/backup-settings/restore/verify").json()
    assert body["status"] in ("ok", "warning", "error")
    assert body["integrity"]["ok"] is True
    assert {"total", "indexed", "pending", "failed", "unindexed"} == set(body["notes"])
    assert {"readable", "notes_in_index", "missing_in_index", "orphans_in_index"} <= set(body["index"])
    assert isinstance(body["problems"], list) and body["summary"]


# ------------------------------------------------------------------ (3) backup_stale notification

def _set_last_backup(value):
    db = SessionLocal()
    try:
        db.execute(text("UPDATE backup_settings SET last_backup_at = :v"), {"v": value})
        db.commit()
    finally:
        db.close()


def _backup_rows(**kwargs):
    return client.get("/api/notifications", params={"kind": "backup_stale", **kwargs}).json()["notifications"]


@pytest.fixture
def backup_world(tmp_path, monkeypatch):
    """Backup folder on its own (fake) disk and one note, so only the age rule is in play."""
    assert client.get("/api/backup-settings").status_code == 200  # creates the settings row
    account = client.post("/api/accounts", json={"name": "Backup Account"}).json()["id"]
    client.post(f"/api/accounts/{account}/notes", json={"account_id": account, "title": "n", "content": "c"})
    db = SessionLocal()
    try:
        db.execute(text("UPDATE backup_settings SET backup_directory = :d"), {"d": str(tmp_path)})
        db.commit()
    finally:
        db.close()
    monkeypatch.setattr(backup_health, "_same_disk", lambda a, b: False)
    runner._last_backup.clear()  # earlier tests used private engines; the state of this database is "no migration run yet"
    yield tmp_path
    _set_last_backup(None)


def test_stale_backup_notification_is_a_dismissible_warning(backup_world):
    _set_last_backup((datetime.now() - timedelta(days=5)).strftime("%Y-%m-%d %H:%M:%S"))
    rows = _backup_rows()
    assert len(rows) == 1 and rows[0]["severity"] == "warning" and rows[0]["key"].startswith("backup:stale:")
    assert rows[0]["days"] in (4, 5) and "backup" in rows[0]["title"].lower()
    assert "backup_stale" in svc.KINDS

    key = rows[0]["key"]
    assert client.post("/api/notifications/dismiss", json={"keys": [key]}).status_code == 200
    assert _backup_rows() == []
    client.post("/api/notifications/restore", json={"keys": [key]})
    assert client.post("/api/notifications/snooze", json={"keys": [key], "days": 1}).status_code == 200
    assert _backup_rows() == []
    client.post("/api/notifications/restore", json={"keys": [key]})

    _set_last_backup(datetime.now().strftime("%Y-%m-%d %H:%M:%S"))
    assert _backup_rows() == []  # fresh backup: nothing to say


def test_never_backed_up_and_same_disk_warnings(backup_world, monkeypatch):
    _set_last_backup(None)
    assert [r["key"] for r in _backup_rows()] == ["backup:stale:never"]
    _set_last_backup(datetime.now().strftime("%Y-%m-%d %H:%M:%S"))
    monkeypatch.setattr(backup_health, "_same_disk", lambda a, b: True)
    rows = _backup_rows()
    assert [r["key"] for r in rows] == ["backup:same_disk:v1"] and "same disk" in rows[0]["title"]


def test_a_backup_file_in_the_folder_counts_as_fresh(backup_world):
    _set_last_backup(None)
    (backup_world / f"notes_{datetime.now().strftime('%Y-%m-%d')}.db").write_bytes(b"x")
    assert _backup_rows() == []


def test_failed_pre_migration_backup_shows_in_the_digest(backup_world):
    _set_last_backup(datetime.now().strftime("%Y-%m-%d %H:%M:%S"))
    runner._last_backup.clear()
    runner._last_backup.update({"status": "failed", "path": None, "error": "x", "migration_id": "9", "at": datetime.now().strftime("%Y-%m-%dT%H:%M:%S")})
    try:
        rows = _backup_rows()
        assert len(rows) == 1 and rows[0]["key"].startswith("backup:premigration:")
    finally:
        runner._last_backup.clear()


def test_mcp_notification_kind_enum_lists_backup_stale():
    from app.api import mcp as mcp_api

    tool = next(t for t in mcp_api.TOOLS if t["name"] == "bublex_get_notifications")
    assert "backup_stale" in tool["inputSchema"]["properties"]["kind"]["items"]["enum"]


# ------------------------------------------------------------------ (4) doctor

def test_doctor_output_shape(monkeypatch):
    monkeypatch.setattr(doctor, "_node_version", lambda: "v20.0.0")
    body = client.get("/api/admin/doctor").json()
    assert body["overall"] in ("ok", "warning", "error") and body["generated_at"]
    ids = [c["id"] for c in body["checks"]]
    for expected in ("bublex", "python", "node", "ollama", "disk", "database", "migrations", "index", "backups"):
        assert expected in ids, ids
    for check in body["checks"]:
        assert set(check) >= {"id", "label", "status", "detail"} and check["status"] in ("ok", "warning", "error")
    worst = max((c["status"] for c in body["checks"]), key=lambda s: ("ok", "warning", "error").index(s))
    assert body["overall"] == worst
    assert next(c for c in body["checks"] if c["id"] == "database")["status"] == "ok"
    text_report = doctor.format_text(body)
    assert text_report.startswith("Bublex doctor:") and "Python" in text_report


def test_doctor_reports_missing_ollama_models(monkeypatch):
    from app.services.ollama_service import OllamaService

    monkeypatch.setattr(OllamaService, "list_models", lambda self: ["other:latest"])
    checks = {c["id"]: c for c in doctor._versions_checks()}
    assert checks["ollama"]["status"] == "ok" and checks["ollama_models"]["status"] == "error"


def test_doctor_mcp_tool():
    from app.api import mcp as mcp_api

    assert "bublex_get_doctor" in mcp_api.TOOL_HANDLERS
    db = SessionLocal()
    try:
        out = mcp_api.TOOL_HANDLERS["bublex_get_doctor"](db, {})
    finally:
        db.close()
    assert out["overall"] in ("ok", "warning", "error") and out["checks"]


def test_doctor_does_not_ask_for_node_when_the_built_web_interface_is_served(monkeypatch):
    """Found on a Synology (#103): the container serves the built web interface, so a missing Node is no warning."""
    monkeypatch.setattr(doctor, "_node_version", lambda: None)
    monkeypatch.setenv("BUBLEX_SERVE_FRONTEND", "1")
    node = next(c for c in client.get("/api/admin/doctor").json()["checks"] if c["id"] == "node")
    assert node["status"] == "ok" and "not needed" in node["detail"]
    monkeypatch.delenv("BUBLEX_SERVE_FRONTEND", raising=False)
    node = next(c for c in client.get("/api/admin/doctor").json()["checks"] if c["id"] == "node")
    assert node["status"] == "warning"
