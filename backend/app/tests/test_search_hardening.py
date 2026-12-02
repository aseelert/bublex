"""Hybrid search hardening: index cleaning, score normalisation, re-embed job, FTS availability.

No Ollama needed. Milvus-touching tests use a real Milvus Lite file in a temp dir with fake vectors.
"""
import base64
import math
import os
import random
import sys
import tempfile
import threading
import time

_DB_PATH = os.path.join(tempfile.gettempdir(), "search_hardening.db")
if os.path.exists(_DB_PATH):
    os.remove(_DB_PATH)
os.environ["DATABASE_URL"] = f"sqlite:///{_DB_PATH}"
sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..")))

import pytest  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402
from sqlalchemy import text  # noqa: E402

import app.api.notes as notes_api  # noqa: E402
import app.config as config_module  # noqa: E402
from app.database import SessionLocal, engine, init_db  # noqa: E402
from app.main import app  # noqa: E402
from app.services import fts_service, reindex_job  # noqa: E402
from app.services import milvus_service as milvus_module  # noqa: E402
from app.services.fts_service import clean_for_index, ensure_fts, ensure_fts_at_startup, fts_search, fts_status, rebuild_fts  # noqa: E402
from app.services.milvus_service import MilvusService  # noqa: E402

init_db()
notes_api._upsert_note_embedding = lambda *args, **kwargs: None
client = TestClient(app)

DIM = 1024


def _vector(seed):
    rng = random.Random(seed)
    return [rng.gauss(0, 1) for _ in range(DIM)]


def _account(name):
    return client.post("/api/accounts", json={"name": name}).json()["id"]


def _note(account_id, title, content="", **extra):
    response = client.post(f"/api/accounts/{account_id}/notes", json={"title": title, "content": content, **extra})
    assert response.status_code == 201, response.text
    return response.json()["id"]


def _fts_content(note_id):
    with SessionLocal() as db:
        return db.execute(text("SELECT content FROM notes_fts WHERE rowid = :i"), {"i": note_id}).scalar()


def _image_payload(size=200_000):
    return base64.b64encode(random.Random(1).randbytes(size)).decode()


# ---------------------------------------------------------------- (1) index cleaning

def test_clean_for_index_strips_data_uris_long_tokens_and_control_chars():
    payload = _image_payload(2000)
    cleaned = clean_for_index(f"before ![shot](data:image/png;base64,{payload}) after\x00 x")
    assert "base64" not in cleaned and payload[:40] not in cleaned
    assert "before" in cleaned and "after" in cleaned and "\x00" not in cleaned
    assert "![shot](" in cleaned  # alt text stays searchable

    assert "A" * 300 not in clean_for_index("keep " + "A" * 300 + " words")
    assert clean_for_index("keep " + "A" * 300 + " words").split() == ["keep", "words"]
    assert clean_for_index("plain text, nimbus.data and a short url https://example.com/a?b=c") == (
        "plain text, nimbus.data and a short url https://example.com/a?b=c"
    )
    assert clean_for_index(None) == "" and clean_for_index("") == ""


def test_notes_with_inline_images_are_indexed_without_the_image_data():
    account = _account("FTS Images")
    payload = _image_payload()
    content = f"Kickoff notes about quokkas.\n\n![screenshot](data:image/png;base64,{payload})\n\nFollow-up on wombats."
    note_id = _note(account, "Image note", content)

    indexed = _fts_content(note_id)
    assert len(indexed) < 200  # the 270 kB data URI is not in the index
    with SessionLocal() as db:
        assert [nid for nid, _ in fts_search(db, "quokkas", note_ids={note_id})] == [note_id]
        assert [nid for nid, _ in fts_search(db, "wombats", note_ids={note_id})] == [note_id]
        assert fts_search(db, payload[1000:1040], note_ids={note_id}) == []  # image bytes are not searchable noise

    # An edit that keeps the image keeps the index clean; the stored note still holds the full content.
    response = client.put(f"/api/notes/{note_id}", json={"content": content + "\nAdded numbats."})
    assert response.status_code == 200, response.text
    assert len(_fts_content(note_id)) < 220 and "numbats" in _fts_content(note_id)
    assert payload in client.get(f"/api/notes/{note_id}").json()["content"]


def test_rebuild_and_backfill_use_the_same_cleaning():
    account = _account("FTS Image Rebuild")
    payload = _image_payload(50_000)
    note_id = _note(account, "Backfill note", f"alpacas ![x](data:image/jpeg;base64,{payload}) llamas")
    # Simulate rows written by older code or raw SQL: the raw content in the index.
    with SessionLocal() as db:
        db.execute(
            text("UPDATE notes_fts SET content = (SELECT content FROM notes WHERE id = :i) WHERE rowid = :i"), {"i": note_id}
        )
        db.commit()
        assert len(_fts_content(note_id)) > 50_000

        rebuild_fts(db)
        db.commit()
    assert len(_fts_content(note_id)) < 100
    # Table dropped and recreated (the backfill path) is cleaned as well.
    with engine.begin() as conn:
        conn.execute(text("DROP TABLE notes_fts"))
        assert ensure_fts(conn) is True
    assert len(_fts_content(note_id)) < 100 and "llamas" in _fts_content(note_id)


def test_raw_sql_note_with_data_uri_never_gets_the_raw_blob_indexed():
    account = _account("FTS Raw SQL")
    note_id = _note(account, "Raw sql", "plain")
    with SessionLocal() as db:
        db.execute(
            text("UPDATE notes SET content = :c WHERE id = :i"),
            {"c": f"words ![x](data:image/png;base64,{_image_payload(30_000)})", "i": note_id},
        )
        db.commit()
    assert len(_fts_content(note_id) or "") < 100  # bulk/raw writes skip the ORM hook: blank, never the blob
    with SessionLocal() as db:
        rebuild_fts(db)
        db.commit()
    assert "words" in _fts_content(note_id)


# ---------------------------------------------------------------- (2) score normalisation and thresholds

@pytest.fixture
def lite(tmp_path, monkeypatch):
    from pymilvus import connections

    try:
        connections.disconnect("default")
    except Exception:  # noqa: BLE001
        pass
    monkeypatch.setattr(milvus_module, "MILVUS_DATA_PATH", str(tmp_path))
    yield MilvusService()
    try:
        connections.disconnect("default")
    except Exception:  # noqa: BLE001
        pass


def _chunk(index, vector):
    return {"chunk_index": index, "title": "t", "chunk_text": f"chunk {index}", "embedding": vector}


def test_unnormalised_vectors_still_score_between_zero_and_one(lite):
    # Wildly different magnitudes: an endpoint that returns raw (non-unit) vectors.
    base = {1: _vector(1), 2: _vector(2), 3: _vector(3)}
    scales = {1: 1000.0, 2: 0.001, 3: 37.0}
    for note_id, vector in base.items():
        lite.insert_embeddings(note_id, 5, [_chunk(0, [v * scales[note_id] for v in vector])])
    lite.insert_embedding(4, 5, [v * 250.0 for v in base[1]], chunk_index=0, title="single")  # the single-chunk path

    for query_scale in (1.0, 0.0005, 9000.0):
        hits = lite.search([v * query_scale for v in base[1]], limit=10, output_fields=["note_id"])
        assert hits and all(0.0 <= hit["score"] <= 1.0 for hit in hits), hits
        by_note = {hit["note_id"]: hit["score"] for hit in hits}
        assert by_note[1] == pytest.approx(1.0, abs=1e-4)  # same direction => cosine 1, whatever the magnitudes
        assert by_note[4] == pytest.approx(1.0, abs=1e-4)
        assert by_note[2] < 0.4 and by_note[3] < 0.4  # unrelated random directions stay below the default cut-off

    stored = lite.get_chunks_for_note(2, output_fields=["embedding"])[0]["embedding"]
    assert math.sqrt(sum(v * v for v in stored)) == pytest.approx(1.0, abs=1e-4)


def test_score_thresholds_are_overridable_from_the_environment(monkeypatch):
    assert 0.0 <= config_module.SEARCH_MIN_SCORE <= 1.0 and 0.0 <= config_module.SEARCH_MIN_SCORE_TEAM <= 1.0
    monkeypatch.setenv("SEARCH_TEST_SCORE", "0.55")
    assert config_module._env_score("SEARCH_TEST_SCORE", 0.4) == 0.55
    monkeypatch.delenv("SEARCH_TEST_SCORE")
    assert config_module._env_score("SEARCH_TEST_SCORE", 0.4) == 0.4
    for bad in ("abc", "1.5", "-0.1", "nan", ""):
        monkeypatch.setenv("SEARCH_TEST_SCORE", bad)
        assert config_module._env_score("SEARCH_TEST_SCORE", 0.25) == 0.25, bad


def test_config_reads_the_search_env_vars_at_import():
    import subprocess

    env = dict(os.environ, SEARCH_MIN_SCORE="0.5", SEARCH_MIN_SCORE_TEAM="0.1")
    code = "import app.config as c; print(c.SEARCH_MIN_SCORE, c.SEARCH_MIN_SCORE_TEAM)"
    backend_dir = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
    result = subprocess.run([sys.executable, "-c", code], cwd=backend_dir, env=env, capture_output=True, text=True, timeout=60)
    assert result.stdout.split() == ["0.5", "0.1"], result.stderr


# ---------------------------------------------------------------- (3) re-embed job

@pytest.fixture
def job_env(monkeypatch):
    """Deterministic job: fake per-note embedding, fake stale cleanup, jobs reset between tests."""
    calls = {"upserted": [], "stale_valid": None}
    gate = threading.Event()
    gate.set()
    fail_for = set()

    def fake_upsert(note, account):
        gate.wait(10)
        if note.id in fail_for:
            raise RuntimeError("ollama is down")
        calls["upserted"].append(note.id)

    def fake_stale(self, valid_ids, batch_size=200):
        calls["stale_valid"] = set(valid_ids)
        return [9001, 9002]

    monkeypatch.setattr(notes_api, "_upsert_note_embedding", fake_upsert)
    monkeypatch.setattr(MilvusService, "delete_stale_notes", fake_stale)
    reindex_job.wait(10)
    reindex_job._state.clear()
    reindex_job._state["status"] = "idle"
    yield calls, gate, fail_for
    gate.set()
    reindex_job.wait(10)


def _wait_for_job(timeout=15):
    deadline = time.time() + timeout
    while time.time() < deadline:
        status = client.get("/api/admin/search/rebuild-vectors/status").json()
        if status["status"] != "running":
            return status
        time.sleep(0.05)
    raise AssertionError("re-embed job did not finish")


def test_reembed_runs_as_a_background_job_with_progress_and_stale_cleanup(job_env):
    calls, gate, fail_for = job_env
    assert client.get("/api/admin/search/rebuild-vectors/status").json()["status"] == "idle"

    account = _account("Reembed Job")
    note_ids = [_note(account, f"Reembed {i}", "x") for i in range(3)]
    calls["upserted"].clear()  # creating the notes already went through the (faked) embedding hook
    gate.clear()  # hold the job so it can be observed running
    fail_for.add(note_ids[1])

    response = client.post("/api/admin/search/rebuild-vectors", params={"mode": "reembed"})
    assert response.status_code == 202, response.text
    job = response.json()
    assert job["status"] == "running" and job["mode"] == "reembed" and job["job_id"]

    # Second start while running is refused; the endpoint returned without waiting for the work.
    assert client.post("/api/admin/search/rebuild-vectors", params={"mode": "reembed"}).status_code == 409
    assert client.get("/api/admin/search/status").json()["reembed_job"]["status"] == "running"

    gate.set()
    done = _wait_for_job()
    assert done["status"] == "completed" and done["job_id"] == job["job_id"]
    total = done["total"]
    assert total >= 3 and done["processed"] == total
    assert done["failed"] == 1 and done["succeeded"] == total - 1
    assert done["failures"] == [{"note_id": note_ids[1], "error": "ollama is down"}]
    assert note_ids[0] in calls["upserted"] and note_ids[2] in calls["upserted"] and note_ids[1] not in calls["upserted"]
    assert done["stale_removed"] == 2 and done["stale_note_ids"] == [9001, 9002]
    assert set(note_ids) <= calls["stale_valid"]  # only notes that still exist are kept

    # A finished job can be followed by a new one.
    assert client.post("/api/admin/search/rebuild-vectors", params={"mode": "reembed"}).status_code == 202
    assert _wait_for_job()["status"] == "completed"


def test_reembed_job_reports_a_fatal_error_instead_of_crashing(job_env, monkeypatch):
    def broken_factory():
        raise RuntimeError("database unavailable")

    reindex_job.start_reembed(session_factory=broken_factory)
    status = _wait_for_job()
    assert status["status"] == "failed" and "database unavailable" in status["error"]


def test_delete_stale_notes_removes_only_chunks_of_missing_notes(lite):
    for note_id in (1, 2, 3):
        lite.insert_embeddings(note_id, 5, [_chunk(0, _vector(note_id)), _chunk(1, _vector(note_id + 10))])
    assert lite.count_chunks() == 6

    removed = lite.delete_stale_notes({1, 3})
    assert removed == [2]
    assert lite.count_chunks() == 4
    assert lite.list_note_ids() and set(lite.list_note_ids()) == {1, 3}
    assert lite.delete_stale_notes({1, 3}) == []  # idempotent


def test_delete_stale_notes_does_not_create_a_missing_collection(lite):
    assert lite.delete_stale_notes({1}) == []
    assert lite.vector_status()["exists"] is False


# ---------------------------------------------------------------- (4) FTS availability at startup

@pytest.fixture
def restore_fts():
    yield
    with engine.begin() as conn:
        ensure_fts(conn)


def _drop_fts():
    with engine.begin() as conn:
        for name in list(fts_service._TRIGGERS):
            conn.execute(text(f"DROP TRIGGER IF EXISTS {name}"))
        conn.execute(text("DROP TABLE IF EXISTS notes_fts"))


def test_startup_creates_a_missing_fts_table_and_backfills_it(restore_fts):
    account = _account("FTS Startup")
    note_id = _note(account, "Startup backfill", "narwhals swim", tags=["arctic"])
    _drop_fts()  # as if migration 0013 had been recorded on a build without FTS5
    with SessionLocal() as db:
        before = fts_status(db)
        assert before["table_exists"] is False and before["available"] is False and before["mode"] == "like_fallback"
        assert before["supported"] is True and "created on the next start" in before["reason"]

    status = ensure_fts_at_startup(engine)
    assert status["available"] and status["mode"] == "fts5" and status["in_sync"]
    assert status["triggers"] == status["expected_triggers"]
    with SessionLocal() as db:
        assert [nid for nid, _ in fts_search(db, "narwhals", note_ids={note_id})] == [note_id]
        assert [nid for nid, _ in fts_search(db, "arctic", note_ids={note_id})] == [note_id]


def test_startup_survives_a_build_without_fts5_and_search_falls_back(restore_fts, monkeypatch):
    account = _account("FTS Unsupported")
    note_id = _note(account, "Fallback probe", "ocelots roam here")
    _drop_fts()
    monkeypatch.setattr(fts_service, "_TOKENIZERS", ("tokenizer_that_does_not_exist",))
    monkeypatch.setattr(fts_service, "fts_supported", lambda conn: False)

    status = ensure_fts_at_startup(engine)  # must not raise
    assert status["available"] is False and status["supported"] is False and status["mode"] == "like_fallback"
    assert "lacks FTS5" in status["reason"]

    admin = client.get("/api/admin/search/status").json()
    assert admin["fts"]["mode"] == "like_fallback" and admin["fts"]["available"] is False
    assert client.post("/api/admin/search/rebuild-fts").status_code == 409

    # Notes can still be written and searched (LIKE fallback) without the index.
    other = _note(account, "Written without fts", "margays")
    response = client.get("/api/search", params={"query": "ocelots", "account_ids": str(account), "search_type": "hybrid"})
    assert response.status_code == 200
    assert [row["note_id"] for row in response.json()] == [note_id]
    assert other


def test_init_db_never_crashes_when_the_index_setup_raises(monkeypatch):
    def boom(engine_):
        raise RuntimeError("fts exploded")

    monkeypatch.setattr(fts_service, "ensure_fts_at_startup", boom)
    init_db()  # swallowed and logged


def test_outdated_trigger_definitions_are_upgraded():
    with engine.begin() as conn:
        conn.execute(text("DROP TRIGGER notes_fts_au"))
        conn.execute(text(
            "CREATE TRIGGER notes_fts_au AFTER UPDATE OF title, content ON notes BEGIN "
            "UPDATE notes_fts SET title = new.title, content = new.content WHERE rowid = new.id; END"
        ))
    with engine.begin() as conn:
        assert ensure_fts(conn) is True
        sql = conn.execute(text("SELECT sql FROM sqlite_master WHERE name = 'notes_fts_au'")).scalar()
    assert "data:" in sql
