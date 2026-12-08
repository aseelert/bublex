"""Sensitive notes are not embedded and never enter the chat prompt."""
import os
import sys
import tempfile

_DB_PATH = os.path.join(tempfile.gettempdir(), "bublex_sensitive_ai.db")
if os.path.exists(_DB_PATH):
    os.remove(_DB_PATH)
os.environ["DATABASE_URL"] = f"sqlite:///{_DB_PATH}"
sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..")))

import pytest  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

from app.database import SessionLocal, init_db  # noqa: E402
from app.main import app  # noqa: E402
from app.services import embedding_queue as eq  # noqa: E402
from app.services.query_service import QueryService  # noqa: E402

init_db()
client = TestClient(app)


class FakeMilvus:
    vectors: dict = {}
    deleted: list = []
    inserted: list = []

    def __init__(self):
        pass

    def delete_embeddings(self, note_ids):
        for i in note_ids:
            self.vectors.pop(i, None)
            self.deleted.append(i)

    def delete_embedding(self, note_id):
        self.delete_embeddings([note_id])

    def list_note_ids(self, account_id=None):
        return list(self.vectors)

    def get_chunks_for_note(self, note_id, output_fields=None):
        if note_id not in self.vectors:
            return []
        return [{"note_id": note_id, "chunk_index": 0, "title": f"n{note_id}", "chunk_text": self.vectors[note_id]}]

    def insert_embeddings(self, *args, **kwargs):
        self.inserted.append((args, kwargs))


class FakeEmbedding:
    def chunk_text(self, text, max_chars=1100, overlap=200):
        return [text] if text else []

    def generate_note_embedding(self, **kwargs):
        return [0.1] * 1024


@pytest.fixture()
def env(monkeypatch):
    FakeMilvus.vectors, FakeMilvus.deleted, FakeMilvus.inserted = {}, [], []
    monkeypatch.setattr("app.services.milvus_service.MilvusService", FakeMilvus)
    monkeypatch.setattr("app.api.notes.MilvusService", FakeMilvus)
    monkeypatch.setattr("app.api.notes.EmbeddingService", FakeEmbedding)
    monkeypatch.setattr(notes_api, "_upsert_note_embedding", _REAL_UPSERT)
    q = eq.embedding_queue
    monkeypatch.setattr(q, "indexer", eq._default_indexer)  # other tests may leave a fake indexer behind
    monkeypatch.setattr(q, "autostart", False)
    q.stop()
    yield FakeMilvus
    q.drain(include_delayed=True)


import app.api.notes as notes_api  # noqa: E402

_REAL_UPSERT = notes_api._upsert_note_embedding_impl  # other test modules replace the wrapper at import time

_counter = [0]


def _note(sensitive, title="N", content="secret pricing"):
    _counter[0] += 1
    acc = client.post("/api/accounts", json={"name": f"Acme {_counter[0]}"}).json()["id"]
    r = client.post(f"/api/accounts/{acc}/notes", json={"title": title, "content": content, "is_sensitive": sensitive})
    assert r.status_code in (200, 201), r.text
    return acc, r.json()["id"]


def test_sensitive_note_is_not_embedded(env):
    _, nid = _note(True)
    eq.embedding_queue.drain()
    assert env.inserted == []
    assert nid not in env.vectors


def test_normal_note_is_embedded(env):
    _note(False)
    eq.embedding_queue.drain()
    assert env.inserted


def test_marking_sensitive_removes_vectors_and_unmarking_reindexes(env):
    _, nid = _note(False)
    eq.embedding_queue.drain()
    env.vectors[nid] = "text"
    assert client.put(f"/api/notes/{nid}/sensitive").status_code == 200
    assert nid not in env.vectors and nid in env.deleted
    env.inserted.clear()
    assert client.put(f"/api/notes/{nid}/unsensitive").status_code == 200
    eq.embedding_queue.drain()
    assert env.inserted


def test_sweep_removes_old_vectors_of_sensitive_notes(env):
    _, nid = _note(True)
    env.vectors[nid] = "old secret"
    eq.embedding_queue.sweep()
    assert nid not in env.vectors


def test_chat_context_skips_sensitive_notes_even_when_selected(env):
    _, sid = _note(True, "Secret")
    _, nid = _note(False, "Open", "open text")
    env.vectors[sid] = "TOPSECRET"
    env.vectors[nid] = "open text"
    with SessionLocal() as db:
        qs = QueryService(db)
        res = qs.process_content_query("summarize", selected_note_ids=[sid, nid])
        text = qs.format_context_for_ollama(res)
    assert "TOPSECRET" not in text
    assert "open text" in text
    assert [r["note_id"] for r in res["results"]] == [nid]


def test_database_fallback_never_reads_sensitive_note(env):
    _, sid = _note(True, "Secret2", "DBSECRET")
    with SessionLocal() as db:  # nothing in the index: the fallback reads the database
        res = QueryService(db).process_content_query("summarize", selected_note_ids=[sid])
    assert res["results"] == []
