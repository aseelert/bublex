"""Background embedding: saving never waits for / fails on the embedder, status + retry + health."""
import os
import sys
import tempfile
import threading
import time
from datetime import datetime

_DB_PATH = os.path.join(tempfile.gettempdir(), "embedding_queue.db")
if os.path.exists(_DB_PATH):
    os.remove(_DB_PATH)
os.environ["DATABASE_URL"] = f"sqlite:///{_DB_PATH}"
sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..")))

import pytest  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

from app.database import SessionLocal, init_db  # noqa: E402
from app.main import app  # noqa: E402
from app.models.note import Note  # noqa: E402
from app.services import embedding_queue as eq  # noqa: E402

init_db()
client = TestClient(app)


class FakeEmbedder:
    """Stands in for EmbeddingService/Milvus: can be slow, fail, or succeed."""

    def __init__(self):
        self.fail = False
        self.delay = 0.0
        self.calls = []

    def __call__(self, note, account):
        self.calls.append(note.id)
        if self.delay:
            time.sleep(self.delay)
        if self.fail:
            raise ConnectionError("Ollama is down")


@pytest.fixture()
def embedder(monkeypatch):
    fake = FakeEmbedder()
    queue = eq.embedding_queue
    monkeypatch.setattr(queue, "indexer", fake)
    monkeypatch.setattr(queue, "autostart", False)  # tests drain() synchronously
    monkeypatch.setattr(queue, "retry_delays", (3600, 3600))  # retries only run via drain(include_delayed=True)
    queue.stop()  # a worker thread left by an earlier test would race drain()
    yield fake
    queue.drain(include_delayed=True)  # leave nothing queued for the next test


def _account(name="Embed"):
    return client.post("/api/accounts", json={"name": name}).json()["id"]


def _note(account_id, title="Note", **extra):
    response = client.post(f"/api/accounts/{account_id}/notes", json={"title": title, "content": "text", **extra})
    assert response.status_code in (200, 201), response.text
    return response.json()


def _row(note_id):
    with SessionLocal() as db:
        n = db.get(Note, note_id)
        return {
            "status": n.embedding_status, "error": n.embedding_error, "indexed_at": n.embedding_indexed_at,
            "model": n.embedding_model, "updated_at": n.updated_at,
        }


def _wait(predicate, timeout=5.0):
    end = time.monotonic() + timeout
    while time.monotonic() < end:
        if predicate():
            return True
        time.sleep(0.02)
    return False


def test_save_returns_pending_without_calling_the_embedder(embedder):
    note = _note(_account())
    assert note["embedding_status"] == "pending" and note["embedding_ready"] is False
    assert embedder.calls == []  # nothing ran inside the request
    assert _row(note["id"])["status"] == "pending"

    eq.embedding_queue.drain()
    row = _row(note["id"])
    assert row["status"] == "indexed" and row["error"] is None and row["indexed_at"] is not None
    assert row["model"]  # the model the vectors were generated with
    assert client.get(f"/api/notes/{note['id']}").json()["embedding_status"] == "indexed"


def test_save_returns_fast_and_succeeds_when_the_embedder_is_slow_and_failing(monkeypatch):
    fake = FakeEmbedder()
    fake.fail, fake.delay = True, 1.0
    queue = eq.embedding_queue
    monkeypatch.setattr(queue, "indexer", fake)
    monkeypatch.setattr(queue, "autostart", True)  # the real worker thread
    monkeypatch.setattr(queue, "retry_delays", ())
    queue.stop()
    account_id = _account("Slow")

    try:
        started = time.monotonic()
        created = _note(account_id, "Saved anyway")
        updated = client.put(f"/api/notes/{created['id']}", json={"title": "Saved anyway 2"})
        elapsed = time.monotonic() - started

        assert updated.status_code == 200 and updated.json()["title"] == "Saved anyway 2"
        assert elapsed < 0.9, f"save waited for the embedder ({elapsed:.2f}s)"
        assert _wait(lambda: _row(created["id"])["status"] == "failed", timeout=8)
    finally:
        queue.stop()
    assert "Ollama is down" in _row(created["id"])["error"]
    # the note itself is intact
    assert client.get(f"/api/notes/{created['id']}").json()["title"] == "Saved anyway 2"


def test_failure_is_recorded_then_retry_succeeds(embedder):
    embedder.fail = True
    note = _note(_account("Retry"))
    queue = eq.embedding_queue

    queue.drain()  # attempt 1 fails and schedules a retry
    row = _row(note["id"])
    assert row["status"] == "failed" and "Ollama is down" in row["error"] and row["indexed_at"] is None
    assert queue.stats()["retrying"] == 1

    embedder.fail = False
    queue.drain(include_delayed=True)  # the retry
    row = _row(note["id"])
    assert row["status"] == "indexed" and row["error"] is None and row["indexed_at"] is not None
    assert len(embedder.calls) == 2 and queue.stats()["retrying"] == 0


def test_gives_up_after_the_retry_budget_and_a_sweep_requeues(embedder):
    embedder.fail = True
    note = _note(_account("GiveUp"))
    queue = eq.embedding_queue
    for _ in range(5):
        queue.drain(include_delayed=True)
    assert len(embedder.calls) == 3  # first try + 2 retries
    assert _row(note["id"])["status"] == "failed" and queue.stats()["retrying"] == 0

    embedder.fail = False
    assert queue.sweep() >= 1  # startup sweep picks up failed notes
    queue.drain()
    assert _row(note["id"])["status"] == "indexed"


def test_sweep_requeues_pending_and_adopts_legacy_notes_with_vectors(embedder, monkeypatch):
    account_id = _account("Sweep")
    note = _note(account_id, "interrupted")  # pending, as if the app stopped before the worker ran
    eq.embedding_queue.drain()
    with SessionLocal() as db:
        db.query(Note).filter(Note.id == note["id"]).update({"embedding_status": "pending"})
        legacy_with = Note(account_id=account_id, title="legacy indexed")
        legacy_without = Note(account_id=account_id, title="legacy unindexed")
        db.add_all([legacy_with, legacy_without])
        db.commit()
        with_id, without_id = legacy_with.id, legacy_without.id

    class FakeMilvus:
        def list_note_ids(self, account_id=None):
            return [with_id]

    monkeypatch.setattr("app.services.milvus_service.MilvusService", FakeMilvus)
    eq.embedding_queue.sweep()
    eq.embedding_queue.drain()
    assert _row(note["id"])["status"] == "indexed"
    assert _row(with_id)["status"] == "indexed" and _row(with_id)["model"] is None  # adopted, model unknown
    assert _row(without_id)["status"] is None and with_id not in embedder.calls  # still "unindexed"


def test_status_changes_do_not_touch_updated_at(embedder):
    note = _note(_account("Stamp"))
    before = _row(note["id"])["updated_at"]
    time.sleep(1.1)  # updated_at has second resolution in SQLite
    eq.embedding_queue.drain()
    assert _row(note["id"])["status"] == "indexed"
    assert _row(note["id"])["updated_at"] == before


def test_edit_while_indexing_runs_again(embedder):
    note = _note(_account("Edit"))
    queue = eq.embedding_queue
    seen = []

    def edits_during_first_run(n, account):
        seen.append(n.id)
        if len(seen) == 1:
            queue.enqueue([n.id])  # saved again mid-index

    queue.indexer = edits_during_first_run
    queue.drain()
    assert len(seen) == 2 and _row(note["id"])["status"] == "indexed"


def test_index_health_counts_and_reindex(embedder):
    account_id = _account("Health")
    ok = _note(account_id, "ok")
    bad = _note(account_id, "bad")
    queue = eq.embedding_queue
    original = queue.indexer  # fails only for the "bad" note
    queue.indexer = lambda n, a: (_ for _ in ()).throw(RuntimeError("boom")) if n.id == bad["id"] else original(n, a)
    queue.retry_delays = ()
    queue.drain()

    health = client.get("/api/index/health").json()
    assert health["indexed"] >= 1 and health["failed"] >= 1
    assert health["total_notes"] == health["indexed"] + health["pending"] + health["failed"] + health["unindexed"]
    assert any(e["note_id"] == bad["id"] and e["error"] == "boom" for e in health["recent_errors"])
    assert _row(ok["id"])["status"] == "indexed"

    queue.indexer = original
    result = client.post("/api/index/reindex", params={"scope": "failed"}).json()
    assert result["scope"] == "failed" and result["queued"] >= 1
    assert _row(bad["id"])["status"] == "pending"
    queue.drain()
    assert _row(bad["id"])["status"] == "indexed"

    everything = client.post("/api/index/reindex", params={"scope": "all"}).json()
    assert everything["queued"] == client.get("/api/index/health").json()["total_notes"]
    queue.drain()
    assert client.get("/api/index/health").json()["pending"] == 0
    assert client.post("/api/index/reindex", params={"scope": "bogus"}).status_code == 422


def test_embedding_model_change_is_reported_as_a_mismatch(embedder):
    note = _note(_account("Model"))
    eq.embedding_queue.drain()
    stored = _row(note["id"])["model"]

    health = client.get("/api/index/health").json()
    assert health["embedding_model_configured"] == stored and health["embedding_model_mismatch"] is False

    assert client.put("/api/ai-settings", json={"embedding_model": "other-embed-model"}).status_code == 200
    health = client.get("/api/index/health").json()
    assert health["embedding_model_configured"] == "other-embed-model"
    assert stored in health["embedding_models_stored"]
    assert health["embedding_model_mismatch"] is True and health["stale_model_notes"] >= 1

    # re-indexing everything with the new model clears the mismatch
    client.post("/api/index/reindex", params={"scope": "all"})
    eq.embedding_queue.drain()
    health = client.get("/api/index/health").json()
    assert health["embedding_model_mismatch"] is False
    assert health["embedding_models_stored"] == ["other-embed-model"]


def test_save_succeeds_and_note_is_still_indexed_when_the_pending_flag_cannot_be_written(embedder, monkeypatch):
    def broken_mark_pending(db, note_ids):
        raise RuntimeError("database is locked")

    monkeypatch.setattr(eq, "mark_pending", broken_mark_pending)
    note = _note(_account("Locked"))  # the save itself still succeeds
    assert note["id"]

    eq.embedding_queue.drain()  # ...and the worker indexes it anyway
    assert embedder.calls == [note["id"]]
    assert _row(note["id"])["status"] == "indexed"


# ---- per-note serialization, deletion cleanup, edits during indexing -------------------------


class FakeMilvus:
    """In-memory vector store shared by every FakeMilvus() instance of one test."""

    vectors: dict = {}
    deleted: list = []

    def __init__(self):
        pass

    def delete_embeddings(self, note_ids):
        for note_id in note_ids:
            self.vectors.pop(note_id, None)
            self.deleted.append(note_id)

    def delete_embedding(self, note_id):
        self.delete_embeddings([note_id])

    def list_note_ids(self, account_id=None):
        return list(self.vectors)

    def get_chunks_for_note(self, note_id, output_fields=None):
        return [{"id": 1}] * self.vectors.get(note_id, 0)

    def has_embeddings(self, note_ids):
        return {i for i in note_ids if self.vectors.get(i)}


@pytest.fixture()
def milvus(monkeypatch):
    FakeMilvus.vectors = {}
    FakeMilvus.deleted = []
    monkeypatch.setattr("app.services.milvus_service.MilvusService", FakeMilvus)
    monkeypatch.setattr("app.api.notes.MilvusService", FakeMilvus)
    return FakeMilvus


def test_manual_reindex_waits_for_the_worker_run_on_the_same_note(embedder, milvus):
    note = _note(_account("Serial"))
    queue = eq.embedding_queue
    started_first, release_first = threading.Event(), threading.Event()
    state = {"running": 0, "max_running": 0, "calls": 0}
    guard = threading.Lock()

    def indexer(n, account):
        with guard:
            state["calls"] += 1
            first = state["calls"] == 1
            state["running"] += 1
            state["max_running"] = max(state["max_running"], state["running"])
        try:
            if first:
                started_first.set()
                assert release_first.wait(5)
        finally:
            with guard:
                state["running"] -= 1

    queue.indexer = indexer
    worker = threading.Thread(target=queue.drain)  # the "background worker" indexing the note
    worker.start()
    assert started_first.wait(5)

    result = {}
    request = threading.Thread(
        target=lambda: result.update(response=client.post(f"/api/notes/{note['id']}/embedding"))
    )  # the manual "regenerate" request for the same note
    request.start()
    time.sleep(0.4)
    assert state["calls"] == 1  # the manual run is waiting for the per-note lock, not indexing
    release_first.set()
    worker.join(5)
    request.join(5)

    assert state["calls"] == 2 and state["max_running"] == 1  # never two indexers at once
    assert result["response"].status_code == 200
    assert _row(note["id"])["status"] == "indexed"


def test_different_notes_are_not_serialized(embedder):
    queue = eq.embedding_queue
    first = _note(_account("Parallel"))
    second = _note(_account("Parallel 2"))
    inside, release = threading.Event(), threading.Event()

    def indexer(n, account):
        if n.id == first["id"]:
            inside.set()
            assert release.wait(5)

    queue.indexer = indexer
    thread = threading.Thread(target=queue.index_now, args=(first["id"],))
    thread.start()
    assert inside.wait(5)
    assert queue.index_now(second["id"])[0] == "indexed"  # not blocked by the other note's lock
    release.set()
    thread.join(5)
    queue.drain()


def test_deleting_a_note_removes_vectors_and_leaves_the_queue(embedder, milvus):
    note = _note(_account("Del"))
    milvus.vectors[note["id"]] = 3
    queue = eq.embedding_queue
    assert queue.stats()["queued"] >= 1

    assert client.delete(f"/api/notes/{note['id']}").status_code == 204
    assert note["id"] not in milvus.vectors and note["id"] in milvus.deleted
    assert queue.stats()["queued"] == 0
    queue.drain()
    assert note["id"] not in embedder.calls  # the worker never indexes the deleted note


def test_deleting_a_note_that_is_waiting_for_a_retry_cancels_the_retry(embedder, milvus):
    embedder.fail = True
    note = _note(_account("DelRetry"))
    queue = eq.embedding_queue
    queue.drain()
    assert queue.stats()["retrying"] == 1
    client.delete(f"/api/notes/{note['id']}")
    assert queue.stats()["retrying"] == 0
    embedder.fail = False
    queue.drain(include_delayed=True)
    assert embedder.calls == [note["id"]]  # only the first attempt


def test_worker_skips_and_cleans_up_a_note_that_no_longer_exists(embedder, milvus):
    note = _note(_account("Gone"))
    milvus.vectors[note["id"]] = 2  # stale vectors
    with SessionLocal() as db:  # removed behind the API's back
        db.query(Note).filter(Note.id == note["id"]).delete()
        db.commit()
    eq.embedding_queue.drain()
    assert embedder.calls == []
    assert note["id"] not in milvus.vectors


def test_note_deleted_while_indexing_does_not_leave_vectors(embedder, milvus):
    note = _note(_account("DelMid"))
    queue = eq.embedding_queue

    def indexer(n, account):
        client.delete(f"/api/notes/{n.id}")  # the user deletes the note mid-run
        milvus.vectors[n.id] = 4  # ...and the run still writes its chunks afterwards

    queue.indexer = indexer
    assert queue.index_now(note["id"])[0] == "skipped"
    assert note["id"] not in milvus.vectors
    queue.drain()
    assert queue.stats()["queued"] == 0


def test_deleting_an_account_removes_all_note_vectors_rest(embedder, milvus):
    account_id = _account("DelAccount")
    ids = [_note(account_id, f"n{i}")["id"] for i in range(3)]
    for note_id in ids:
        milvus.vectors[note_id] = 1
    assert client.delete(f"/api/accounts/{account_id}").status_code == 204
    assert not any(i in milvus.vectors for i in ids)
    assert eq.embedding_queue.stats()["queued"] == 0
    eq.embedding_queue.drain()
    assert embedder.calls == []


def test_deleting_an_account_removes_all_note_vectors_mcp(embedder, milvus):
    account_id = _account("DelAccountMcp")
    ids = [_note(account_id, f"n{i}")["id"] for i in range(2)]
    for note_id in ids:
        milvus.vectors[note_id] = 1

    def call(name, arguments):
        response = client.post(
            "/mcp",
            json={"jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": {"name": name, "arguments": arguments}},
        )
        assert response.status_code == 200, response.text
        assert not response.json()["result"].get("isError"), response.text

    call("bublex_delete_note", {"note_id": ids[0]})
    assert ids[0] not in milvus.vectors and ids[1] in milvus.vectors
    call("bublex_delete_account", {"account_id": account_id})
    assert not any(i in milvus.vectors for i in ids)
    eq.embedding_queue.drain()
    assert embedder.calls == []


def test_sweep_removes_vectors_of_deleted_notes(embedder, milvus):
    note = _note(_account("Orphans"))
    orphan_id = 987654
    milvus.vectors[note["id"]] = 1
    milvus.vectors[orphan_id] = 2
    eq.embedding_queue.sweep()
    assert orphan_id not in milvus.vectors and note["id"] in milvus.vectors
    eq.embedding_queue.drain()


def test_edit_while_indexing_is_not_recorded_as_indexed(embedder):
    note = _note(_account("Mid"))
    queue = eq.embedding_queue
    calls = []

    def indexer(n, account):
        calls.append(n.title)
        if len(calls) == 1:
            r = client.put(f"/api/notes/{n.id}", json={"title": "edited mid-run"})
            assert r.status_code == 200

    queue.indexer = indexer
    outcome, _ = queue.index_now(note["id"])
    assert outcome == "requeued"
    row = _row(note["id"])
    assert row["status"] == "pending" and row["indexed_at"] is None  # NOT indexed with stale vectors
    assert queue.stats()["queued"] == 1  # queued again

    queue.drain()
    assert calls == ["Note", "edited mid-run"]  # the second run saw the edit
    assert _row(note["id"])["status"] == "indexed"


def test_edit_detected_by_updated_at_even_without_a_queue_signal(embedder):
    note = _note(_account("Stamped"))
    queue = eq.embedding_queue
    seen = []

    def indexer(n, account):
        seen.append(n.id)
        if len(seen) == 1:
            with SessionLocal() as db:  # an edit path that never calls enqueue()
                db.query(Note).filter(Note.id == n.id).update({"title": "changed", "updated_at": datetime(2031, 1, 1)})
                db.commit()

    queue.indexer = indexer
    assert queue.index_now(note["id"])[0] == "requeued"
    assert _row(note["id"])["status"] == "pending"
    queue.drain()
    assert len(seen) == 2 and _row(note["id"])["status"] == "indexed"


def test_worker_run_with_a_mid_run_edit_ends_pending_until_the_rerun_succeeds(embedder):
    note = _note(_account("MidWorker"))
    queue = eq.embedding_queue
    states = []

    def indexer(n, account):
        states.append(_row(n.id)["status"])
        if len(states) == 1:
            client.put(f"/api/notes/{n.id}", json={"content": "newer text"})

    queue.indexer = indexer
    queue.drain()
    assert len(states) == 2
    assert states[1] == "pending"  # the stale first run did not flip it to indexed in between
    assert _row(note["id"])["status"] == "indexed"
