"""Safe backups: consistent SQLite snapshots, verification, pruning rules, restore and reindex."""
import os
import sqlite3
import sys
import tempfile
import threading
from datetime import datetime

_DB_PATH = os.path.join(tempfile.gettempdir(), "safe_backups_api.db")
for _f in (_DB_PATH, _DB_PATH + "-journal"):
    if os.path.exists(_f):
        os.remove(_f)
os.environ["DATABASE_URL"] = f"sqlite:///{_DB_PATH}"
sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..")))

import pytest  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

from app.database import SessionLocal, init_db  # noqa: E402
from app.db_backup import (  # noqa: E402
    BackupError,
    backup_file_best_effort,
    backup_sqlite,
    prune_backups,
    restore_sqlite,
    verify_sqlite,
)
from app.main import app  # noqa: E402
from scripts import backup_databases  # noqa: E402

init_db()
client = TestClient(app)


def _make_db(path, rows=5, wal=False):
    conn = sqlite3.connect(str(path))
    if wal:
        conn.execute("PRAGMA journal_mode = WAL")
    conn.execute("CREATE TABLE notes (id INTEGER PRIMARY KEY, body TEXT)")
    conn.execute("CREATE TABLE accounts (id INTEGER PRIMARY KEY, name TEXT)")
    conn.executemany("INSERT INTO notes (body) VALUES (?)", [(f"note {i}",) for i in range(rows)])
    conn.commit()
    conn.close()


def _ids(path):
    conn = sqlite3.connect(str(path))
    try:
        return [r[0] for r in conn.execute("SELECT id FROM notes ORDER BY id")]
    finally:
        conn.close()


def _leftovers(directory):
    return [name for name in os.listdir(directory) if name.endswith(".tmp") or ".tmp-" in name]


def test_backup_is_a_verified_self_contained_copy(tmp_path):
    src = tmp_path / "notes.db"
    _make_db(src, rows=7, wal=True)
    dest = tmp_path / "backups" / "notes_2026-10-01.db"

    assert backup_sqlite(str(src), str(dest)) == str(dest)

    assert _ids(dest) == list(range(1, 8))
    assert verify_sqlite(str(dest)) == {"notes", "accounts"}
    assert sorted(os.listdir(tmp_path / "backups")) == ["notes_2026-10-01.db"]  # no tmp, -wal or -shm leftovers


@pytest.mark.parametrize("wal", [False, True])
def test_backup_while_another_connection_holds_a_write_transaction(tmp_path, wal):
    src = tmp_path / "notes.db"
    _make_db(src, rows=3, wal=wal)
    writer = sqlite3.connect(str(src), isolation_level=None)
    writer.execute("BEGIN IMMEDIATE")
    writer.execute("INSERT INTO notes (body) VALUES ('uncommitted')")
    try:
        dest = tmp_path / "notes_copy.db"
        backup_sqlite(str(src), str(dest))
    finally:
        writer.execute("COMMIT")
        writer.close()

    # the snapshot holds exactly the committed state and is intact; the writer's row is not half-copied
    assert _ids(dest) == [1, 2, 3]
    assert verify_sqlite(str(dest))
    assert _ids(src) == [1, 2, 3, 4]


def test_backup_during_continuous_writes_is_a_consistent_prefix(tmp_path):
    src = tmp_path / "notes.db"
    _make_db(src, rows=1, wal=True)
    stop = threading.Event()

    def write_forever():
        conn = sqlite3.connect(str(src), timeout=30)
        while not stop.is_set():
            conn.execute("INSERT INTO notes (body) VALUES (?)", ("x" * 2000,))
            conn.commit()
        conn.close()

    thread = threading.Thread(target=write_forever)
    thread.start()
    try:
        for i in range(5):
            dest = tmp_path / f"copy_{i}.db"
            backup_sqlite(str(src), str(dest))
            ids = _ids(dest)
            assert ids == list(range(1, len(ids) + 1))
    finally:
        stop.set()
        thread.join()


def test_unreadable_source_fails_and_keeps_the_previous_backup(tmp_path):
    good = tmp_path / "notes.db"
    _make_db(good)
    dest = tmp_path / "notes_2026-10-01.db"
    backup_sqlite(str(good), str(dest))
    before = dest.read_bytes()

    bad = tmp_path / "broken.db"
    bad.write_bytes(b"this is not a sqlite database" * 100)
    with pytest.raises(BackupError):
        backup_sqlite(str(bad), str(dest))
    with pytest.raises(BackupError):
        backup_sqlite(str(tmp_path / "missing.db"), str(dest))

    assert dest.read_bytes() == before
    assert _leftovers(tmp_path) == []


def test_failed_verification_discards_the_new_copy_and_keeps_the_old_one(tmp_path, monkeypatch):
    src = tmp_path / "notes.db"
    _make_db(src, rows=2)
    dest = tmp_path / "notes_2026-10-01.db"
    backup_sqlite(str(src), str(dest))
    before = dest.read_bytes()

    conn = sqlite3.connect(str(src))
    conn.execute("INSERT INTO notes (body) VALUES ('newer')")
    conn.commit()
    conn.close()

    def corrupt(path, **kwargs):
        raise BackupError("integrity_check failed (simulated)")

    monkeypatch.setattr("app.db_backup.verify_sqlite", corrupt)
    with pytest.raises(BackupError):
        backup_sqlite(str(src), str(dest))

    assert dest.read_bytes() == before
    assert _leftovers(tmp_path) == []


def test_verify_checks_integrity_and_table_list(tmp_path):
    db = tmp_path / "a.db"
    _make_db(db)
    assert verify_sqlite(str(db), min_tables={"notes"}, max_tables={"notes", "accounts", "extra"})
    with pytest.raises(BackupError, match="missing tables"):
        verify_sqlite(str(db), min_tables={"notes", "persons"})
    with pytest.raises(BackupError, match="unexpected tables"):
        verify_sqlite(str(db), max_tables={"notes"})

    torn = tmp_path / "torn.db"
    data = db.read_bytes()
    torn.write_bytes(data[: len(data) // 2] + b"\x00" * (len(data) - len(data) // 2))
    with pytest.raises(BackupError):
        verify_sqlite(str(torn))


def _touch_backups(directory, names):
    for name in names:
        (directory / name).write_bytes(b"x")


def test_prune_only_deletes_files_matching_the_backup_pattern(tmp_path):
    names = [
        "notes_2026-09-01.db", "notes_2026-09-02.db", "notes_2026-09-03.db", "notes_2026-09-04.db",
        "notes_2026-10-05.db",
    ]
    stray = ["notes.db", "notes_2026-09-01.db.bak", "notes_final_2026-09-01.db", "notes_2026-13-45.db",
             "milvus_lite_2026-09-01.db", "notes_2026-09-01.db.1234.tmp", "notes.txt", "notes_2026-09-01"]
    _touch_backups(tmp_path, names + stray)

    deleted = prune_backups(str(tmp_path), "notes", retention_days=7, min_keep=2, now=datetime(2026, 10, 7))

    assert sorted(deleted) == ["notes_2026-09-01.db", "notes_2026-09-02.db", "notes_2026-09-03.db"]
    assert sorted(os.listdir(tmp_path)) == sorted(["notes_2026-09-04.db", "notes_2026-10-05.db"] + stray)


def test_prune_never_goes_below_the_minimum(tmp_path):
    _touch_backups(tmp_path, ["notes_2026-01-01.db", "notes_2026-01-02.db", "notes_2026-01-03.db", "notes_2026-01-04.db"])
    deleted = prune_backups(str(tmp_path), "notes", retention_days=1, now=datetime(2026, 10, 7))  # default min_keep=3
    assert deleted == ["notes_2026-01-01.db"]
    assert prune_backups(str(tmp_path / "missing"), "notes", retention_days=1) == []


def test_run_backup_backs_up_both_and_prunes(tmp_path):
    src = tmp_path / "notes.db"
    _make_db(src)
    vectors = tmp_path / "milvus_lite.db"
    vectors.write_bytes(b"vector data")
    out = tmp_path / "backups"
    out.mkdir()
    old = ["notes_2020-01-0%d.db" % i for i in range(1, 6)]
    _touch_backups(out, old)

    sqlite_backup, milvus_backup = backup_databases.run_backup(
        backup_dir=str(out), retention_days=7, sqlite_path=str(src), milvus_path=str(vectors)
    )

    assert _ids(sqlite_backup) == [1, 2, 3, 4, 5]
    assert open(milvus_backup, "rb").read() == b"vector data"
    assert sorted(n for n in os.listdir(out) if n.startswith("notes_2020")) == old[-2:]  # newest 3 incl. today's kept


def test_failed_sqlite_backup_does_not_prune_old_backups(tmp_path):
    bad = tmp_path / "notes.db"
    bad.write_bytes(b"garbage" * 500)
    out = tmp_path / "backups"
    out.mkdir()
    old = ["notes_2020-01-0%d.db" % i for i in range(1, 6)]
    _touch_backups(out, old)

    sqlite_backup, _ = backup_databases.run_backup(
        backup_dir=str(out), retention_days=1, sqlite_path=str(bad), milvus_path=str(tmp_path / "none.db")
    )

    assert sqlite_backup is None
    assert sorted(os.listdir(out)) == old


def test_vector_store_backup_is_best_effort(tmp_path, monkeypatch):
    src = tmp_path / "notes.db"
    _make_db(src)
    vectors = tmp_path / "milvus_lite.db"
    vectors.write_bytes(b"v" * 100)

    # a file that keeps changing while it is copied is refused...
    calls = {"n": 0}
    real_stat = os.stat

    def moving_stat(path, *args, **kwargs):
        result = real_stat(path, *args, **kwargs)
        if str(path) == str(vectors):
            calls["n"] += 1

            class Fake:
                st_size = result.st_size
                st_mtime_ns = result.st_mtime_ns + calls["n"]

            return Fake
        return result

    monkeypatch.setattr("app.db_backup.os.stat", moving_stat)
    with pytest.raises(BackupError, match="kept changing"):
        backup_file_best_effort(str(vectors), str(tmp_path / "v.db"), attempts=2, retry_delay=0)
    assert _leftovers(tmp_path) == [] and not (tmp_path / "v.db").exists()
    monkeypatch.undo()

    # ...and that must not fail the whole backup: SQLite is still backed up
    monkeypatch.setattr(backup_databases, "backup_file_best_effort", lambda *a, **k: (_ for _ in ()).throw(BackupError("busy")))
    sqlite_backup, milvus_backup = backup_databases.run_backup(
        backup_dir=str(tmp_path / "backups"), sqlite_path=str(src), milvus_path=str(vectors)
    )
    assert sqlite_backup and milvus_backup is None


def test_restore_verifies_takes_a_safety_copy_and_swaps_atomically(tmp_path):
    live = tmp_path / "notes.db"
    _make_db(live, rows=2, wal=True)
    backup = tmp_path / "notes_2026-10-01.db"
    _make_db(backup, rows=6)
    # stale sidecars of the old live database must not be replayed onto the restored file
    (tmp_path / "notes.db-wal").write_bytes(b"stale")
    (tmp_path / "notes.db-shm").write_bytes(b"stale")

    safety = restore_sqlite(str(backup), str(live))

    assert _ids(live) == [1, 2, 3, 4, 5, 6]
    assert _ids(safety) == [1, 2]
    assert os.path.dirname(safety) == str(tmp_path / "pre-restore-backups")
    assert not (tmp_path / "notes.db-wal").exists() and not (tmp_path / "notes.db-shm").exists()
    assert _leftovers(tmp_path) == []


def test_restore_refuses_a_corrupt_backup_and_changes_nothing(tmp_path):
    live = tmp_path / "notes.db"
    _make_db(live, rows=2)
    before = live.read_bytes()
    bad = tmp_path / "notes_2026-10-01.db"
    bad.write_bytes(b"not a database" * 200)

    with pytest.raises(BackupError):
        restore_sqlite(str(bad), str(live))

    assert live.read_bytes() == before
    assert not (tmp_path / "pre-restore-backups").exists()


def test_restore_works_when_the_live_database_is_corrupt(tmp_path):
    live = tmp_path / "notes.db"
    live.write_bytes(b"torn live database" * 300)
    backup = tmp_path / "notes_2026-10-01.db"
    _make_db(backup, rows=4)

    safety = restore_sqlite(str(backup), str(live))

    assert _ids(live) == [1, 2, 3, 4]
    assert open(safety, "rb").read() == b"torn live database" * 300  # the damaged file is kept for forensics


def test_restore_into_an_empty_location(tmp_path):
    backup = tmp_path / "notes_2026-10-01.db"
    _make_db(backup, rows=3)
    live = tmp_path / "fresh" / "notes.db"
    assert restore_sqlite(str(backup), str(live)) is None
    assert _ids(live) == [1, 2, 3]


def test_manual_backup_endpoint_reports_a_failed_backup_and_keeps_last_backup(monkeypatch):
    import scripts.backup_databases as runner

    # the runner is stubbed so no real database file is ever touched
    monkeypatch.setattr(runner, "run_backup", lambda **kw: ("/backups/notes_2026-10-07.db", None))
    good = client.post("/api/backup-settings/run").json()
    assert good["success"] is True and "vector store backup was skipped" in good["message"]
    stamp = client.get("/api/backup-settings").json()["last_backup_at"]
    assert stamp

    monkeypatch.setattr(runner, "run_backup", lambda **kw: (None, "/backups/milvus_lite_2026-10-07.db"))
    bad = client.post("/api/backup-settings/run").json()
    assert bad["success"] is False and "Existing backups were kept" in bad["message"]
    assert bad["sqlite_backup"] is None
    assert client.get("/api/backup-settings").json()["last_backup_at"] == stamp


def test_reindex_rebuilds_every_note_and_reports_failures():
    from scripts.reindex_embeddings import reindex

    account_id = client.post("/api/accounts", json={"name": "Reindex Corp"}).json()["id"]
    note_ids = []
    for title in ("one", "two", "three"):
        # created without embeddings: the embedding side effect is stubbed out
        from app.models.note import Note

        with SessionLocal() as db:
            note = Note(account_id=account_id, title=title, content=title)
            db.add(note)
            db.commit()
            note_ids.append(note.id)

    seen = []
    deleted = []

    def fake_upsert(note, account):
        if note.title == "two":
            raise RuntimeError("ollama down")
        seen.append((note.id, account.name))

    with SessionLocal() as db:
        full = reindex(db, upsert=fake_upsert, has_embeddings=lambda ids: set())
    # the app database is shared with other test modules in a single-process run, so only look at our notes
    def mine(ids):
        return [i for i in ids if i in note_ids]

    assert mine(full["indexed"]) == [note_ids[0], note_ids[2]] and mine(full["failed"]) == [note_ids[1]]
    assert [s for s in seen if s[1] == "Reindex Corp"] == [(note_ids[0], "Reindex Corp"), (note_ids[2], "Reindex Corp")]

    with SessionLocal() as db:
        missing = reindex(db, missing_only=True, upsert=fake_upsert, has_embeddings=lambda ids: {note_ids[0]})
    assert mine(missing["skipped"]) == [note_ids[0]]
    assert mine(missing["indexed"]) == [note_ids[2]]

    with SessionLocal() as db:
        purged = reindex(
            db, upsert=fake_upsert, has_embeddings=lambda ids: set(), purge_orphans=True,
            list_vector_note_ids=lambda: note_ids + [9999], delete_vectors=deleted.append,
        )
    assert purged["purged"] == [9999] and deleted == [9999]


def test_pre_migration_backup_falls_back_to_a_raw_copy_instead_of_crashing_startup(tmp_path, monkeypatch):
    from sqlalchemy import create_engine
    from app.migrations import runner

    live = tmp_path / "notes.db"
    live.write_bytes(b"not quite a database" * 300)
    engine = create_engine(f"sqlite:///{live}")
    monkeypatch.setattr(runner, "_has_user_data", lambda e: True)  # the damaged file cannot be inspected

    target = runner._backup_before_migrating(engine)

    assert open(target, "rb").read() == b"not quite a database" * 300


# --- the backup/restore path follows the configured DATABASE_URL ------------------------------

def test_resolve_sqlite_path_follows_database_url(tmp_path):
    from app.db_backup import default_sqlite_path, resolve_sqlite_path

    target = tmp_path / "custom" / "my.db"
    assert resolve_sqlite_path(f"sqlite:///{target}") == str(target)
    assert resolve_sqlite_path("sqlite:///relative/x.db") == os.path.abspath("relative/x.db")
    # not a file-backed SQLite database: fall back to the legacy default
    assert resolve_sqlite_path("sqlite:///:memory:") == default_sqlite_path()
    assert resolve_sqlite_path("postgresql://u:p@host/db") == default_sqlite_path()
    assert resolve_sqlite_path("sqlite://") == default_sqlite_path()
    assert default_sqlite_path().endswith(os.path.join("database", "structured", "notes.db"))


def test_resolve_defaults_to_the_app_config_value(tmp_path, monkeypatch):
    from app import config
    from app.db_backup import resolve_milvus_path, resolve_sqlite_path

    live = tmp_path / "live.db"
    monkeypatch.setattr(config, "DATABASE_URL", f"sqlite:///{live}")
    monkeypatch.setattr(config, "MILVUS_DATA_PATH", str(tmp_path / "vec"))
    assert resolve_sqlite_path() == str(live)
    assert resolve_milvus_path() == str(tmp_path / "vec" / "milvus_lite.db")


def test_run_backup_uses_database_url_not_the_default_path(tmp_path, monkeypatch):
    from app import config

    live = tmp_path / "elsewhere" / "custom_name.db"
    live.parent.mkdir()
    _make_db(live, rows=3)
    monkeypatch.setattr(config, "DATABASE_URL", f"sqlite:///{live}")
    monkeypatch.setattr(config, "MILVUS_DATA_PATH", str(tmp_path / "no-vectors"))
    out = tmp_path / "backups"

    sqlite_backup, milvus_backup = backup_databases.run_backup(backup_dir=str(out), retention_days=7)

    assert sqlite_backup is not None and os.path.dirname(sqlite_backup) == str(out)
    assert _ids(sqlite_backup) == [1, 2, 3]
    assert milvus_backup is None  # no vector file at the configured location


def test_run_backup_with_unusable_database_url_falls_back_to_the_default(tmp_path, monkeypatch):
    from app import config

    seen = {}
    monkeypatch.setattr(config, "DATABASE_URL", "sqlite:///:memory:")
    monkeypatch.setattr(backup_databases, "backup_database",
                        lambda src, d, base: seen.setdefault("src", src) and None)
    monkeypatch.setattr(backup_databases, "backup_vector_store", lambda *a: None)
    backup_databases.run_backup(backup_dir=str(tmp_path / "b"), retention_days=7)
    assert seen["src"].endswith(os.path.join("database", "structured", "notes.db"))


def test_manual_backup_endpoint_backs_up_the_configured_database(tmp_path, monkeypatch):
    import scripts.backup_databases as runner
    from app import config

    live = tmp_path / "configured.db"
    monkeypatch.setattr(config, "DATABASE_URL", f"sqlite:///{live}")
    seen = {}

    def fake_run_backup(**kw):
        seen.update(kw)
        return ("/backups/notes_2026-10-07.db", None)

    monkeypatch.setattr(runner, "run_backup", fake_run_backup)
    assert client.post("/api/backup-settings/run").json()["success"] is True
    assert seen["sqlite_path"] == str(live)


def test_restore_script_defaults_to_the_database_url_file(tmp_path, monkeypatch, capsys):
    from app import config
    from scripts import restore_database

    live = tmp_path / "configured.db"
    _make_db(live, rows=2)
    good = tmp_path / "notes_2026-10-06.db"
    _make_db(good, rows=5)
    monkeypatch.setattr(config, "DATABASE_URL", f"sqlite:///{live}")
    monkeypatch.setattr(sys, "argv", ["restore_database.py", str(good)])

    assert restore_database.main() == 0
    assert _ids(str(live)) == [1, 2, 3, 4, 5]
    assert str(live) in capsys.readouterr().out
