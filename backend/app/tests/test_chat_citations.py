"""BL-021: chat answers carry structured citations that link to the source notes."""
import os
import sys
import tempfile

_DB_PATH = os.path.join(tempfile.gettempdir(), "bublex_chat_citations.db")
if os.path.exists(_DB_PATH):
    os.remove(_DB_PATH)
os.environ["DATABASE_URL"] = f"sqlite:///{_DB_PATH}"
sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..")))

from fastapi.testclient import TestClient  # noqa: E402

from app.api import ai as ai_module  # noqa: E402
from app.api import mcp as mcp_api  # noqa: E402
from app.database import SessionLocal, init_db  # noqa: E402
from app.main import app  # noqa: E402
from app.models.note import Note  # noqa: E402
from app.services.citations import SNIPPET_LENGTH, build_citations  # noqa: E402

init_db()
mcp_api._refresh_embedding = lambda *args, **kwargs: False
client = TestClient(app)


def _mcp(name, arguments=None):
    r = client.post("/mcp", json={"jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": {"name": name, "arguments": arguments or {}}})
    payload = r.json()
    assert "error" not in payload, payload
    return payload["result"]["structuredContent"]


ACCOUNT = _mcp("bublex_create_account", {"name": "Cite Corp"})["account"]
OPEN_NOTE = _mcp("bublex_create_note", {"account_id": ACCOUNT["id"], "title": "Architecture review", "content": "x"})["note"]
SECRET = _mcp("bublex_create_note", {"account_id": ACCOUNT["id"], "title": "Salary talk", "content": "x", "is_sensitive": True})["note"]
GONE = _mcp("bublex_create_note", {"account_id": ACCOUNT["id"], "title": "Deleted soon", "content": "x"})["note"]


def test_citations_are_deduplicated_ordered_and_use_current_titles():
    long_text = "word " * 100
    results = [
        {"note_id": OPEN_NOTE["id"], "chunk_text": long_text, "title": "stale title in index"},
        {"note_id": SECRET["id"], "chunk_text": "secret salary figures"},
        {"note_id": OPEN_NOTE["id"], "chunk_text": "second chunk"},
        {"note_id": 99999, "chunk_text": "note no longer exists"},
        {"note_id": None, "chunk_text": "broken row"},
    ]
    with SessionLocal() as db:
        cites = build_citations(db, results)
    assert [c["note_id"] for c in cites] == [OPEN_NOTE["id"], SECRET["id"]]
    first, second = cites
    assert first["title"] == "Architecture review" and first["account_name"] == "Cite Corp" and first["account_id"] == ACCOUNT["id"]
    assert first["snippet"] and len(first["snippet"]) <= SNIPPET_LENGTH and first["is_sensitive"] is False
    assert first["date"]
    # Sensitive notes: title only, never the retrieved text.
    assert second["title"] == "Salary talk" and second["is_sensitive"] is True and second["snippet"] is None


def test_citation_limit():
    with SessionLocal() as db:
        cites = build_citations(db, [{"note_id": OPEN_NOTE["id"], "chunk_text": "a"}, {"note_id": SECRET["id"], "chunk_text": "b"}], limit=1)
    assert len(cites) == 1


def test_chat_endpoint_returns_citations(monkeypatch):
    results = [
        {"note_id": OPEN_NOTE["id"], "title": "Architecture review", "chunk_text": "we chose option B", "account_name": "Cite Corp", "created_at": ""},
        {"note_id": SECRET["id"], "title": "Salary talk", "chunk_text": "confidential numbers", "account_name": "Cite Corp", "created_at": ""},
    ]

    class FakeQuery:
        def __init__(self, db):
            pass

        def process_content_query(self, *args, **kwargs):
            return {"type": "content", "results": results}

        def format_context_for_ollama(self, result):
            return "context " * 20

    class FakeOllama:
        def classify_query_type(self, *args, **kwargs):
            return "general"

        def chat(self, *args, **kwargs):
            return "Answer based on the notes."

    monkeypatch.setattr(ai_module, "QueryService", FakeQuery)
    monkeypatch.setattr(ai_module, "OllamaService", FakeOllama)
    monkeypatch.setattr("app.services.text_generation.OllamaService", FakeOllama)
    r = client.post("/api/ai/chat", json={"message": "what did we decide?", "account_id": ACCOUNT["id"]})
    assert r.status_code == 200, r.text
    data = r.json()
    assert [c["note_id"] for c in data["citations"]] == [OPEN_NOTE["id"], SECRET["id"]]
    assert data["citations"][1]["snippet"] is None and data["citations"][1]["is_sensitive"] is True
    assert "Sources" in data["response"]  # the readable list is still appended


def test_citation_drops_a_note_deleted_after_indexing():
    with SessionLocal() as db:
        db.query(Note).filter(Note.id == GONE["id"]).delete()
        db.commit()
        assert build_citations(db, [{"note_id": GONE["id"], "chunk_text": "x"}]) == []
