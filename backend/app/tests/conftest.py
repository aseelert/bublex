"""Test session setup: the update check must never fetch from a real git remote, secrets never go into the real
OS credential store, the vector store is a temporary one, and no test reaches a local Ollama (a closed port:
code that forgets to fake the model fails instead of sending test data to it), while tests run."""
import os
import tempfile

os.environ.setdefault("BUBLEX_UPDATE_CHECK_NETWORK", "off")
os.environ["BUBLEX_SECRET_STORE"] = "file"
os.environ["MILVUS_DATA_PATH"] = tempfile.mkdtemp(prefix="bublex_test_milvus_")
os.environ.setdefault("DATABASE_URL", "sqlite:///" + os.path.join(tempfile.mkdtemp(prefix="bublex_test_db_"), "notes.db"))  # modules imported early never touch database/
os.environ["OLLAMA_BASE_URL"] = "http://127.0.0.1:9"

import gc  # noqa: E402
import sqlite3  # noqa: E402
import sys  # noqa: E402
import time  # noqa: E402

import pytest  # noqa: E402

# How long a test's write lock may outlive the test before the test fails. A background worker of the app (the
# embedding queue, for example) may be in the middle of a short write; a session a test forgot to close never lets go.
_LOCK_GRACE_SECONDS = 3.0


def _write_lock_is_free(path: str) -> bool:
    """Can a new connection take the write lock of the SQLite file right now?"""
    probe = sqlite3.connect(path, timeout=0, isolation_level=None)
    try:
        probe.execute("BEGIN IMMEDIATE")
        probe.execute("ROLLBACK")
        return True
    except sqlite3.OperationalError as exc:
        return "locked" not in str(exc) and "busy" not in str(exc)
    finally:
        probe.close()


@pytest.fixture(autouse=True)
def _no_write_lock_left_behind():
    """Fail the test that leaves a write transaction open on the test database.

    All test modules of a run share one SQLite file. A session that wrote something (even a DELETE that matched no
    row) and was neither committed, rolled back nor closed keeps the write lock until Python happens to garbage
    collect it; meanwhile every write of the following tests fails with "database is locked". That made unrelated
    tests fail at random (test_content_guidelines, test_csv_import, test_database_browser_hardening). The check
    points at the test that caused it instead.
    """
    yield
    database = sys.modules.get("app.database")
    if database is None:
        return
    url = database.engine.url
    path = url.database
    if url.get_backend_name() != "sqlite" or not path or path == ":memory:" or not os.path.exists(path):
        return
    deadline = time.monotonic() + _LOCK_GRACE_SECONDS
    while not _write_lock_is_free(path):
        if time.monotonic() >= deadline:
            gc.collect()  # let go of the forgotten session, so the tests after this one are not hit as well
            pytest.fail(
                "This test left a write transaction open on the test database: a session wrote and was not committed, "
                "rolled back or closed (use `with SessionLocal() as db:`). The write lock would make later tests fail "
                "with 'database is locked'.",
                pytrace=False,
            )
        time.sleep(0.05)
