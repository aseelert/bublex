"""Notes list text filter on the FTS5 trigram index (same results as the old LIKE filter), triggers keep the index
in sync. The SQLite writer rules (fail fast with 503) run in their own process: scenario_db_busy.py."""
import os
import sqlite3
import sys
import tempfile
import subprocess

_DB_PATH = os.path.join(tempfile.gettempdir(), "notes_fts_filter_busy.db")
for _suffix in ("", "-wal", "-shm"):
    if os.path.exists(_DB_PATH + _suffix):
        os.remove(_DB_PATH + _suffix)
os.environ["DATABASE_URL"] = f"sqlite:///{_DB_PATH}"
sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..")))

import pytest  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402
from sqlalchemy import or_, text  # noqa: E402

from app import database  # noqa: E402
from app.database import SessionLocal, init_db  # noqa: E402
from app.main import app  # noqa: E402
from app.models.note import Note  # noqa: E402
from app.services import fts_service  # noqa: E402

init_db()
client = TestClient(app)


@pytest.fixture(scope="module", autouse=True)
def _no_embedding_work_left_behind():
    """Creating notes queues embedding jobs (and failed ones retry later); queue nothing, so no later test
    module in this process sees queued or retrying work or notes left "pending"."""
    from app.services import embedding_queue as eq

    original = eq.embedding_queue.enqueue
    eq.embedding_queue.enqueue = lambda note_ids: None
    yield
    eq.embedding_queue.enqueue = original
    with SessionLocal() as db:
        db.execute(text("UPDATE notes SET embedding_status = NULL WHERE embedding_status = 'pending'"))
        db.commit()


SEED = [
    ("Quarterly review Acme", "Budget and roadmap for the Datenbankmigration"),
    ("Kickoff", "We discussed nimbus.data and Orbit2 integration"),
    ("ACME follow up", "lower case acme and UPPER CASE ACME"),
    ("Sensitive plan", "secret pricing for Harbor Insurance"),
    ("Short", "ab"),
    ("Percent", "growth of 50% and snake_case names"),
    ("Quote", 'He said "hello world" twice'),
]


@pytest.fixture(scope="module")
def account_id():
    account = client.post("/api/accounts", json={"name": "FTS Account"}).json()["id"]
    for title, content in SEED:
        r = client.post(f"/api/accounts/{account}/notes", json={"title": title, "content": content})
        assert r.status_code in (200, 201), r.text
    sensitive = [n for n in client.get(f"/api/accounts/{account}/notes").json() if n["title"] == "Sensitive plan"][0]
    client.put(f"/api/notes/{sensitive['id']}/sensitive")
    return account


def _list(account, term):
    r = client.get(f"/api/accounts/{account}/notes", params={"search": term, "limit": 200})
    assert r.status_code == 200, r.text
    return sorted(n["id"] for n in r.json())


def _old_ilike(account, term):
    with SessionLocal() as db:
        like = f"%{term}%"
        rows = db.query(Note.id).filter(Note.account_id == account).filter(
            or_(Note.title.ilike(like), Note.content.ilike(like))
        ).all()
        return sorted(r[0] for r in rows)


@pytest.mark.parametrize("term", [
    "acme", "ACME", "Acme", "migration", "datenbank", "nimbus.data", "nimbus", "orbit2", "harbor", "pricing",
    "hello world", '"hello', "roadmap for", "50%", "snake_case", "ab", "zz", "kick", "weekly-nothing", "  acme",
])
def test_filter_results_equal_the_old_like_results(account_id, term):
    assert _list(account_id, term) == _old_ilike(account_id, term)


def test_filter_uses_the_index_for_plain_terms(account_id):
    with SessionLocal() as db:
        assert fts_service.substring_filter(db, "acme") is not None
        assert fts_service.substring_filter(db, "ab") is None  # too short for a trigram: LIKE
        assert fts_service.substring_filter(db, "50%") is None  # wildcard characters keep LIKE semantics
        assert fts_service.substring_filter(db, "snake_case") is None


def test_filter_falls_back_to_like_without_the_fts_table(account_id):
    with SessionLocal() as db:
        db.execute(text("DROP TABLE notes_fts"))
        db.commit()
    try:
        assert _list(account_id, "acme") == _old_ilike(account_id, "acme")
        assert len(_list(account_id, "acme")) == 2
    finally:
        with database.engine.begin() as conn:
            fts_service.ensure_fts(conn)
    assert _list(account_id, "acme") == _old_ilike(account_id, "acme")


def test_index_follows_insert_update_and_delete(account_id):
    r = client.post(f"/api/accounts/{account_id}/notes", json={"title": "Trigger probe", "content": "zebrafish alpha"})
    note_id = r.json()["id"]
    assert note_id in _list(account_id, "zebrafish")
    client.put(f"/api/notes/{note_id}", json={"content": "narwhal beta"})
    assert note_id not in _list(account_id, "zebrafish")
    assert note_id in _list(account_id, "narwhal")
    client.put(f"/api/notes/{note_id}", json={"title": "Renamed gizmo"})
    assert note_id in _list(account_id, "gizmo")
    assert client.delete(f"/api/notes/{note_id}").status_code in (200, 204)
    assert _list(account_id, "gizmo") == [] and _list(account_id, "narwhal") == []
    with SessionLocal() as db:
        assert db.execute(text("SELECT count(*) FROM notes_fts WHERE rowid = :i"), {"i": note_id}).scalar() == 0


def test_sensitive_note_exposure_is_unchanged(account_id):
    # the list filter matched sensitive notes by content before and still does; the response shape is unchanged
    ids = _list(account_id, "pricing")
    assert ids == _old_ilike(account_id, "pricing") and len(ids) == 1


def test_writer_rules_scenario_passes_in_its_own_process():
    """The app binds one engine per process and the busy timeout is read at import, so the two-writer scenario
    (background writer holds the lock, request fails fast with 503, ...) runs in a fresh interpreter."""
    scenario = os.path.join(os.path.dirname(__file__), "scenario_db_busy.py")
    result = subprocess.run(
        [sys.executable, "-m", "pytest", "-q", "-W", "ignore", "-p", "no:cacheprovider", scenario],
        capture_output=True, text=True, cwd=os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..")),
    )
    assert result.returncode == 0, result.stdout[-3000:] + result.stderr[-1000:]
