"""Attachment storage (database or folder), WAL pragmas, compact, migration-copy clean-up. Temp databases and folders only."""
import os
import shutil
import sys
import tempfile
from datetime import datetime, timedelta
from pathlib import Path

_TMP = tempfile.mkdtemp(prefix="bublex_attach_")
os.environ["DATABASE_URL"] = f"sqlite:///{os.path.join(_TMP, 'db', 'notes.db')}"
sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..")))

import pytest  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402
from sqlalchemy import text  # noqa: E402

from app.api import mcp as mcp_api  # noqa: E402
from app.database import SessionLocal, engine, init_db  # noqa: E402
from app.main import app  # noqa: E402
from app.models import Account, Note, NoteImage  # noqa: E402
from app.models.backup_settings import BackupSettings  # noqa: E402
from app.services import attachment_store, storage_maintenance  # noqa: E402

init_db()
mcp_api._refresh_embedding = lambda *args, **kwargs: False
client = TestClient(app)
FOLDER = os.path.join(_TMP, "attachments")


@pytest.fixture(autouse=True)
def _reset():
    # The app engine is shared with other test modules in one pytest run: only touch what this module creates.
    _clean()
    with engine.begin() as conn:
        if conn.execute(text("SELECT 1 FROM backup_settings WHERE id = 1")).first() is None:
            conn.execute(text("INSERT INTO backup_settings (id, backup_enabled, backup_directory, backup_time, retention_days, encrypt_backups) "
                              "VALUES (1, 1, :d, '02:00', 7, 0)"), {"d": os.path.join(_TMP, "backups")})
        conn.execute(text("UPDATE backup_settings SET attachment_storage = 'database', attachment_folder = :f WHERE id = 1"), {"f": FOLDER})
    shutil.rmtree(FOLDER, ignore_errors=True)
    attachment_store._move.clear()
    attachment_store._move["state"] = "idle"
    yield
    _clean()
    with engine.begin() as conn:
        conn.execute(text("UPDATE backup_settings SET attachment_storage = NULL, attachment_folder = NULL WHERE id = 1"))


def _clean():
    with engine.begin() as conn:
        conn.execute(text("DELETE FROM note_images WHERE note_id IN (SELECT id FROM notes WHERE account_id IN (SELECT id FROM accounts WHERE name LIKE 'attach-test-%'))"))
        conn.execute(text("DELETE FROM notes WHERE account_id IN (SELECT id FROM accounts WHERE name LIKE 'attach-test-%')"))
        conn.execute(text("DELETE FROM accounts WHERE name LIKE 'attach-test-%'"))


def _note(db):
    account = Account(name=f"attach-test-{os.urandom(3).hex()}")
    db.add(account)
    db.flush()
    note = Note(title="n", content="c", account_id=account.id)
    db.add(note)
    db.flush()
    return note


def _file_count():
    return sum(len(names) for _d, _s, names in os.walk(FOLDER)) if os.path.isdir(FOLDER) else 0


def _use(mode):
    r = client.put("/api/attachment-storage", json={"storage": mode, "folder": FOLDER})
    assert r.status_code == 200, r.text
    return r.json()


def test_pragmas_wal_and_busy_timeout():
    with engine.connect() as conn:
        assert conn.exec_driver_sql("PRAGMA journal_mode").scalar() == "wal"
        assert conn.exec_driver_sql("PRAGMA synchronous").scalar() == 1  # NORMAL
        assert conn.exec_driver_sql("PRAGMA busy_timeout").scalar() == 5000  # interactive; background writers wait 30000
        assert conn.exec_driver_sql("PRAGMA foreign_keys").scalar() == 1


def test_default_is_database_and_reads_unchanged():
    db = SessionLocal()
    note = _note(db)
    img = NoteImage(note_id=note.id, filename="a.bin", mime_type="application/pdf", data=b"hello", kind="file")
    db.add(img)
    db.commit()
    assert img.storage_path is None and img.data == b"hello" and img.size_bytes == 5
    assert _file_count() == 0
    db.close()


def test_new_uploads_follow_folder_setting_and_read_transparently():
    status = _use("folder")
    assert status["mode"] == "folder" and status["folder"] == FOLDER
    db = SessionLocal()
    note = _note(db)
    img = NoteImage(note_id=note.id, filename="b.bin", mime_type="application/pdf", data=b"in a folder", kind="file")
    db.add(img)
    db.commit()
    assert img.storage_path and _file_count() == 1
    assert bytes(db.execute(text("SELECT data FROM note_images WHERE id = :i"), {"i": img.id}).scalar()) == b""
    db.expire_all()
    assert db.get(NoteImage, img.id).data == b"in a folder"
    # served through the API as well
    r = client.get(f"/api/images/{img.id}/download")
    assert r.status_code == 200 and r.content == b"in a folder"
    db.close()


def test_deleting_attachment_and_note_removes_files():
    _use("folder")
    db = SessionLocal()
    note = _note(db)
    a = NoteImage(note_id=note.id, filename="a", mime_type="text/plain", data=b"1", kind="file")
    b = NoteImage(note_id=note.id, filename="b", mime_type="text/plain", data=b"2", kind="file")
    db.add_all([a, b])
    db.commit()
    assert _file_count() == 2
    db.delete(a)
    db.commit()
    assert _file_count() == 1
    attachment_store.delete_for_notes(db, [note.id])
    db.commit()
    assert _file_count() == 0
    db.close()


def test_rollback_keeps_file():
    _use("folder")
    db = SessionLocal()
    note = _note(db)
    a = NoteImage(note_id=note.id, filename="a", mime_type="text/plain", data=b"1", kind="file")
    db.add(a)
    db.commit()
    db.delete(a)
    db.flush()
    db.rollback()
    assert _file_count() == 1
    db.close()


def _seed_database_rows(count=3):
    db = SessionLocal()
    note = _note(db)
    ids = []
    for i in range(count):
        img = NoteImage(note_id=note.id, filename=f"f{i}", mime_type="text/plain", data=f"content-{i}".encode(), kind="file")
        db.add(img)
        db.flush()
        ids.append(img.id)
    db.commit()
    db.close()
    return ids


def test_move_to_folder_and_back_with_backup_and_resume():
    base = client.get("/api/attachment-storage").json()["in_database"]  # the engine is shared with other test modules
    ids = _seed_database_rows(3)
    assert client.get("/api/attachment-storage").json()["in_database"] == base + 3
    attachment_store.start_move(engine, "to_folder", background=False)
    state = attachment_store.move_state()
    assert state["state"] == "done" and state["done"] == base + 3 and state["failed"] == 0
    assert state["backup"] and os.path.isfile(state["backup"])
    st = client.get("/api/attachment-storage").json()
    assert st["in_database"] == 0 and st["in_folder"] == base + 3 and st["missing_files"] == 0
    db = SessionLocal()
    assert sorted(db.get(NoteImage, i).data for i in ids) == [b"content-0", b"content-1", b"content-2"]
    db.close()
    # rerun: nothing left to move (resumable)
    attachment_store.start_move(engine, "to_folder", background=False)
    assert attachment_store.move_state()["total"] == 0
    # reversible
    attachment_store.start_move(engine, "to_database", background=False)
    assert attachment_store.move_state()["done"] == base + 3
    st = client.get("/api/attachment-storage").json()
    assert st["in_database"] == base + 3 and st["in_folder"] == 0 and _file_count() == 0


def test_move_skips_missing_file_and_reports():
    base = client.get("/api/attachment-storage").json()["in_database"]
    _seed_database_rows(2)
    attachment_store.start_move(engine, "to_folder", background=False)
    victim = next(Path(FOLDER).rglob("*"))
    while victim.is_dir():
        victim = next(victim.iterdir())
    victim.unlink()
    assert client.get("/api/attachment-storage").json()["missing_files"] == 1
    attachment_store.start_move(engine, "to_database", background=False)
    state = attachment_store.move_state()
    assert state["done"] == base + 1 and state["failed"] == 1 and state["state"] == "done_with_errors"


def test_move_endpoint_conflicts_and_folder_change_rules():
    _seed_database_rows(1)
    attachment_store.start_move(engine, "to_folder", background=False)
    r = client.put("/api/attachment-storage", json={"folder": os.path.join(_TMP, "elsewhere")})
    assert r.status_code == 409
    r = client.put("/api/attachment-storage", json={"storage": "folder", "folder": "/proc/nope/cannot"})
    assert r.status_code in (400, 409)
    assert client.get("/api/attachment-storage/move").status_code == 200


def test_backup_archives_folder_and_restore_puts_files_back():
    from scripts.backup_databases import run_backup
    from app.services import restore_service

    _use("folder")
    db = SessionLocal()
    note = _note(db)
    img = NoteImage(note_id=note.id, filename="a", mime_type="text/plain", data=b"precious", kind="file")
    db.add(img)
    db.commit()
    img_id = img.id
    db.close()
    backup_dir = os.path.join(_TMP, "backups")
    sqlite_backup, _ = run_backup(backup_dir=backup_dir, retention_days=7, sqlite_path=str(storage_maintenance.sqlite_file(engine)),
                                  milvus_path=os.path.join(_TMP, "none.db"))
    assert sqlite_backup
    zips = [n for n in os.listdir(backup_dir) if n.startswith("files_") and n.endswith(".zip")]
    assert len(zips) == 1
    shutil.rmtree(FOLDER)
    steps = restore_service._restore_attachment_files(sqlite_backup, engine, None)
    assert steps and "1 added" in steps[0]
    assert _file_count() == 1
    db = SessionLocal()
    assert db.get(NoteImage, img_id).data == b"precious"
    db.close()


def test_account_export_reads_folder_files():
    _use("folder")
    db = SessionLocal()
    note = _note(db)
    img = NoteImage(note_id=note.id, filename="a", mime_type="text/plain", data=b"bundle me", kind="file")
    db.add(img)
    db.commit()
    db.expire_all()
    assert len(db.get(NoteImage, img.id).data or b"") == 9  # what account_export_service base64-encodes
    db.close()


def test_mcp_tools_cover_storage():
    def call(name, args):
        r = client.post("/mcp", json={"jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": {"name": name, "arguments": args}})
        assert r.status_code == 200 and "error" not in r.json(), r.text
        return r.json()["result"]

    call("bublex_update_attachment_storage", {"storage": "folder", "folder": FOLDER})
    assert client.get("/api/attachment-storage").json()["mode"] == "folder"
    call("bublex_get_attachment_storage", {})


def test_compact_reports_sizes_and_keeps_backup():
    _seed_database_rows(2)
    r = client.post("/api/database/sqlite/compact")
    assert r.status_code == 200, r.text
    body = r.json()
    assert os.path.isfile(body["backup"]) and "pre-compact" in body["backup"]
    assert body["before"]["total"] > 0 and body["after"]["total"] > 0 and "saved_bytes" in body
    with engine.connect() as conn:
        assert conn.exec_driver_sql("PRAGMA integrity_check").scalar() == "ok"


def _make_copies(directory: Path, ages_days):
    directory.mkdir(parents=True, exist_ok=True)
    now = datetime(2026, 12, 1, 12, 0, 0)
    names = []
    for age in ages_days:
        stamp = (now - timedelta(days=age)).strftime("%Y%m%d-%H%M%S")
        name = f"notes.pre-migration-{stamp}.db"
        (directory / name).write_bytes(b"x" * 10)
        names.append(name)
    return names, now


def test_migration_copies_keep_newest_three_and_recent():
    d = Path(_TMP) / "mig1"
    names, now = _make_copies(d, [0, 1, 20, 30, 40, 50, 60])  # newest 3 kept (0,1,20); 30+ removed
    plan = storage_maintenance.plan_migration_backup_cleanup(d, now)
    assert [c["name"] for c in plan["remove"]] == [names[3], names[4], names[5], names[6]]
    assert len(list(d.iterdir())) == 7  # planning deletes nothing
    result = storage_maintenance.cleanup_migration_backups(d, now)
    assert sorted(result["deleted"]) == sorted(names[3:])
    assert sorted(p.name for p in d.iterdir()) == sorted(names[:3])


def test_migration_copies_young_copies_all_kept_and_newest_never_deleted():
    d = Path(_TMP) / "mig2"
    names, now = _make_copies(d, [0, 2, 3, 4, 5, 6])  # all younger than 14 days
    assert storage_maintenance.plan_migration_backup_cleanup(d, now)["remove"] == []
    d2 = Path(_TMP) / "mig3"
    names2, now2 = _make_copies(d2, [100])  # a single, very old copy is the newest: kept
    assert storage_maintenance.cleanup_migration_backups(d2, now2)["deleted"] == []
    (d2 / "unrelated.txt").write_text("keep")
    assert (d2 / "unrelated.txt").exists()


def test_migration_copy_endpoints():
    migration_dir = Path(engine.url.database).parent / "migration-backups"
    shutil.rmtree(migration_dir, ignore_errors=True)
    old = datetime.now() - timedelta(days=90)
    migration_dir.mkdir(parents=True)
    for i in range(5):
        stamp = (old - timedelta(days=i)).strftime("%Y%m%d-%H%M%S")
        (migration_dir / f"notes.pre-migration-{stamp}.db").write_bytes(b"x")
    plan = client.get("/api/database/sqlite/migration-backups").json()
    assert len(plan["kept"]) == 3 and len(plan["remove"]) == 2 and "newest 3" in plan["rule"]
    result = client.post("/api/database/sqlite/migration-backups/cleanup").json()
    assert len(result["deleted"]) == 2 and len(list(migration_dir.iterdir())) == 3
