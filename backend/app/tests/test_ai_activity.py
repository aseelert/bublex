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
