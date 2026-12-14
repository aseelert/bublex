"""BL-022: AI activity (Ollama busy, index backlog) for the header indicator and MCP."""
import os
import sys
import tempfile
import threading

os.environ.setdefault("DATABASE_URL", f"sqlite:///{os.path.join(tempfile.gettempdir(), 'bublex_ai_activity.db')}")
sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..")))

from fastapi.testclient import TestClient  # noqa: E402

from app.database import init_db  # noqa: E402
from app.main import app  # noqa: E402
from app.services import ai_activity  # noqa: E402
from app.services.embedding_queue import embedding_queue  # noqa: E402

init_db()
client = TestClient(app)


def test_idle_snapshot():
    snap = ai_activity.snapshot()
    assert snap["busy"] is False and snap["active"] == []


def test_track_marks_request_active_until_the_block_ends():
    with ai_activity.track("generate"):
        snap = ai_activity.snapshot()
        assert snap["busy"] is True
        assert snap["active"][0]["kind"] == "generate" and snap["active"][0]["label"] == "writing"
    after = ai_activity.snapshot()
    assert after["busy"] is False and after["last_finished_at"] is not None


def test_track_releases_on_error():
    try:
        with ai_activity.track("embed"):
            raise RuntimeError("boom")
    except RuntimeError:
        pass
    assert ai_activity.snapshot()["busy"] is False


def test_parallel_requests_are_counted_separately():
    started, release = threading.Event(), threading.Event()

    def worker():
        with ai_activity.track("embed"):
            started.set()
            release.wait(2)

    thread = threading.Thread(target=worker)
    thread.start()
    started.wait(2)
    try:
        with ai_activity.track("generate"):
            assert len(ai_activity.snapshot()["active"]) == 2
    finally:
        release.set()
        thread.join()
    assert ai_activity.snapshot()["active"] == []


def test_endpoint_reports_ollama_and_backlog():
    idle = client.get("/api/index/activity").json()
    assert idle["ollama"]["busy"] is False and idle["index"]["backlog"] >= 0
    assert set(idle["reembed_job"]) == {"status", "processed", "total"}
    with ai_activity.track("generate"):
        busy = client.get("/api/index/activity").json()
    assert busy["busy"] is True and busy["ollama"]["active"][0]["kind"] == "generate"


def test_backlog_adds_queued_retrying_and_active(monkeypatch):
    monkeypatch.setattr(embedding_queue, "stats", lambda: {"worker_running": True, "queued": 3, "retrying": 2, "active_note_id": 9})
    data = client.get("/api/index/activity").json()
    assert data["index"]["backlog"] == 6 and data["busy"] is True


def test_mcp_tool_returns_the_same_shape():
    r = client.post("/mcp", json={"jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": {"name": "bublex_get_ai_activity", "arguments": {}}})
    data = r.json()["result"]["structuredContent"]
    assert {"busy", "ollama", "index", "reembed_job"} <= set(data)


def test_entries_name_feature_provider_and_model():
    with ai_activity.track("generate", feature="goal_match", provider="Claude", model="claude-x"):
        entry = ai_activity.snapshot()["active"][0]
    assert entry["feature"] == "goal_match" and entry["feature_label"] == "Goals"
    assert entry["provider"] == "Claude" and entry["model"] == "claude-x"
    assert entry["title"] == "Goals · Claude" and entry["started_at"] > 0


def test_feature_comes_from_the_context_and_embeddings_default_to_the_search_index():
    with ai_activity.for_feature("summary"):
        with ai_activity.track("generate", provider="Ollama", model="gemma4"):
            assert ai_activity.snapshot()["active"][0]["feature_label"] == "Note summary"
    assert ai_activity.current_feature() is None
    with ai_activity.track("embed", provider="Ollama", model="mxbai-embed-large"):
        entry = ai_activity.snapshot()["active"][0]
    assert entry["feature"] == "search_index" and entry["title"] == "Search index · Ollama"
    with ai_activity.track("generate"):
        unknown = ai_activity.snapshot()["active"][0]
    assert unknown["feature"] is None and unknown["title"] == "Writing"


def test_ollama_chat_reports_feature_provider_and_model(monkeypatch):
    from app.services import text_generation
    from app.services.ollama_service import OllamaService

    seen = {}

    class _Resp:
        status_code = 200
        text = ""

        def raise_for_status(self):
            pass

        def json(self):
            return {"response": "ok"}

    class _Client:
        def __enter__(self):
            return self

        def __exit__(self, *a):
            return False

        def post(self, *a, **k):
            seen.update(ai_activity.snapshot()["active"][0])
            return _Resp()

    monkeypatch.setattr(OllamaService, "_get_client", lambda self: _Client())
    monkeypatch.setattr(text_generation, "external_enabled", lambda: False)
    text_generation.complete("hello", feature="goal_match", model="gemma4:latest")
    assert seen["feature"] == "goal_match" and seen["provider"] == "Ollama" and seen["model"] == "gemma4:latest"


def test_provider_call_reports_the_provider(monkeypatch):
    from app.services import agent_service, text_generation

    seen = {}
    provider = {"id": "p1", "name": "Claude", "kind": "anthropic", "model": "claude-x", "external": True}
    monkeypatch.setattr(text_generation, "resolve", lambda feature: text_generation.Route(provider, None, "Claude"))

    def fake_turn(*a, **k):
        seen.update(ai_activity.snapshot()["active"][0])
        return {"content": "done"}

    monkeypatch.setattr(agent_service, "_anthropic_turn", fake_turn)
    assert text_generation.complete("hi", feature="goal_match") == "done"
    assert seen["title"] == "Goals · Claude" and seen["model"] == "claude-x"


def test_endpoint_and_mcp_carry_the_new_fields():
    with ai_activity.track("generate", feature="bubbler", provider="ChatGPT", model="gpt-x"):
        rest = client.get("/api/index/activity").json()["ollama"]["active"][0]
        r = client.post("/mcp", json={"jsonrpc": "2.0", "id": 2, "method": "tools/call", "params": {"name": "bublex_get_ai_activity", "arguments": {}}})
        mcp = r.json()["result"]["structuredContent"]["ollama"]["active"][0]
    for entry in (rest, mcp):
        assert entry["feature"] == "bubbler" and entry["feature_label"] == "Bubbler"
        assert entry["provider"] == "ChatGPT" and entry["model"] == "gpt-x" and entry["title"] == "Bubbler · ChatGPT"


def test_index_reports_the_last_embedding_model():
    with ai_activity.track("embed", provider="Ollama", model="nomic-embed-text"):
        pass
    assert client.get("/api/index/activity").json()["index"]["embedding_model"] == "nomic-embed-text"


def test_streamed_answer_is_attributed_to_its_feature(monkeypatch):
    from app.services import text_generation
    from app.services.ollama_service import OllamaService

    seen = []

    def fake_stream(self, message, context=None, model=None, query_classification=None):
        with ai_activity.track("generate", provider="Ollama", model="gemma4"):
            for piece in ("a", "b"):
                seen.append(ai_activity.snapshot()["active"][0]["feature"])
                yield piece

    monkeypatch.setattr(OllamaService, "chat_stream", fake_stream)
    monkeypatch.setattr(text_generation, "external_enabled", lambda: False)
    assert "".join(text_generation.complete_stream("x", feature="summary")) == "ab"
    assert seen == ["summary", "summary"] and ai_activity.current_feature() is None
