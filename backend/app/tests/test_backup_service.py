"""Key file handling, encrypted backups, listing and verification of backup files (temp files only)."""
import os
import sys
import tempfile

# Never let importing the app configuration point at the real database: other test modules rely on this too.
os.environ.setdefault("DATABASE_URL", f"sqlite:///{os.path.join(tempfile.gettempdir(), 'bublex_backup_unit_tests.db')}")
sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..")))

import sqlite3
import stat
from datetime import datetime, timedelta

import pytest

from app import config
from app.backup_crypto import is_encrypted_file
from app.db_backup import BackupError, prune_backups
from app.services import backup_service as svc

PASS = "a long enough passphrase"


@pytest.fixture(autouse=True)
def _key_in_tmp(tmp_path, monkeypatch):
    monkeypatch.setattr(config, "BACKUP_KEY_FILE", str(tmp_path / "keys" / "backup.key"))
    monkeypatch.delenv(svc.ENV_PASSPHRASE, raising=False)
    svc._verify_cache.clear()


def _db(path, rows=3):
    conn = sqlite3.connect(path)
    conn.execute("CREATE TABLE accounts (id INTEGER PRIMARY KEY, name TEXT)")
    conn.execute("CREATE TABLE notes (id INTEGER PRIMARY KEY, title TEXT)")
    for i in range(rows):
        conn.execute("INSERT INTO notes (title) VALUES (?)", (f"SECRET TITLE {i}",))
    conn.commit()
    conn.close()
    return str(path)


# ---------------------------------------------------------------- key handling

def test_key_file_is_private_and_status_never_contains_the_passphrase(tmp_path):
    backups = tmp_path / "backups"
    backups.mkdir()
    assert svc.key_status() == {"configured": False, "source": None}
    path = svc.save_key_file(PASS, str(backups))
    assert stat.S_IMODE(os.stat(path).st_mode) == 0o600
    assert stat.S_IMODE(os.stat(os.path.dirname(path)).st_mode) == 0o700
    assert svc.key_status() == {"configured": True, "source": "file"}
    assert PASS not in repr(svc.key_status())
    assert svc.load_passphrase() == (PASS, "file")


def test_key_file_inside_the_backup_directory_is_refused(tmp_path, monkeypatch):
    backups = tmp_path / "backups"
    backups.mkdir()
    monkeypatch.setattr(config, "BACKUP_KEY_FILE", str(backups / "sub" / "backup.key"))
    with pytest.raises(BackupError, match="inside the backup directory"):
        svc.save_key_file(PASS, str(backups))
    assert not (backups / "sub").exists()


def test_replacing_a_different_passphrase_needs_confirmation_and_short_ones_are_refused(tmp_path):
    svc.save_key_file(PASS, str(tmp_path / "b"))
    svc.save_key_file(PASS, str(tmp_path / "b"))  # same passphrase again is fine
    with pytest.raises(BackupError, match="different passphrase"):
        svc.save_key_file("a different passphrase", str(tmp_path / "b"))
    assert svc.load_passphrase()[0] == PASS
    svc.save_key_file("a different passphrase", str(tmp_path / "b"), replace=True)
    assert svc.load_passphrase()[0] == "a different passphrase"
    with pytest.raises(BackupError, match="at least"):
        svc.save_key_file("short", str(tmp_path / "b"), replace=True)


def test_environment_passphrase_wins_over_the_file(tmp_path, monkeypatch):
    svc.save_key_file(PASS, str(tmp_path / "b"))
    monkeypatch.setenv(svc.ENV_PASSPHRASE, "from the environment")
    assert svc.load_passphrase() == ("from the environment", "env")
    assert svc.key_status()["source"] == "env"
    with pytest.raises(BackupError, match="environment variable"):
        svc.save_key_file("yet another passphrase", str(tmp_path / "b"), replace=True)


# ---------------------------------------------------------------- encrypted backups

def test_encrypted_sqlite_backup_opens_with_the_passphrase_and_leaves_no_plaintext(tmp_path):
    source = _db(tmp_path / "notes.db", rows=5)
    backups = tmp_path / "backups"
    dest = str(backups / "notes_2026-10-08.db.enc")
    assert svc.backup_sqlite_encrypted(source, dest, PASS) == dest

    assert is_encrypted_file(dest)
    assert os.listdir(backups) == ["notes_2026-10-08.db.enc"]  # no .tmp, no plaintext snapshot in the backup folder
    assert b"SECRET TITLE" not in open(dest, "rb").read()
    assert svc.verify_backup(dest, PASS)["ok"] is True

    wrong = svc.verify_backup(dest, "not the passphrase")
    assert wrong["ok"] is False and wrong["encrypted"] is True and "not the passphrase" not in wrong["message"]
    assert svc.verify_backup(dest)["ok"] is False  # no passphrase given and none stored
    svc.save_key_file(PASS, str(backups))
    assert svc.verify_backup(dest)["ok"] is True  # the stored key is used


def test_encrypted_file_backup_for_the_vector_store(tmp_path):
    source = tmp_path / "milvus_lite.db"
    source.write_bytes(b"vector bytes" * 1000)
    dest = str(tmp_path / "backups" / "milvus_lite_2026-10-08.db.enc")
    svc.backup_file_encrypted(str(source), dest, PASS)
    assert is_encrypted_file(dest) and b"vector bytes" not in open(dest, "rb").read()


def test_a_failed_encrypted_backup_keeps_the_previous_one(tmp_path):
    source = _db(tmp_path / "notes.db")
    dest = str(tmp_path / "backups" / "notes_2026-10-08.db.enc")
    svc.backup_sqlite_encrypted(source, dest, PASS)
    before = open(dest, "rb").read()
    with pytest.raises(BackupError):
        svc.backup_sqlite_encrypted(str(tmp_path / "missing.db"), dest, PASS)
    assert open(dest, "rb").read() == before
    assert sorted(os.listdir(tmp_path / "backups")) == ["notes_2026-10-08.db.enc"]


# ---------------------------------------------------------------- listing

def test_list_backups_shows_type_encryption_integrity_and_safety_copies(tmp_path):
    (tmp_path / "db").mkdir()
    live = _db(tmp_path / "db" / "notes.db")
    backups = tmp_path / "backups"
    backups.mkdir()
    _db(backups / "notes_2026-10-06.db")
    (backups / "notes_2026-10-05.db").write_bytes(b"this is not a database at all" * 10)
    svc.backup_sqlite_encrypted(live, str(backups / "notes_2026-10-07.db.enc"), PASS)
    (backups / "milvus_lite_2026-10-06.db").write_bytes(b"vectors")
    (backups / "random.txt").write_text("ignored")
    (backups / "notes_2026-10-06.db.1234.tmp").write_text("ignored")
    safety = tmp_path / "db" / "pre-restore-backups"
    safety.mkdir()
    _db(safety / "notes.pre-restore-20261008-091500.db")

    unchecked = {e["filename"]: e for e in svc.list_backups(str(backups), live)}
    assert set(unchecked) == {
        "notes_2026-10-06.db", "notes_2026-10-05.db", "notes_2026-10-07.db.enc",
        "milvus_lite_2026-10-06.db", "notes.pre-restore-20261008-091500.db",
    }
    assert unchecked["notes_2026-10-06.db"]["integrity"] == "unchecked"
    assert unchecked["notes_2026-10-07.db.enc"]["encrypted"] is True
    assert unchecked["notes_2026-10-07.db.enc"]["integrity"] == "encrypted"
    assert unchecked["notes.pre-restore-20261008-091500.db"]["source"] == "safety"
    assert unchecked["milvus_lite_2026-10-06.db"]["database_type"] == "milvus"
    assert unchecked["milvus_lite_2026-10-06.db"]["restorable"] is False

    checked = {e["filename"]: e for e in svc.list_backups(str(backups), live, verify=True)}
    assert checked["notes_2026-10-06.db"]["integrity"] == "ok"
    assert checked["notes_2026-10-05.db"]["integrity"] == "failed" and checked["notes_2026-10-05.db"]["restorable"] is False
    assert checked["milvus_lite_2026-10-06.db"]["integrity"] == "unchecked"


def test_list_backups_without_directories(tmp_path):
    assert svc.list_backups(str(tmp_path / "nope"), str(tmp_path / "also-nope" / "notes.db")) == []


# ---------------------------------------------------------------- file name safety

def test_only_listed_backup_names_can_be_selected(tmp_path):
    backups = tmp_path / "backups"
    backups.mkdir()
    _db(backups / "notes_2026-10-06.db")
    (backups / "milvus_lite_2026-10-06.db").write_bytes(b"x")
    live = str(tmp_path / "db" / "notes.db")
    ok = svc.resolve_backup_file("notes_2026-10-06.db", "backup", str(backups), live)
    assert ok == str(backups / "notes_2026-10-06.db")
    for bad, source in [
        ("../notes_2026-10-06.db", "backup"), ("/etc/passwd", "backup"), ("sub/notes_2026-10-06.db", "backup"),
        ("notes_2026-10-06.db\\..\\x", "backup"), (".notes_2026-10-06.db", "backup"), ("", "backup"),
        ("random.db", "backup"), ("milvus_lite_2026-10-06.db", "backup"), ("notes_2026-13-45.sql", "backup"),
        ("notes_2026-10-06.db", "elsewhere"), ("notes_2026-10-06.db", "safety"),
    ]:
        with pytest.raises(BackupError):
            svc.resolve_backup_file(bad, source, str(backups), live)
    with pytest.raises(FileNotFoundError):
        svc.resolve_backup_file("notes_2026-10-01.db", "backup", str(backups), live)


# ---------------------------------------------------------------- retention

def test_retention_counts_plain_and_encrypted_backups_together(tmp_path):
    folder = tmp_path / "b"
    folder.mkdir()
    now = datetime(2026, 10, 20)
    names = [
        "notes_2026-10-01.db", "notes_2026-10-02.db", "notes_2026-10-03.db.enc", "notes_2026-10-18.db.enc",
        "notes_2026-10-19.db.enc", "notes_2026-10-20.db.enc", "milvus_lite_2026-10-01.db", "notes_2026-10-01.db.1.tmp",
    ]
    for name in names:
        (folder / name).write_bytes(b"x")
    deleted = prune_backups(str(folder), "notes", 7, now=now, extension=svc.BACKUP_EXTENSIONS)
    assert sorted(deleted) == ["notes_2026-10-01.db", "notes_2026-10-02.db", "notes_2026-10-03.db.enc"]
    assert (folder / "milvus_lite_2026-10-01.db").exists() and (folder / "notes_2026-10-01.db.1.tmp").exists()


# ---------------------------------------------------------------- command line restore

def _titles_of(path):
    conn = sqlite3.connect(path)
    try:
        return [r[0] for r in conn.execute("SELECT title FROM notes ORDER BY id")]
    finally:
        conn.close()


def test_restore_script_reads_encrypted_backups(tmp_path, monkeypatch, capsys):
    import sys

    from scripts import restore_database

    live = _db(tmp_path / "live.db", rows=1)
    source = _db(tmp_path / "source.db", rows=4)
    encrypted = str(tmp_path / "notes_2026-10-06.db.enc")
    svc.backup_sqlite_encrypted(source, encrypted, PASS)
    passfile = tmp_path / "pass.txt"
    passfile.write_text(PASS + "\n")
    wrongfile = tmp_path / "wrong.txt"
    wrongfile.write_text("not the passphrase\n")

    monkeypatch.setattr(sys, "argv", ["restore_database.py", encrypted, "--db", live, "--passphrase-file", str(wrongfile)])
    assert restore_database.main() == 1
    assert len(_titles_of(live)) == 1  # nothing was changed
    err = capsys.readouterr().err
    assert "nothing was changed" in err and "not the passphrase" not in err

    monkeypatch.setattr(sys, "argv", ["restore_database.py", encrypted, "--db", live, "--check", "--passphrase-file", str(passfile)])
    assert restore_database.main() == 0 and len(_titles_of(live)) == 1  # --check never changes anything

    monkeypatch.setattr(sys, "argv", ["restore_database.py", encrypted, "--db", live, "--passphrase-file", str(passfile)])
    assert restore_database.main() == 0
    assert len(_titles_of(live)) == 4
    assert os.listdir(tmp_path / "pre-restore-backups")  # the previous database was saved

    # without any passphrase source (no tty in the test) it refuses instead of guessing
    monkeypatch.setattr(sys, "argv", ["restore_database.py", encrypted, "--db", live])
    assert restore_database.main() == 1
    assert "encrypted" in capsys.readouterr().err


def test_list_backups_survives_unreadable_directory(tmp_path, monkeypatch):
    from app.services import backup_service

    blocked = tmp_path / "blocked"
    blocked.mkdir()
    real_listdir = backup_service.os.listdir

    def fake_listdir(path):
        if str(path) == str(blocked):
            raise PermissionError(1, "Operation not permitted")
        return real_listdir(path)

    monkeypatch.setattr(backup_service.os, "listdir", fake_listdir)
    assert backup_service.list_backups(str(blocked), str(tmp_path / "notes.db")) == []
