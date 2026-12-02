"""Chat with selected notes: the picked notes are the context, whatever the question's wording.

Before, "Summarize" ran a similarity search and kept only the selected notes that were in its
top 10 above the score threshold, so the answer was "No notes found"."""
import os
import sys
import tempfile
import uuid

_DB_PATH = os.path.join(tempfile.gettempdir(), "bublex_chat_selected_notes.db")
if os.path.exists(_DB_PATH):
    os.remove(_DB_PATH)
os.environ.setdefault("DATABASE_URL", f"sqlite:///{_DB_PATH}")
sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..")))

from fastapi.testclient import TestClient  # noqa: E402

from app.database import SessionLocal, init_db  # noqa: E402
from app.main import app  # noqa: E402
from app.services.query_service import QueryService  # noqa: E402

init_db()
client = TestClient(app)


def _setup():
    tag = uuid.uuid4().hex[:8]
    account = client.post("/api/accounts", json={"name": f"Chat Sel {tag}"}).json()["id"]
    ids = [
        client.post(f"/api/accounts/{account}/notes", json={"title": f"Kickoff {tag}", "content": "Pilot scope agreed.", "account_id": account}).json()["id"],
        client.post(f"/api/accounts/{account}/notes", json={"title": f"Review {tag}", "content": "Budget approved for Q1.", "account_id": account}).json()["id"],
    ]
    return account, ids


def test_selected_notes_are_used_even_when_the_search_finds_nothing(monkeypatch):
    account, (first, second) = _setup()
    db = SessionLocal()
    try:
        service = QueryService(db)
        monkeypatch.setattr(service.embedding_service, "generate_embedding", lambda *a, **k: [0.0])
        monkeypatch.setattr(service.milvus_service, "search", lambda *a, **k: [])  # weak similarity: nothing
        chunks = {first: [{"note_id": first, "chunk_index": 0, "title": "Kickoff", "chunk_text": "Pilot scope agreed."}]}
        monkeypatch.setattr(service.milvus_service, "get_chunks_for_note", lambda note_id, **k: [dict(c) for c in chunks.get(note_id, [])])
        result = service.process_content_query("Summarize", account_id=account, selected_note_ids=[first, second])
        by_note = {r["note_id"]: r for r in result["results"]}
        assert set(by_note) == {first, second}
        assert by_note[first]["content"] == "Pilot scope agreed."
        # not in the index yet: read from the database
        assert "Budget approved" in by_note[second]["content"]
    finally:
        db.close()


def test_chat_with_selected_notes_is_always_a_content_question(monkeypatch):
    from app.api import ai as ai_module

    seen = {}

    class FakeQuery:
        def __init__(self, db):
            pass

        def classify_query(self, message):
            return "hybrid"

        def process_content_query(self, message, **kwargs):
            seen.update(kwargs)
            return {"type": "content", "results": []}

        def format_context_for_ollama(self, result):
            return ""

    monkeypatch.setattr(ai_module, "QueryService", FakeQuery)
    response = client.post("/api/ai/chat", json={"message": "Summarize", "account_id": 1, "selected_note_ids": [5, 6]})
    assert response.status_code == 200
    assert seen.get("selected_note_ids") == [5, 6]
