"""Other embedding providers (#98): an OpenAI-compatible server chosen in Settings → AI, its key in the secret store,
a collection per vector size, and never two models in one search."""
import json
import os
import sys
import tempfile

_DB_PATH = os.path.join(tempfile.gettempdir(), f"bublex_embedding_provider_{os.getpid()}.db")
if os.path.exists(_DB_PATH):
    os.remove(_DB_PATH)
os.environ["DATABASE_URL"] = f"sqlite:///{_DB_PATH}"
sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..")))

import httpx  # noqa: E402
import pytest  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

from app.config import score_thresholds  # noqa: E402
from app.database import SessionLocal, init_db  # noqa: E402
from app.features import set_enabled  # noqa: E402
from app.main import app  # noqa: E402
from app.models.account import Account  # noqa: E402
from app.models.note import Note  # noqa: E402
from app.services import ai_http, embedding_provider  # noqa: E402
from app.services import embedding_queue as eq  # noqa: E402
from app.services import milvus_service as milvus_module  # noqa: E402
from app.services.document_vectors import COLLECTION as DOCS, DocumentVectors, collection_for_model  # noqa: E402
from app.services.embedding_service import EmbeddingService  # noqa: E402
from app.services.milvus_service import MilvusService  # noqa: E402

init_db()
client = TestClient(app)
DIM = 64
SERVER = "https://embeddings.example.com/v1"
KEY = "sk-test-key-for-a-fake-server"


class FakeServer:
    """An OpenAI-compatible /embeddings endpoint: vectors of DIM numbers from the words of the input."""

    def __init__(self):
        self.requests = []

    def __call__(self, request: httpx.Request) -> httpx.Response:
        body = json.loads(request.content)
        self.requests.append({"url": str(request.url), "auth": request.headers.get("authorization"), "body": body})
        vector = [0.0] * DIM
        for word in str(body["input"]).lower().split():
            vector[sum(map(ord, word)) % DIM] += 1.0
        return httpx.Response(200, json={"data": [{"embedding": vector or [1.0] + [0.0] * (DIM - 1)}]})


@pytest.fixture
def provider_file(tmp_path, monkeypatch):
    monkeypatch.setenv("BUBLEX_AGENT_CONFIG", str(tmp_path / "agent_providers.json"))
    monkeypatch.setattr(eq.embedding_queue, "startup_sweep", lambda: None)
    yield tmp_path


@pytest.fixture
def server(provider_file, monkeypatch):
    fake = FakeServer()
    monkeypatch.setattr(ai_http, "_transport", httpx.MockTransport(fake))
    yield fake


def _choose_server(**extra):
    body = {"provider": "openai", "base_url": SERVER, "model": "text-embedding-3-small", "api_key": KEY,
            "confirm_outside": True, **extra}
    return client.put("/api/ai-settings/embeddings", json=body)


def test_the_local_ollama_stays_the_default(provider_file):
    status = client.get("/api/ai-settings/embeddings").json()
    assert status["provider"] == "ollama" and status["outside"] is False and status["dimensions"] == 1024
    assert status["collection"] == "notes_embeddings_v2" and not status["has_key"]
    assert not embedding_provider.is_outside() and collection_for_model() == DOCS
    assert MilvusService().collection_name == "notes_embeddings_v2"


def test_an_outside_server_needs_a_confirmation_and_a_valid_address(server):
    assert _choose_server(confirm_outside=False).status_code == 400
    assert _choose_server(base_url="http://embeddings.example.com/v1").status_code == 400  # http only for localhost
    assert server.requests == [] and not embedding_provider.is_outside()


def test_choosing_a_server_tests_it_stores_the_key_safely_and_uses_it(server, provider_file):
    response = _choose_server()
    assert response.status_code == 200, response.text
    status = response.json()
    assert status["provider"] == "openai" and status["outside"] and status["dimensions"] == DIM
    assert status["model_id"] == "text-embedding-3-small via embeddings.example.com"
    assert status["collection"] == f"notes_embeddings_v2_d{DIM}" and status["has_key"]
    assert KEY not in response.text  # the key is never returned
    assert KEY not in (provider_file / "agent_providers.json").read_text()  # nor written next to the settings
    assert server.requests[0]["url"] == f"{SERVER}/embeddings" and server.requests[0]["auth"] == f"Bearer {KEY}"

    vector = EmbeddingService().generate_embedding("renewal of the data platform")
    assert len(vector) == DIM and server.requests[-1]["body"]["model"] == "text-embedding-3-small"
    assert MilvusService().embedding_dimension == DIM and MilvusService().collection_name.endswith(f"_d{DIM}")
    assert eq.configured_embedding_model() == "text-embedding-3-small via embeddings.example.com"

    back = client.put("/api/ai-settings/embeddings", json={"provider": "ollama"}).json()
    assert back["provider"] == "ollama" and back["collection"] == "notes_embeddings_v2" and back["has_key"]
    cleared = client.put("/api/ai-settings/embeddings", json={"provider": "ollama", "clear_key": True}).json()
    assert cleared["has_key"] is False


def test_the_stored_key_is_never_sent_to_another_server(server):
    assert _choose_server().status_code == 200
    again = _choose_server(api_key=None)  # same server, no new key: the stored key is used
    assert again.status_code == 200 and server.requests[-1]["auth"] == f"Bearer {KEY}" and again.json()["has_key"]
    other = "https://other-embeddings.example.org/v1"
    moved = _choose_server(base_url=other, api_key=None)  # another server without a key of its own
    assert moved.status_code == 200, moved.text
    assert server.requests[-1]["url"] == f"{other}/embeddings" and server.requests[-1]["auth"] is None
    assert moved.json()["has_key"] is False  # the old key was deleted, not kept for the new server
    assert all(r["auth"] is None for r in server.requests if r["url"].startswith(other))
    assert _choose_server().status_code == 200  # back to the first server with its key
    cleared = _choose_server(api_key=None, clear_key=True)  # "clear the key" really tests and saves without one
    assert cleared.status_code == 200 and server.requests[-1]["auth"] is None and cleared.json()["has_key"] is False


def test_a_failing_server_is_not_saved(provider_file, monkeypatch):
    monkeypatch.setattr(ai_http, "_transport", httpx.MockTransport(lambda r: httpx.Response(401, json={"error": "bad key"})))
    response = _choose_server()
    assert response.status_code == 502 and "refused the API key" in response.json()["detail"]
    assert not embedding_provider.is_outside()


def test_switching_never_mixes_two_models_in_one_search(server):
    with SessionLocal() as db:
        account = Account(name="Embedding Switch Account")
        db.add(account)
        db.flush()
        note = Note(account_id=account.id, title="Quarterly renewal", content="Renewal of the streaming platform",
                    embedding_status=eq.INDEXED, embedding_model=eq.configured_embedding_model())
        db.add(note)
        db.commit()
        account_id, note_id = account.id, note.id
    assert _choose_server().status_code == 200
    status = client.get("/api/ai-settings/embeddings").json()
    assert status["reindex_needed"] and status["stale_notes"] >= 1
    before = len(server.requests)
    found = client.get("/api/search", params={"query": "renewal streaming", "account_ids": str(account_id)})
    assert [row["note_id"] for row in found.json()] == [note_id]  # found by its words
    assert len(server.requests) == before  # the query was not embedded: old vectors are never compared with new ones
    with SessionLocal() as db:  # the note re-indexed with the new model
        db.get(Note, note_id).embedding_model = eq.configured_embedding_model()
        db.commit()
        from app.services.vector_state import vector_search_paused

        others = db.query(Note).filter(Note.embedding_status == eq.INDEXED, Note.id != note_id).all()
        for other in others:  # notes of other tests in this database count too
            other.embedding_model = eq.configured_embedding_model()
        db.commit()
        assert vector_search_paused(db) is False


def test_vectors_of_another_size_get_their_own_collection(server, tmp_path, monkeypatch):
    assert _choose_server().status_code == 200
    milvus_module.close_clients()
    monkeypatch.setattr(milvus_module.config, "MILVUS_DATA_PATH", str(tmp_path))
    try:
        service = MilvusService()
        vector = EmbeddingService().generate_embedding("pricing workshop for the cloud migration")
        service.insert_embeddings(41, 3, [{"chunk_index": 0, "title": "Pricing", "chunk_text": "pricing", "embedding": vector}])
        hits = service.search(vector, limit=1, output_fields=["note_id"])
        assert hits[0]["note_id"] == 41
        names = milvus_module.get_client().list_collections()
        assert f"notes_embeddings_v2_d{DIM}" in names and "notes_embeddings_v2" not in names  # the 1024 index untouched
    finally:
        milvus_module.close_clients()


def test_document_passages_follow_the_model(server, tmp_path):
    from app.services.document_folders import DocumentIndex, update_index

    assert _choose_server().status_code == 200
    vectors = DocumentVectors(uri=str(tmp_path / "docs.db"), chunks=lambda text: [text])
    assert vectors.collection_name != DOCS and vectors.collection_name.startswith(DOCS)
    assert vectors.dimension == DIM and vectors.embedded_marker == "text-embedding-3-small via embeddings.example.com"
    root = tmp_path / "Customers" / "Acme Retail"
    root.mkdir(parents=True)
    (root / "offer.md").write_text("Offer for the data platform renewal")
    index = DocumentIndex(tmp_path / "idx.json")
    acme = type("A", (), {"id": 1, "name": "Acme Retail"})()
    report = update_index([{"path": str(tmp_path / "Customers")}], {"Acme Retail": acme}.get, index, lambda p: p.read_text(), vectors=vectors)
    assert report["embedded"] == 1
    entry = next(iter(index.load()["files"].values()))
    assert entry["embedded"] == vectors.embedded_marker
    again = update_index([{"path": str(tmp_path / "Customers")}], {"Acme Retail": acme}.get, index, lambda p: p.read_text(), vectors=vectors)
    assert again["embedded"] == 0 and again["unchanged"] == 1  # same model: nothing embedded twice
    hits = vectors.search("offer data platform renewal", account_id=1)
    assert hits and hits[0]["title"] == "offer"  # found by meaning with the outside model
    local = DocumentVectors(uri=str(tmp_path / "docs.db"), embed=lambda t: [1.0] + [0.0] * (DIM - 1), chunks=lambda t: [t],
                            dimension=DIM, collection=DOCS)
    assert local.is_embedded(True) and not local.is_embedded(entry["embedded"])  # switching back embeds it again
    milvus_module.close_clients(str(tmp_path / "docs.db"))


def test_ai_off_refuses_the_test_call(server):
    with SessionLocal() as db:
        set_enabled(db, "ai", False)
    try:
        response = _choose_server()
        assert response.status_code == 503 and response.json()["error"] == "ai_off" and server.requests == []
    finally:
        with SessionLocal() as db:
            set_enabled(db, "ai", True)


def test_score_cut_offs_stay_per_model(monkeypatch):
    monkeypatch.setenv("SEARCH_SCORES_BY_MODEL", json.dumps({"text-embedding-3-small": {"min": 0.3}}))
    assert score_thresholds("text-embedding-3-small via embeddings.example.com")["min"] == 0.3
    assert score_thresholds("text-embedding-3-small via other.example.com, 512")["min"] == 0.3
    assert score_thresholds("mxbai-embed-large")["min"] == pytest.approx(0.4, abs=0.2)
