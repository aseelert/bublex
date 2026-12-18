"""One switch for all AI (#94): with the flag ``ai`` off nothing goes to a model, the API and MCP answer ``ai_off``,
search finds words only, the index queue waits, and switching it on again indexes what was written meanwhile."""
import os
import sys
import tempfile

_DB_PATH = os.path.join(tempfile.gettempdir(), f"bublex_ai_switch_{os.getpid()}.db")
if os.path.exists(_DB_PATH):
    os.remove(_DB_PATH)
os.environ["DATABASE_URL"] = f"sqlite:///{_DB_PATH}"
sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..")))

import httpx  # noqa: E402
import pytest  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

from app.api import mcp as mcp_api  # noqa: E402
from app.database import SessionLocal, init_db  # noqa: E402
from app.features import set_enabled  # noqa: E402
from app.main import app  # noqa: E402
from app.middleware.ai_switch_guard import AI_ROUTES, is_ai_route  # noqa: E402
from app.models.account import Account  # noqa: E402
from app.models.note import Note  # noqa: E402
from app.services import ai_status, ai_switch, embedding_queue as eq  # noqa: E402
from app.services.ai_status import AiDisabledError  # noqa: E402
from app.services.ollama_service import OllamaService  # noqa: E402

init_db()
client = TestClient(app)


def _flag(on: bool) -> None:
    with SessionLocal() as db:
        set_enabled(db, "ai", on)


@pytest.fixture
def ai_off(monkeypatch):
    """AI switched off; every HTTP request that would leave the app is recorded (and refused)."""
    sent = []

    def refuse(self, request, *args, **kwargs):
        sent.append(str(request.url))
        raise httpx.ConnectError("test: no request may leave the app", request=request)

    async def refuse_async(self, request, *args, **kwargs):
        sent.append(str(request.url))
        raise httpx.ConnectError("test: no request may leave the app", request=request)

    # the network transports (the TestClient has its own transport and is not affected)
    monkeypatch.setattr(httpx.HTTPTransport, "handle_request", refuse)
    monkeypatch.setattr(httpx.AsyncHTTPTransport, "handle_async_request", refuse_async)
    monkeypatch.setattr(eq.embedding_queue, "startup_sweep", lambda: None)  # tested separately below
    _flag(False)
    yield sent
    _flag(True)


def _account_and_note(title="Switch test", content="Renewal of the data platform with Acme Retail") -> tuple:
    with SessionLocal() as db:
        account = Account(name=f"AI Switch {title}")
        db.add(account)
        db.flush()
        note = Note(account_id=account.id, title=title, content=content, embedding_status=eq.PENDING)
        db.add(note)
        db.commit()
        return account.id, note.id


def test_the_flag_is_declared_on_by_default():
    from app.features import get_feature

    feature = get_feature("ai")
    assert feature is not None and feature.default is True and feature.issue == "#94"
    assert ai_switch.ai_enabled() is True


def test_no_request_reaches_ollama_or_a_provider(ai_off):
    service = OllamaService()
    for call in (lambda: service.generate_embedding("hello"), service.list_models,
                 lambda: service._post("/api/generate", {"model": "m", "prompt": "p"})):
        with pytest.raises(AiDisabledError):
            call()
    from app.services import agent_service

    with pytest.raises(AiDisabledError):
        agent_service._post("https://api.provider.example/v1/messages", json={})
    with pytest.raises(AiDisabledError):
        agent_service.list_models({"kind": "openai", "base_url": "https://api.provider.example", "api_key": "k"})
    status = ai_status.get_status(force=True)
    assert status["reason"] == "ai_off" and status["enabled"] is False and not status["reachable"]
    assert ai_off == []  # not one request left the app, not even the reachability probe


def test_rest_answers_ai_calls_with_one_clear_error(ai_off):
    account_id, note_id = _account_and_note("rest")
    calls = [
        ("post", "/api/ai/generate-title", {"content": "Some text for a title"}),
        ("post", "/api/ai/rewrite-note", {"content": "text", "instruction": "shorter"}),
        ("post", "/api/ai/chat", {"query": "What happened?"}),
        ("post", "/api/agent/chat", {"messages": [{"role": "user", "content": "hi"}]}),
        ("post", "/api/index/reindex", None),
        ("post", f"/api/notes/{note_id}/embedding", None),
        ("post", f"/api/accounts/{account_id}/brief", {}),
        ("post", "/api/manager-report/chat", {"question": "x"}),
        ("post", "/api/admin/search/rebuild-vectors?mode=reembed", None),
    ]
    for method, path, body in calls:
        response = getattr(client, method)(path, json=body) if body is not None else getattr(client, method)(path)
        assert response.status_code == 503, (path, response.status_code, response.text[:200])
        assert response.json()["error"] == "ai_off", path
    assert ai_off == []


def test_settings_ai_page_loads_without_asking_ollama(ai_off):
    """Opening Settings → AI while AI is off: every GET the page makes on load answers, none of them asks Ollama or a
    provider, and the Ollama status says why instead of "not reachable"."""
    status = client.get("/api/ai-settings/ollama-status")
    assert status.status_code == 200
    body = status.json()
    assert body["connected"] is False and body["reason"] == "ai_off" and body["available_models"] == []
    assert "switched off" in body["error"]
    for path in ("/api/ai-settings", "/api/ai-settings/recommended-models", "/api/ai-settings/feature-models",
                 "/api/ai-settings/embeddings", "/api/agent/status", "/api/index/health", "/api/index/activity",
                 "/api/admin/features", "/api/prompts/system", "/api/prompts/applications", "/api/prompts",
                 "/api/prompts/assignments", "/api/ai/status"):
        response = client.get(path)
        assert response.status_code in (200, 404), (path, response.status_code, response.text[:200])
    assert ai_off == []  # not one request left the app, not even to check whether Ollama runs


def test_ollama_status_has_no_reason_while_ai_is_on(monkeypatch):
    monkeypatch.setattr(OllamaService, "list_models", lambda self: ["llama3.2:latest"])
    body = client.get("/api/ai-settings/ollama-status").json()
    assert body["connected"] is True and body["reason"] is None and body["available_models"] == ["llama3.2:latest"]


def test_notes_activities_word_search_export_still_work(ai_off):
    account_id, _ = _account_and_note("still works", "Kickoff with the platform team about Kafka topics")
    created = client.post(f"/api/accounts/{account_id}/notes", json={"account_id": account_id, "title": "Written while AI is off",
                                              "content": "Budget review with Harbor Insurance"})
    assert created.status_code in (200, 201), created.text[:300]
    activity = client.post("/api/action-items", json={"account_id": account_id, "title": "Send the offer"})
    assert activity.status_code in (200, 201), activity.text[:300]
    found = client.get("/api/search", params={"query": "Kafka topics", "account_ids": str(account_id)})
    assert found.status_code == 200
    assert found.headers.get("X-Search-Mode") == "words" and found.headers.get("X-Search-Reason") == "ai_off"
    assert [row["title"] for row in found.json()] == ["still works"]
    exported = client.get(f"/api/accounts/{account_id}/export")
    assert exported.status_code in (200, 403, 404)  # account export has its own flag; never an AI error
    assert ai_off == []


def test_mcp_hides_ai_tools_and_answers_ai_off(ai_off):
    listed = {t["name"] for t in mcp_api._listed_tools()}
    assert "bublex_ask_account" not in listed and "bublex_summarize_meeting" not in listed
    assert "bublex_reindex_notes" not in listed and "bublex_search_notes" in listed
    out = mcp_api._call_tool({"name": "bublex_summarize_meeting", "arguments": {"text": "We agreed on a pilot."}})
    assert out["isError"] and "switched off" in out["content"][0]["text"]

    account_id, _ = _account_and_note("mcp words", "Pricing workshop for the cloud migration")
    found = mcp_api._call_tool({"name": "bublex_search_notes", "arguments": {"query": "pricing workshop", "account_id": account_id}})
    data = found["structuredContent"]
    assert not found.get("isError") and data["words_only"] == "ai_off" and data["items"]

    def handler(db, args):
        raise AiDisabledError()

    mcp_api.TOOL_HANDLERS["bublex_get_week_review"], original = handler, mcp_api.TOOL_HANDLERS["bublex_get_week_review"]
    try:  # any tool that reaches the AI while it is off gets the structured error
        out = mcp_api._call_tool({"name": "bublex_get_week_review", "arguments": {}})
    finally:
        mcp_api.TOOL_HANDLERS["bublex_get_week_review"] = original
    assert out["isError"] and out["structuredContent"]["error"] == "ai_off"
    assert ai_off == []


def test_index_queue_waits_and_switching_on_indexes_what_was_written(monkeypatch):
    indexed = []
    queue = eq.EmbeddingQueue(indexer=lambda note, account: indexed.append(note.id), autostart=False)
    monkeypatch.setattr(eq, "embedding_queue", queue)
    _flag(False)
    try:
        _, note_id = _account_and_note("queued while off")
        queue.enqueue([note_id])
        queue.drain()
        assert indexed == [] and queue.index_now(note_id)[0] == eq.PAUSED
        with SessionLocal() as db:
            assert db.get(Note, note_id).embedding_status == eq.PENDING
        assert queue.sweep() == 0  # the sweep queues nothing while AI is off
    finally:
        sweeps = []
        monkeypatch.setattr(queue, "startup_sweep", lambda: sweeps.append(queue.sweep()))
        _flag(True)  # features.set_enabled -> ai_switch.switched(True) -> the sweep re-queues pending notes
    assert sweeps and sweeps[0] >= 1
    queue.drain()
    assert note_id in indexed


def test_every_guarded_route_exists():
    routes = [(m, r.path) for r in app.routes for m in (getattr(r, "methods", None) or [])]
    for methods, pattern in AI_ROUTES:
        concrete = [(m, p) for m, p in routes if m in methods
                    and pattern.match(p.replace("{", "").replace("}", "").replace("note_id", "1").replace("account_id", "1")
                                      .replace("action_item_id", "1").replace("activity_id", "1").replace("goal_id", "1")
                                      .replace("achievement_id", "1").replace("review_id", "1").replace("question_id", "1"))]
        assert concrete, f"no route matches {pattern.pattern}"
    assert is_ai_route("POST", "/api/ai/chat") and not is_ai_route("GET", "/api/search")
    assert not is_ai_route("POST", "/api/ai/notes/5/promises")  # promises work without the model
