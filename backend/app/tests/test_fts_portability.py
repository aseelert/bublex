"""A keyword index (notes_fts) this SQLite cannot open is rebuilt, and no note is lost.

A database made on a newer SQLite names the tokenizer option ``remove_diacritics`` (SQLite 3.45+). SQLite 3.40
(Debian bookworm, the Docker image) cannot construct it: every read of notes_fts, every note write (triggers)
and even DROP TABLE fail with "error in tokenizer constructor". The tests write an option no SQLite knows into the
schema, so they show the same failure on every SQLite version.
"""
import importlib.util
import re
import shutil
import sqlite3
import subprocess
import sys
from pathlib import Path

import pytest
from sqlalchemy import create_engine, text

from app.services import fts_service

BACKEND = Path(__file__).resolve().parents[2]
ROOT = BACKEND.parent
EXAMPLE_DB = BACKEND / "app" / "starter" / "example.db"
UNKNOWN_TOKENIZER = "trigram case_sensitive 0 bublex_unknown_option 1"


def _break_tokenizer(db_path) -> None:
    """Write a tokenizer this SQLite cannot construct into the notes_fts schema entry (as a newer SQLite would)."""
    conn = sqlite3.connect(db_path)
    try:
        conn.execute("PRAGMA writable_schema = ON")
        conn.execute(
            "UPDATE sqlite_master SET sql = :sql WHERE type = 'table' AND name = 'notes_fts'",
            {"sql": f"CREATE VIRTUAL TABLE notes_fts USING fts5(title, content, tags, tokenize = '{UNKNOWN_TOKENIZER}')"},
        )
        conn.commit()
    finally:
        conn.close()
    conn = sqlite3.connect(db_path)
    try:
        with pytest.raises(sqlite3.OperationalError, match="tokenizer"):
            conn.execute("SELECT count(*) FROM notes_fts").fetchall()
    finally:
        conn.close()


def _small_db(path):
    engine = create_engine(f"sqlite:///{path}")
    with engine.begin() as conn:
        conn.execute(text("CREATE TABLE notes (id INTEGER PRIMARY KEY, title TEXT, content TEXT, deleted_at DATETIME)"))
        conn.execute(text("CREATE TABLE note_tags (id INTEGER PRIMARY KEY, note_id INTEGER, tag_name TEXT)"))
        assert fts_service.ensure_fts(conn)
        conn.execute(text("INSERT INTO notes (id, title, content) VALUES (1, 'Datenbankmigration', 'Pilot with Acme Retail')"))
        conn.execute(text("INSERT INTO notes (id, title, content) VALUES (2, 'Site visit', 'Bluefield Energy data centre')"))
        conn.execute(text("INSERT INTO note_tags (note_id, tag_name) VALUES (2, 'onsite')"))
    engine.dispose()


def test_an_unreadable_index_is_removed_and_rebuilt_without_touching_notes(tmp_path, caplog):
    path = tmp_path / "notes.db"
    _small_db(path)
    _break_tokenizer(path)

    engine = create_engine(f"sqlite:///{path}")
    try:
        with engine.connect() as conn:
            assert fts_service.fts_search(conn, "migration") is None      # unreadable: the search falls back to LIKE
        assert fts_service.drop_unreadable_fts_at_startup(engine) is True
        assert "cannot be opened by SQLite" in caplog.text
        with engine.connect() as conn:
            names = {r[0] for r in conn.execute(text("SELECT name FROM sqlite_master"))}
            assert not {n for n in names if n.startswith("notes_fts")}   # table, internal tables and triggers are gone
            conn.execute(text("UPDATE notes SET title = 'Datenbankmigration v2' WHERE id = 1"))   # note writes work again
            conn.commit()

        with engine.begin() as conn:
            assert fts_service.ensure_fts(conn)
        with engine.connect() as conn:
            assert [r[0] for r in conn.execute(text("SELECT id FROM notes ORDER BY id"))] == [1, 2]
            assert [hit[0] for hit in fts_service.fts_search(conn, "migration")] == [1]
            assert [hit[0] for hit in fts_service.fts_search(conn, "onsite")] == [2]
            sql = conn.execute(text("SELECT sql FROM sqlite_master WHERE name = 'notes_fts'")).scalar()
            assert UNKNOWN_TOKENIZER not in sql and "trigram" in sql
            assert conn.execute(text("PRAGMA integrity_check")).scalar() == "ok"
            status = fts_service.fts_status(conn)
            assert status["available"] and status["in_sync"] and status["indexed_notes"] == 2
        # the triggers are back: a new note is found
        with engine.begin() as conn:
            conn.execute(text("INSERT INTO notes (id, title, content) VALUES (3, 'Harbor Insurance renewal', '')"))
        with engine.connect() as conn:
            assert [hit[0] for hit in fts_service.fts_search(conn, "renewal")] == [3]
        # nothing to do the second time
        assert fts_service.drop_unreadable_fts_at_startup(engine) is False
    finally:
        engine.dispose()


def test_ensure_fts_repairs_on_its_own(tmp_path):
    """The admin rebuild (POST /api/admin/search/rebuild-fts) and migration 0013 go through ensure_fts."""
    path = tmp_path / "notes.db"
    _small_db(path)
    _break_tokenizer(path)
    engine = create_engine(f"sqlite:///{path}")
    try:
        with engine.begin() as conn:
            assert fts_service.ensure_fts(conn)
        with engine.connect() as conn:
            assert [hit[0] for hit in fts_service.fts_search(conn, "Bluefield")] == [2]
    finally:
        engine.dispose()


def test_a_readable_index_is_left_alone(tmp_path):
    path = tmp_path / "notes.db"
    _small_db(path)
    engine = create_engine(f"sqlite:///{path}")
    try:
        with engine.connect() as conn:
            before = conn.execute(text("SELECT sql FROM sqlite_master WHERE name = 'notes_fts'")).scalar()
        assert fts_service.drop_unreadable_fts_at_startup(engine) is False
        with engine.connect() as conn:
            assert conn.execute(text("SELECT sql FROM sqlite_master WHERE name = 'notes_fts'")).scalar() == before
    finally:
        engine.dispose()


def test_the_example_data_with_an_unreadable_index_starts_and_keeps_every_note(tmp_path):
    """The real start (scripts/init_db.py) on the shipped example data, as when it is loaded on an older SQLite."""
    path = tmp_path / "notes.db"
    shutil.copy(EXAMPLE_DB, path)
    conn = sqlite3.connect(path)
    notes_before = conn.execute("SELECT id, title, content FROM notes ORDER BY id").fetchall()
    conn.close()
    _break_tokenizer(path)

    done = subprocess.run([sys.executable, str(BACKEND / "scripts" / "init_db.py"), "--db", str(path)],
                          capture_output=True, text=True, cwd=BACKEND, timeout=300)
    assert done.returncode == 0 and "State: ok" in done.stdout, done.stdout + done.stderr

    conn = sqlite3.connect(path)
    try:
        assert conn.execute("SELECT id, title, content FROM notes ORDER BY id").fetchall() == notes_before
        assert conn.execute("SELECT count(*) FROM notes_fts").fetchone()[0] == len(notes_before)
        assert conn.execute("SELECT count(*) FROM notes_fts WHERE notes_fts MATCH '\"Acme\"'").fetchone()[0] > 0
        assert conn.execute("PRAGMA integrity_check").fetchone()[0] == "ok"
        assert UNKNOWN_TOKENIZER not in conn.execute("SELECT sql FROM sqlite_master WHERE name = 'notes_fts'").fetchone()[0]
    finally:
        conn.close()


def _check_upgrade():
    spec = importlib.util.spec_from_file_location("check_upgrade_portable", ROOT / "scripts" / "release" / "check_upgrade.py")
    module = importlib.util.module_from_spec(spec)
    sys.modules["check_upgrade_portable"] = module      # dataclasses look the module up while the file loads
    spec.loader.exec_module(module)
    return module


def test_the_upgrade_check_restores_a_snapshot_with_an_unknown_tokenizer(tmp_path):
    check_upgrade = _check_upgrade()
    snapshot = tmp_path / "v9.9.9.sql"
    snapshot.write_text(
        "BEGIN TRANSACTION;\n"
        "CREATE TABLE notes (id INTEGER PRIMARY KEY, title TEXT);\n"
        "INSERT INTO notes VALUES(1, 'Kick-off with Acme Retail');\n"
        f"CREATE VIRTUAL TABLE notes_fts USING fts5(title, content, tags, tokenize = '{UNKNOWN_TOKENIZER}');\n"
        "INSERT INTO \"notes_fts\"(rowid, title, content, tags) VALUES(1, 'Kick-off with Acme Retail', '', 'pilot');\n"
        "COMMIT;\n",
        encoding="utf-8",
    )
    target = tmp_path / "notes.db"
    notes = check_upgrade.restore_sql(snapshot, target)
    assert len(notes) == 1 and UNKNOWN_TOKENIZER in notes[0]
    conn = sqlite3.connect(target)
    try:
        assert conn.execute("SELECT rowid FROM notes_fts WHERE notes_fts MATCH '\"Acme\"'").fetchall() == [(1,)]
        sql = conn.execute("SELECT sql FROM sqlite_master WHERE name = 'notes_fts'").fetchone()[0]
        assert re.search(r"tokenize = 'trigram case_sensitive 0[^']*'", sql) and UNKNOWN_TOKENIZER not in sql
    finally:
        conn.close()
    # a snapshot this SQLite can read is restored unchanged
    same = tmp_path / "same.sql"
    same.write_text(snapshot.read_text(encoding="utf-8").replace(UNKNOWN_TOKENIZER, "trigram case_sensitive 0"), encoding="utf-8")
    assert check_upgrade.restore_sql(same, tmp_path / "same.db") == []
