"""Restoring the live database while the engine has it open (private engine and temp files only)."""
import os
import sys
import tempfile

# Never let importing the app configuration point at the real database: other test modules rely on this too.
os.environ.setdefault("DATABASE_URL", f"sqlite:///{os.path.join(tempfile.gettempdir(), 'bublex_backup_unit_tests.db')}")
sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..")))

import sqlite3
import threading

import pytest
from sqlalchemy import create_engine, text

from app.db_backup import BackupError, backup_sqlite
from app.services import backup_service, restore_service

PASS = "a long enough passphrase"


def _make_db(path, notes, backup_dir="/original/backups", encrypt=0):
    conn = sqlite3.connect(path)
    conn.executescript(
        """
        CREATE TABLE accounts (id INTEGER PRIMARY KEY, name TEXT);
        CREATE TABLE notes (id INTEGER PRIMARY KEY, title TEXT);
        CREATE TABLE backup_settings (id INTEGER PRIMARY KEY, backup_directory TEXT, retention_days INTEGER,
                                      encrypt_backups INTEGER DEFAULT 0, created_at TEXT);
        """
    )
    conn.execute("INSERT INTO accounts (name) VALUES ('Acme')")
    for title in notes:
        conn.execute("INSERT INTO notes (title) VALUES (?)", (title,))
    conn.execute("INSERT INTO backup_settings VALUES (1, ?, 7, ?, 'x')", (backup_dir, encrypt))
    conn.commit()
    conn.close()
    return str(path)


def _titles(path):
    conn = sqlite3.connect(path)
    try:
        return [row[0] for row in conn.execute("SELECT title FROM notes ORDER BY id")]
    finally:
        conn.close()


@pytest.fixture
def world(tmp_path):
    """A live database with an open pooled connection, and two backups of other states."""
    (tmp_path / "live").mkdir()
    live = _make_db(tmp_path / "live" / "notes.db", ["live 1", "live 2", "live 3"])
    older = _make_db(tmp_path / "older.db", ["old 1"], backup_dir="/somewhere/else", encrypt=1)
    plain_backup = str(tmp_path / "backups" / "notes_2026-10-01.db")
    os.makedirs(tmp_path / "backups")
    backup_sqlite(older, plain_backup)
    engine = create_engine(f"sqlite:///{live}", connect_args={"check_same_thread": False})
    with engine.connect() as conn:  # leaves a pooled connection on the old file
        assert conn.execute(text("SELECT count(*) FROM notes")).scalar() == 3
    return {"live": live, "backup": plain_backup, "engine": engine, "tmp": tmp_path}


def _noop_upgrade():
    pass


def test_restore_swaps_the_file_keeps_a_safety_copy_and_the_engine_sees_the_new_data(world):
    report = restore_service.restore_backup(
        world["backup"], world["live"], world["engine"], upgrade=_noop_upgrade, requeue=lambda: 1
    )
    assert report["success"] and report["restored_from"] == "notes_2026-10-01.db" and report["encrypted"] is False
    assert report["before"]["notes"] == 3 and report["after"]["notes"] == 1 and report["backup_contents"]["notes"] == 1
    assert report["notes_queued_for_reindex"] == 1
    assert any("Verified" in step for step in report["steps"]) and report["undo"]

    # the app's own engine reads the restored file, not the replaced one
    with world["engine"].connect() as conn:
        assert [r[0] for r in conn.execute(text("SELECT title FROM notes"))] == ["old 1"]
    assert _titles(world["live"]) == ["old 1"]

    # the previous database is saved, complete and readable
    assert _titles(report["safety_copy"]) == ["live 1", "live 2", "live 3"]
    assert os.path.basename(report["safety_copy"]).startswith("notes.pre-restore-")
    assert not os.path.exists(world["live"] + "-wal") and not os.path.exists(world["live"] + ".restore.tmp")
    assert restore_service.last_report() == report and not restore_service.is_restoring()


def test_restore_keeps_the_current_backup_settings(world):
    restore_service.restore_backup(world["backup"], world["live"], world["engine"], upgrade=_noop_upgrade, requeue=lambda: 0)
    conn = sqlite3.connect(world["live"])
    try:
        # the backup said /somewhere/else and encrypt=1; the settings of the running app win
        assert conn.execute("SELECT backup_directory, encrypt_backups, retention_days FROM backup_settings").fetchall() == [("/original/backups", 0, 7)]
    finally:
        conn.close()


def test_restore_from_the_safety_copy_undoes_a_restore(world):
    first = restore_service.restore_backup(world["backup"], world["live"], world["engine"], upgrade=_noop_upgrade, requeue=lambda: 0)
    assert _titles(world["live"]) == ["old 1"]
    second = restore_service.restore_backup(first["safety_copy"], world["live"], world["engine"], upgrade=_noop_upgrade, requeue=lambda: 0)
    assert _titles(world["live"]) == ["live 1", "live 2", "live 3"]
    assert _titles(second["safety_copy"]) == ["old 1"]  # and that can be undone again


def test_a_damaged_backup_changes_nothing(world):
    damaged = world["tmp"] / "backups" / "notes_2026-10-02.db"
    damaged.write_bytes(open(world["backup"], "rb").read()[:200])
    with pytest.raises(BackupError):
        restore_service.restore_backup(str(damaged), world["live"], world["engine"], upgrade=_noop_upgrade, requeue=lambda: 0)
    not_a_notes_db = world["tmp"] / "backups" / "notes_2026-10-03.db"
    conn = sqlite3.connect(not_a_notes_db)
    conn.execute("CREATE TABLE something_else (x)")
    conn.commit()
    conn.close()
    with pytest.raises(BackupError, match="missing tables"):
        restore_service.restore_backup(str(not_a_notes_db), world["live"], world["engine"], upgrade=_noop_upgrade, requeue=lambda: 0)
    assert _titles(world["live"]) == ["live 1", "live 2", "live 3"]
    assert not os.path.exists(os.path.join(os.path.dirname(world["live"]), "pre-restore-backups"))
    assert not restore_service.is_restoring()


def test_encrypted_backup_needs_the_right_passphrase_and_leaves_no_plaintext(world, tmp_path):
    encrypted = str(world["tmp"] / "backups" / "notes_2026-10-04.db.enc")
    backup_service.backup_sqlite_encrypted(world["backup"], encrypted, PASS)

    with pytest.raises(BackupError, match="passphrase is required"):
        restore_service.restore_backup(encrypted, world["live"], world["engine"], upgrade=_noop_upgrade, requeue=lambda: 0)
    with pytest.raises(BackupError, match="wrong passphrase") as wrong:
        restore_service.restore_backup(encrypted, world["live"], world["engine"], passphrase="not the one", upgrade=_noop_upgrade, requeue=lambda: 0)
    assert "not the one" not in str(wrong.value)
    assert _titles(world["live"]) == ["live 1", "live 2", "live 3"]

    leftovers_before = {p for p in os.listdir(os.path.dirname(tmp_path)) if p.startswith("bublex-restore-")}
    report = restore_service.restore_backup(encrypted, world["live"], world["engine"], passphrase=PASS, upgrade=_noop_upgrade, requeue=lambda: 0)
    assert report["encrypted"] is True and _titles(world["live"]) == ["old 1"]
    assert PASS not in repr(report)
    import tempfile
    assert not [p for p in os.listdir(tempfile.gettempdir()) if p.startswith("bublex-restore-")] or leftovers_before


def test_failed_upgrade_after_the_swap_rolls_back_to_the_previous_database(world):
    def broken_upgrade():
        raise RuntimeError("migration exploded")

    with pytest.raises(restore_service.RestoreFailed) as failure:
        restore_service.restore_backup(world["backup"], world["live"], world["engine"], upgrade=broken_upgrade, requeue=lambda: 0)
    assert failure.value.rolled_back is True and "migration exploded" in str(failure.value)
    assert _titles(world["live"]) == ["live 1", "live 2", "live 3"]
    with world["engine"].connect() as conn:
        assert conn.execute(text("SELECT count(*) FROM notes")).scalar() == 3
    assert failure.value.safety_copy and os.path.exists(failure.value.safety_copy)
    assert not restore_service.is_restoring()


def test_search_index_failure_does_not_undo_a_successful_restore(world):
    def broken_requeue():
        raise RuntimeError("ollama is down")

    report = restore_service.restore_backup(world["backup"], world["live"], world["engine"], upgrade=_noop_upgrade, requeue=broken_requeue)
    assert report["success"] and report["notes_queued_for_reindex"] == 0
    assert any("Reindex all" in step for step in report["steps"])
    assert _titles(world["live"]) == ["old 1"]


def test_not_enough_disk_space_is_reported_before_anything_changes(world, monkeypatch):
    class Usage:
        free = 1024

    monkeypatch.setattr(restore_service.shutil, "disk_usage", lambda path: Usage)
    with pytest.raises(BackupError, match="free disk space"):
        restore_service.restore_backup(world["backup"], world["live"], world["engine"], upgrade=_noop_upgrade, requeue=lambda: 0)
    assert _titles(world["live"]) == ["live 1", "live 2", "live 3"]


def test_only_one_restore_runs_at_a_time(world):
    started, release = threading.Event(), threading.Event()
    result = {}

    def slow_upgrade():
        started.set()
        release.wait(10)

    def run():
        result["report"] = restore_service.restore_backup(world["backup"], world["live"], world["engine"], upgrade=slow_upgrade, requeue=lambda: 0)

    worker = threading.Thread(target=run)
    worker.start()
    assert started.wait(10)
    assert restore_service.is_restoring()
    with pytest.raises(BackupError, match="already running"):
        restore_service.restore_backup(world["backup"], world["live"], world["engine"], upgrade=_noop_upgrade, requeue=lambda: 0)
    release.set()
    worker.join(10)
    assert result["report"]["success"] and not restore_service.is_restoring()
