"""Search by meaning off (#114): with the vector store off nothing opens Milvus and nothing asks for an embedding, notes
are saved and found by words, related notes and the duplicate check fall back, backup and restore leave the vector file
out, and Index health and the Doctor say "off", not "error". Switched on again, the notes written meanwhile are indexed.

The test ``test_nothing_opens_milvus_or_embeds_while_off`` fails when any code path opens Milvus Lite (a MilvusClient is
made, or a milvus_lite.db appears) or sends an embedding request while the store is off."""
import os
import re
import sys
import tempfile
from pathlib import Path

sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..")))

import httpx  # noqa: E402
import pymilvus  # noqa: E402
import pytest  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

from app import config  # noqa: E402
from app.api import mcp as mcp_api  # noqa: E402
from app.database import SessionLocal, init_db  # noqa: E402
from app.features import get_feature, set_enabled  # noqa: E402
from app.main import app  # noqa: E402
from app.models.account import Account  # noqa: E402
from app.models.note import Note, NoteTag  # noqa: E402
from app.services import embedding_queue as eq  # noqa: E402
from app.services import milvus_service, vector_store  # noqa: E402
from app.services.embedding_service import EmbeddingService  # noqa: E402

init_db()
client = TestClient(app)
BACKEND = Path(__file__).resolve().parents[2]


def _flag(on: bool) -> None:
    with SessionLocal() as db:
        set_enabled(db, "vector_store", on)


class _Opened(AssertionError):
    pass


@pytest.fixture
def store_off(monkeypatch):
    """The vector store switched off, in a fresh Milvus folder. Every MilvusClient that is made, every embedding call and
    every HTTP request that would leave the app is recorded (and refused)."""
    opened = []
    folder = tempfile.mkdtemp(prefix="bublex_test_vectors_off_")

    class RecordingClient:
        def __init__(self, *args, **kwargs):
            opened.append(("MilvusClient", kwargs.get("uri") or (args[0] if args else None)))
            raise _Opened("a MilvusClient was made while the vector store is off")

    def _record(request) -> None:
        # AI stays on here, so other model calls may happen (and are refused); an embedding request must not
        if re.search(r"/api/embed|/embeddings", str(request.url)):
            opened.append(("http", str(request.url)))

    def refuse(self, request, *args, **kwargs):
        _record(request)
        raise httpx.ConnectError("test: no request may leave the app", request=request)

    async def refuse_async(self, request, *args, **kwargs):
        _record(request)
        raise httpx.ConnectError("test: no request may leave the app", request=request)

    def embed(*args, **kwargs):
        opened.append(("embed", None))
        raise _Opened("an embedding was requested while the vector store is off")

    milvus_service.close_clients()  # no cached client may hide a new one
    monkeypatch.setattr(milvus_service, "MILVUS_DATA_PATH", folder)
    monkeypatch.setattr(config, "MILVUS_DATA_PATH", folder)
    monkeypatch.setattr(milvus_service, "MilvusClient", RecordingClient)
    monkeypatch.setattr(pymilvus, "MilvusClient", RecordingClient)
    monkeypatch.setattr(httpx.HTTPTransport, "handle_request", refuse)
    monkeypatch.setattr(httpx.AsyncHTTPTransport, "handle_async_request", refuse_async)
    from app.services import embedding_provider

    # below the guard: the call that would really send note text to an embeddings server
    monkeypatch.setattr(embedding_provider, "embed", embed)
    monkeypatch.setattr(eq.embedding_queue, "startup_sweep", lambda: None)  # switching on is tested separately
    _flag(False)
    yield opened, folder
    _flag(True)
    vector_store.mark_unavailable(None)


def _account(name: str) -> int:
    with SessionLocal() as db:
        account = Account(name=name)
        db.add(account)
        db.commit()
        return account.id


def test_the_flag_is_declared_on_by_default_without_a_database_change():
    feature = get_feature("vector_store")
    assert feature is not None and feature.default is True and feature.requires_db is False and feature.issue == "#114"
    assert vector_store.enabled() is True


def test_only_get_client_makes_a_milvus_client():
    """A new code path must go through milvus_service.get_client(), which refuses while the store is off."""
    found = []
    for root in (BACKEND / "app", BACKEND / "scripts"):
        for path in root.rglob("*.py"):
            if "tests" in path.parts:
                continue
            for number, line in enumerate(path.read_text(encoding="utf-8").splitlines(), 1):
                if re.search(r"\bMilvusClient\(", line):
                    found.append(f"{path.relative_to(BACKEND)}:{number}")
    assert found == ["app/services/milvus_service.py:" + found[0].split(":")[1]] and len(found) == 1, found
    source = (BACKEND / "app/services/milvus_service.py").read_text(encoding="utf-8")
    get_client = source[source.index("def get_client"):source.index("def close_clients")]
    assert "vector_store.require()" in get_client


def test_the_guards_refuse_while_off(store_off):
    opened, _ = store_off
    with pytest.raises(vector_store.VectorStoreOffError) as err:
        milvus_service.get_client()
    assert err.value.reason == vector_store.SWITCHED_OFF
    with pytest.raises(vector_store.VectorStoreOffError):
        EmbeddingService().generate_embedding("renewal of the data platform")
    from app.services.ollama_service import OllamaService

    with pytest.raises(vector_store.VectorStoreOffError):
        OllamaService().generate_embedding("renewal")
    assert opened == []


def test_nothing_opens_milvus_or_embeds_while_off(store_off):
    opened, folder = store_off
    account_id = _account("Vectors Off Acme Retail")

    # notes: create, edit, read, list; they are not queued and not shown as failed
    created = client.post(f"/api/accounts/{account_id}/notes", json={
        "account_id": account_id, "title": "Kafka topics workshop",
        "content": "Workshop with Acme Retail about Kafka topics and the data platform renewal.", "tags": ["kafka"]})
    assert created.status_code == 201, created.text[:300]
    note_id = created.json()["id"]
    second = client.post(f"/api/accounts/{account_id}/notes", json={
        "account_id": account_id, "title": "Kafka cluster sizing", "content": "Sizing the Kafka cluster for Acme Retail.",
        "tags": ["kafka"]})
    assert second.status_code == 201, second.text[:300]
    second_id = second.json()["id"]
    assert eq.embedding_queue.stats()["queued"] == 0
    edited = client.put(f"/api/notes/{note_id}", json={"title": "Kafka topics workshop (follow-up)"})
    assert edited.status_code == 200, edited.text[:300]
    assert client.get(f"/api/notes/{note_id}").status_code == 200
    assert client.get(f"/api/accounts/{account_id}/notes").status_code == 200
    with SessionLocal() as db:
        assert db.get(Note, note_id).embedding_status == eq.PENDING  # waits; never "failed"
    assert eq.embedding_queue.index_now(note_id)[0] == eq.PAUSED
    assert eq.embedding_queue.sweep() == 0

    # search by words, said once
    for search_type in ("hybrid", "semantic"):
        found = client.get("/api/search", params={"query": "Kafka topics", "account_ids": str(account_id), "search_type": search_type})
        assert found.status_code == 200
        assert found.headers.get("X-Search-Mode") == "words" and found.headers.get("X-Search-Reason") == "vector_store_off"
        assert note_id in [row["note_id"] for row in found.json()]
    mcp_found = mcp_api._call_tool({"name": "bublex_search_notes", "arguments": {"query": "Kafka topics", "account_id": account_id}})
    assert mcp_found["structuredContent"]["words_only"] == "vector_store_off"
    assert "Search by meaning is switched off" in mcp_found["structuredContent"]["hint"]

    # related notes by tags and words, the duplicate check by title and text
    related = client.get(f"/api/notes/{note_id}/related")
    assert related.status_code == 200
    data = related.json()
    assert data["mode"] == "words" and second_id in [s["note_id"] for s in data["suggestions"]]
    dup = client.post("/api/duplicates/check", json={"kind": "note", "account_id": account_id,
                                                     "title": "Kafka cluster sizing", "content": "Something else entirely here"})
    assert dup.status_code == 200
    assert dup.json()["semantic"] is False and dup.json()["semantic_off"] == "vector_store_off"
    assert second_id in [m["id"] for m in dup.json()["matches"]]

    # index health, doctor, storage, search status, database pages, AI context lists: "off", never an error
    health = client.get("/api/index/health").json()
    assert health["vector_store"]["enabled"] is False and health["vector_store"]["reason"] == "vector_store_off"
    mcp_health = mcp_api._call_tool({"name": "bublex_get_index_health", "arguments": {}})
    assert mcp_health["structuredContent"]["vector_store"]["enabled"] is False
    doctor = client.get("/api/admin/doctor").json()
    index_check = next(c for c in doctor["checks"] if c["id"] == "index")
    assert index_check["status"] == "ok" and "off" in index_check["detail"]
    assert client.get("/api/backup-settings/restore/verify").json()["index"]["off"] == "vector_store_off"
    storage = client.get("/api/admin/storage").json()
    assert storage["search_index"]["enabled"] is False and not any("Search index" in p for p in storage["problems"])
    assert client.get("/api/admin/search/status").json()["vector"]["enabled"] is False
    collections = client.get("/api/database/milvus/collections").json()
    assert collections["collections"] == [] and collections["off"] == "vector_store_off"
    assert client.get("/api/ai/milvus/context", params={"account_id": account_id}).status_code == 200
    listed = client.get("/api/ai/notes/list", params={"account_id": account_id})
    assert listed.status_code == 200

    # what needs the store answers 409 with the reason; the MCP reindex tool is not offered
    for method, path in (("post", "/api/index/reindex?scope=missing"), ("post", f"/api/notes/{note_id}/embedding"),
                         ("get", "/api/milvus/stats"), ("get", "/api/database/milvus/collection/notes_embeddings_v2"),
                         ("post", "/api/admin/search/rebuild-vectors?mode=copy")):
        response = getattr(client, method)(path)
        assert response.status_code == 409, (path, response.status_code, response.text[:200])
        assert response.json()["error"] == "vector_store_off", path
    assert "bublex_reindex_notes" not in {t["name"] for t in mcp_api._listed_tools()}

    # no "waiting for the search index" or "index failed" notification while off
    from datetime import date

    from app.services import notifications

    with SessionLocal() as db:
        assert notifications._index_candidates(db, date.today()) == []

    # deleting a note works and leaves Milvus closed
    assert client.delete(f"/api/notes/{second_id}").status_code == 204

    # backup without the vector file, and the restore step queues nothing
    sys.path.insert(0, str(BACKEND))
    from scripts.backup_databases import run_backup
    from app.db_backup import resolve_sqlite_path

    backup_dir = tempfile.mkdtemp(prefix="bublex_test_backup_off_")
    Path(folder, "milvus_lite.db").write_bytes(b"left over")  # even an old file is left out while off
    sqlite_backup, vector_backup = run_backup(backup_dir=backup_dir, retention_days=7, sqlite_path=resolve_sqlite_path())
    assert sqlite_backup and vector_backup is None
    assert not [name for name in os.listdir(backup_dir) if name.startswith("milvus_lite")]
    os.remove(Path(folder, "milvus_lite.db"))
    from app.services import restore_service

    queued_before = eq.embedding_queue.stats()["queued"]
    assert restore_service.requeue_search_index() >= 1
    assert eq.embedding_queue.stats()["queued"] == queued_before

    assert opened == [], opened  # not one MilvusClient, not one embedding, not one request left the app
    assert not os.path.exists(os.path.join(folder, "milvus_lite.db"))


def test_ai_off_turns_the_vector_store_off_too(monkeypatch):
    monkeypatch.setattr(eq.embedding_queue, "startup_sweep", lambda: None)
    with SessionLocal() as db:
        set_enabled(db, "ai", False)
    try:
        assert vector_store.state()["reason"] == vector_store.AI_OFF
        with pytest.raises(vector_store.VectorStoreOffError):
            milvus_service.get_client()
    finally:
        with SessionLocal() as db:
            set_enabled(db, "ai", True)
    assert vector_store.enabled() is True


def test_milvus_that_cannot_open_at_start_counts_as_off(monkeypatch):
    class Broken:
        def __init__(self, *args, **kwargs):
            raise OSError("milvus-lite is not available on this platform")

    folder = tempfile.mkdtemp(prefix="bublex_test_vectors_broken_")
    milvus_service.close_clients()
    monkeypatch.setattr(milvus_service, "MILVUS_DATA_PATH", folder)
    monkeypatch.setattr(milvus_service, "MilvusClient", Broken)
    try:
        assert vector_store.probe() is False
        state = vector_store.state()
        assert state["enabled"] is False and state["reason"] == vector_store.UNAVAILABLE
        assert "milvus-lite is not available" in state["detail"]
        found = client.get("/api/search", params={"query": "anything at all"})
        assert found.headers.get("X-Search-Reason") == "vector_store_unavailable"
        doctor = client.get("/api/admin/doctor").json()
        index_check = next(c for c in doctor["checks"] if c["id"] == "index")
        assert index_check["status"] == "warning" and "could not be opened" in index_check["detail"]
        health = client.get("/api/index/health").json()["vector_store"]
        assert health["reason"] == "vector_store_unavailable" and "milvus-lite" in health["detail"]
    finally:
        vector_store.mark_unavailable(None)
    assert vector_store.enabled() is True


def test_switching_on_indexes_what_was_written_while_off(monkeypatch):
    """Off, then on: the notes written meanwhile are queued again (and Reindex missing finds them)."""
    indexed = []
    queue = eq.EmbeddingQueue(indexer=lambda note, account: indexed.append(note.id), autostart=False)
    monkeypatch.setattr(eq, "embedding_queue", queue)
    sweeps = []
    monkeypatch.setattr(queue, "startup_sweep", lambda: sweeps.append(queue.sweep()))
    _flag(False)
    try:
        account_id = _account("Vectors Off Harbor Insurance")
        with SessionLocal() as db:
            note = Note(account_id=account_id, title="Written while off", content="Budget review with Harbor Insurance")
            db.add(note)
            db.commit()
            note_id = note.id
        with SessionLocal() as db:  # what saving or renaming does (schedule_note_embedding is stubbed by other tests)
            assert eq.requeue_notes(db, [note_id]) == 1
        assert queue.stats()["queued"] == 0 and indexed == []
        with SessionLocal() as db:
            assert db.get(Note, note_id).embedding_status == eq.PENDING
    finally:
        _flag(True)  # features.set_enabled -> vector_store.switched(True) -> the sweep re-queues the pending notes
    assert sweeps and sweeps[0] >= 1
    queue.drain()
    assert note_id in indexed
    missing = client.post("/api/index/reindex", params={"scope": "missing"})
    assert missing.status_code == 200


def test_related_notes_in_word_mode_never_return_sensitive_or_archived(store_off):
    account_id = _account("Vectors Off Bluefield Energy")
    with SessionLocal() as db:
        notes = [Note(account_id=account_id, title=t, content="Solar park grid connection", is_sensitive=s, is_archived=a)
                 for t, s, a in (("Solar park grid", False, False), ("Solar park grid secret", True, False),
                                 ("Solar park grid old", False, True), ("Solar park grid plan", False, False))]
        db.add_all(notes)
        db.flush()
        for n in notes:
            db.add(NoteTag(note_id=n.id, tag_name="solar"))
        db.commit()
        ids = [n.id for n in notes]
    from app.services.related_notes import find_related_notes

    with SessionLocal() as db:
        result = find_related_notes(db, ids[0], limit=5)
    got = [s["note_id"] for s in result["suggestions"]]
    assert result["mode"] == "words" and ids[3] in got and ids[1] not in got and ids[2] not in got
    with SessionLocal() as db:
        assert find_related_notes(db, ids[1])["reason"] == "sensitive_note"


_SYNONYMS = {"prolongation": "renewal", "extension": "renewal", "contract": "agreement"}


@__import__("functools").lru_cache(maxsize=None)
def _direction(concept: str):
    import random

    rng = random.Random(concept)
    return tuple(rng.gauss(0, 1) for _ in range(1024))


def _fake_vector(text_value: str):
    """Deterministic stand-in for an embedding model: every concept word adds a fixed random direction."""
    vector = [0.0] * 1024
    for word in text_value.lower().replace(".", " ").split():
        vector = [a + b for a, b in zip(vector, _direction(_SYNONYMS.get(word, word)))]
    return vector


def test_off_then_on_then_reindex_finds_by_meaning(tmp_path, monkeypatch):
    """Done when (#114): off, then on, then Reindex: search by meaning finds the notes written while it was off
    (a real Milvus Lite file; the embedding model is a deterministic fake)."""
    from app.services import vector_state
    from app.services.ollama_service import OllamaService

    # other tests of the run leave notes indexed with other model labels; they must not pause meaning search here
    monkeypatch.setattr(vector_state, "stale_model_notes", lambda db, configured=None: 0)
    milvus_service.close_clients()
    monkeypatch.setattr(milvus_service, "MILVUS_DATA_PATH", str(tmp_path))
    monkeypatch.setattr(OllamaService, "generate_embedding", lambda self, text_value: _fake_vector(text_value))
    from app.services.milvus_service import MilvusService

    def indexer(note, account):  # the guarded embedding service and the real store (other tests stub the notes indexer)
        vector = EmbeddingService().generate_embedding(f"{note.title}\n{note.content}")
        MilvusService().insert_embeddings(note_id=note.id, account_id=note.account_id, chunks=[{
            "chunk_index": 0, "title": note.title, "chunk_text": note.content, "account_name": account.name,
            "account_persons": "", "assigned_persons": "", "tags": "", "opportunities": "", "embedding": vector}])

    queue = eq.EmbeddingQueue(indexer=indexer, autostart=False)  # drained by hand
    monkeypatch.setattr(eq, "embedding_queue", queue)
    monkeypatch.setattr(queue, "startup_sweep", lambda: queue.sweep())
    _flag(False)
    try:
        account_id = _account("Vectors Off Then On Acme Retail")
        created = client.post(f"/api/accounts/{account_id}/notes", json={
            "account_id": account_id, "title": "Contract renewal", "content": "Contract renewal for the data platform."})
        assert created.status_code == 201
        note_id = created.json()["id"]
        assert queue.stats()["queued"] == 0
        assert not (tmp_path / "milvus_lite.db").exists()
    finally:
        _flag(True)  # the sweep queues the note written while off
    queue.drain()
    assert client.post("/api/index/reindex", params={"scope": "missing"}).status_code == 200  # nothing left to do
    queue.drain()
    with SessionLocal() as db:
        assert db.get(Note, note_id).embedding_status == eq.INDEXED
    found = client.get("/api/search", params={"query": "prolongation agreement", "account_ids": str(account_id),
                                              "search_type": "semantic", "relaxed": "true"})
    assert found.status_code == 200 and "X-Search-Mode" not in found.headers
    hits = {row["note_id"]: row["match"] for row in found.json()}
    assert hits.get(note_id) == "meaning", found.json()
    milvus_service.close_clients()


def test_switching_off_empties_the_index_queue(monkeypatch):
    queue = eq.EmbeddingQueue(indexer=lambda note, account: None, autostart=False)
    monkeypatch.setattr(eq, "embedding_queue", queue)
    monkeypatch.setattr(queue, "startup_sweep", lambda: None)
    queue.enqueue([987654])
    assert queue.stats()["queued"] == 1
    _flag(False)
    try:
        assert queue.stats()["queued"] == 0 and queue.stats()["retrying"] == 0
    finally:
        _flag(True)
