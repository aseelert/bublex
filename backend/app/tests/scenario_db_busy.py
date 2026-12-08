"""Two-writer scenario for the SQLite busy rules (run by test_notes_fts_filter_and_busy.py in its own process,
because the busy timeout is read when app.database is imported)."""
import os
import sqlite3
import sys
import tempfile
import threading
import time

_DB_PATH = os.path.join(tempfile.gettempdir(), "scenario_db_busy.db")
for _suffix in ("", "-wal", "-shm"):
    if os.path.exists(_DB_PATH + _suffix):
        os.remove(_DB_PATH + _suffix)
os.environ["DATABASE_URL"] = f"sqlite:///{_DB_PATH}"
os.environ["BUBLEX_DB_BUSY_TIMEOUT_MS"] = "800"  # short, so the test is quick; production default is 5000
sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..")))

import pytest  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

from app import database  # noqa: E402
from app.database import SessionLocal, init_db  # noqa: E402
from app.main import app  # noqa: E402
from app.models.note import Note  # noqa: E402

init_db()
client = TestClient(app)


@pytest.fixture(scope="module")
def account_id():
    return client.post("/api/accounts", json={"name": "Busy Account"}).json()["id"]


def test_interactive_busy_timeout_is_short_and_background_is_long():
    with database.engine.connect() as conn:
        assert conn.exec_driver_sql("PRAGMA busy_timeout").scalar() == 800
    with database.background_engine.connect() as conn:
        assert conn.exec_driver_sql("PRAGMA busy_timeout").scalar() == database.BACKGROUND_BUSY_TIMEOUT_MS >= 30000


def test_begin_immediate_takes_the_write_lock_at_once():
    with database.engine.connect() as conn:
        database.begin_immediate(conn)
        other = sqlite3.connect(_DB_PATH, timeout=0.05)
        try:
            with pytest.raises(sqlite3.OperationalError):
                other.execute("BEGIN IMMEDIATE")
        finally:
            other.close()
        conn.rollback()


def test_request_fails_fast_with_503_while_a_background_writer_holds_the_lock(account_id):
    holder = sqlite3.connect(_DB_PATH, timeout=30, isolation_level=None)
    holder.execute("BEGIN IMMEDIATE")  # the background writer is mid-transaction
    try:
        started = time.monotonic()
        r = client.post(f"/api/accounts/{account_id}/notes", json={"title": "Blocked", "content": "x"})
        elapsed = time.monotonic() - started
    finally:
        holder.execute("ROLLBACK")
        holder.close()
    assert r.status_code == 503, r.text
    assert "busy" in r.json()["detail"].lower() and r.headers.get("Retry-After")
    assert elapsed < 5, elapsed  # fails after the busy timeout, never the old 30 s
    # and the app works again once the lock is released
    assert client.post(f"/api/accounts/{account_id}/notes", json={"title": "After", "content": "x"}).status_code in (200, 201)


def test_background_writer_waits_for_a_short_interactive_write():
    from app.services.embedding_queue import update_status

    with SessionLocal() as db:
        note_id = db.query(Note.id).first()[0]
    holder = sqlite3.connect(_DB_PATH, timeout=30, isolation_level=None, check_same_thread=False)
    holder.execute("BEGIN IMMEDIATE")
    threading.Timer(1.2, lambda: (holder.execute("COMMIT"), holder.close())).start()
    with database.BackgroundSessionLocal() as bg:
        started = time.monotonic()
        update_status(bg, [note_id], {"embedding_status": "pending"})  # waits (long timeout), does not fail
        assert time.monotonic() - started >= 1.0
