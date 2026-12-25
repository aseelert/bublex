"""AI offline: 503 ai_unavailable instead of 500, a cached reachability status, and keyword retrieval for chat."""
import os
import sys
import tempfile

os.environ.setdefault("DATABASE_URL", f"sqlite:///{os.path.join(tempfile.gettempdir(), 'bublex_ai_offline.db')}")
sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..")))

import pytest  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

from app.database import SessionLocal, init_db  # noqa: E402
from app.main import app  # noqa: E402
from app.models.account import Account  # noqa: E402
from app.models.note import Note  # noqa: E402
from app.services import ai_status  # noqa: E402
from app.services import ollama_service as svc  # noqa: E402
from app.services.query_service import KEYWORD_FALLBACK_NOTICE, QueryService  # noqa: E402

init_db()
client = TestClient(app)


@pytest.fixture(autouse=True)
def ollama_down(monkeypatch):
    """Nothing listens on port 9: every Ollama call is refused."""
    monkeypatch.setattr(svc, "OLLAMA_BASE_URL", "http://127.0.0.1:9")
    monkeypatch.setattr(svc.OllamaService, "_get_db_settings", staticmethod(lambda: None))
    ai_status.reset_cache()
    yield
    ai_status.reset_cache()


@pytest.fixture()
def note_ids():
    db = SessionLocal()
    account = Account(name="Offline Test Retail")
    db.add(account)
    db.commit()
    note = Note(account_id=account.id, title="Warehouse robotics pilot", content="The pilot for warehouse robotics starts in March.")
    db.add(note)
    db.commit()
    ids = (account.id, note.id)
    db.close()
    return ids


def test_status_reports_unreachable_and_is_cached():
    first = ai_status.get_status()
    assert first["reachable"] is False and first["reason"] == "ai_unavailable"
    assert first["message"] == "Ollama is not reachable"
    assert ai_status.get_status()["checked_at"] == first["checked_at"]  # served from the cache


def test_activity_endpoint_carries_reachability():
    body = client.get("/api/index/activity").json()
    assert body["ai"]["reachable"] is False and body["ai"]["reason"] == "ai_unavailable"


def test_summarize_returns_503_without_raw_exception(note_ids):
    account_id, note_id = note_ids
    resp = client.post("/api/ai/summarize-note", json={"note_id": note_id, "account_id": account_id})
    assert resp.status_code == 503
    body = resp.json()
    assert body["error"] == "ai_unavailable" and body["detail"] == "Ollama is not reachable"
    assert "127.0.0.1" not in resp.text and "Connection" not in resp.text


def test_rewrite_and_title_return_503(note_ids):
    account_id, _ = note_ids
    assert client.post("/api/ai/rewrite-note", json={"account_id": account_id, "content": "hello there"}).status_code == 503
    assert client.post("/api/ai/generate-title", json={"content": "hello there"}).status_code == 503


def test_chat_returns_503_when_the_model_is_down(note_ids):
    account_id, _ = note_ids
    resp = client.post("/api/ai/chat", json={"message": "summarize the warehouse robotics pilot", "account_id": account_id})
    assert resp.status_code == 503 and resp.json()["error"] == "ai_unavailable"


def test_content_query_falls_back_to_keyword_retrieval(note_ids):
    account_id, note_id = note_ids
    db = SessionLocal()
    try:
        result = QueryService(db).process_content_query("warehouse robotics pilot", account_id=account_id)
    finally:
        db.close()
    assert "error" not in result
    assert result["retrieval"] == "keyword" and result["notice"] == KEYWORD_FALLBACK_NOTICE
    assert note_id in [r["note_id"] for r in result["results"]]


@pytest.mark.parametrize("installed, missing", [
    (["mistral:latest"], "llama3.2"),
    (["llama3.2:1b"], "llama3.2"),  # Ollama reads a name without a tag as :latest
    (["llama3.2:latest"], None),
])
def test_status_names_the_chat_model_ollama_does_not_have(monkeypatch, installed, missing):
    import httpx

    answer = {"models": [{"name": name} for name in installed]}
    real = httpx.Client
    monkeypatch.setattr(ai_status.httpx, "Client", lambda **kw: real(
        base_url=kw["base_url"], transport=httpx.MockTransport(lambda request: httpx.Response(200, json=answer))))
    monkeypatch.setattr(svc, "OLLAMA_MODEL", "llama3.2")
    ai = client.get("/api/index/activity").json()["ai"]
    assert ai["reachable"] is True and ai["missing_model"] == missing
    assert client.get("/api/ai-settings/ollama-status").json()["missing_model"] == missing


def test_status_follows_the_chosen_and_installed_models_while_ai_is_busy(monkeypatch):
    """#270: while a request ran, the pill kept what the last check had found."""
    chosen, installed = ["phi4"], [["llama3.2:latest", "phi4:latest"]]

    class Ollama:
        base_url = "http://localhost:11434"

        @property
        def model(self):
            return chosen[0]

    class Reply:
        status_code = 200

        def json(self):
            return {"models": [{"name": name} for name in installed[0]]}

    class Client:
        def __init__(self, **kwargs): pass
        def __enter__(self): return self
        def __exit__(self, *args): return False
        def get(self, path): return Reply()

    monkeypatch.setattr("app.services.ollama_service.OllamaService", Ollama)
    monkeypatch.setattr(ai_status.httpx, "Client", Client)
    ai_status.reset_cache()
    assert ai_status.get_status()["missing_model"] is None
    monkeypatch.setattr(ai_status.ai_activity, "snapshot", lambda: {"busy": True, "active": []})
    chosen[0] = "gemma3"
    assert ai_status.get_status(force=True)["missing_model"] == "gemma3"
    installed[0] = ["gemma3:latest"]
    assert ai_status.get_status(force=True)["missing_model"] is None
    ai_status.reset_cache()
