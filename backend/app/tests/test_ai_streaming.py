"""Streaming AI endpoints: tokens from a fake Ollama stream, the final event, errors, and stopping the model."""
import asyncio
import json
import os
import sys
import tempfile
import uuid

_DB_PATH = os.path.join(tempfile.gettempdir(), "bublex_ai_streaming.db")
if os.path.exists(_DB_PATH):
    os.remove(_DB_PATH)
os.environ.setdefault("DATABASE_URL", f"sqlite:///{_DB_PATH}")
sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..")))

import httpx  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

from app.database import init_db  # noqa: E402
from app.main import app  # noqa: E402
from app.services import ollama_service as svc  # noqa: E402
from app.services.sse import sse_response  # noqa: E402

init_db()
client = TestClient(app)


def _ndjson(*pieces, error=None):
    lines = [json.dumps({"response": p, "done": False}) for p in pieces]
    if error:
        lines.append(json.dumps({"error": error}))
    else:
        lines.append(json.dumps({"response": "", "done": True}))
    return ("\n".join(lines) + "\n").encode()


def _fake_ollama(monkeypatch, body, status=200, seen=None):
    def handler(request):
        if seen is not None:
            seen.append(json.loads(request.content))
        return httpx.Response(status, content=body)

    monkeypatch.setattr(svc.OllamaService, "_get_client",
                        lambda self: httpx.Client(base_url="http://ollama.test", transport=httpx.MockTransport(handler)))


def _events(text):
    out = []
    for block in text.strip().split("\n\n"):
        name, data = block.split("\n", 1)
        out.append((name.removeprefix("event: "), json.loads(data.removeprefix("data: "))))
    return out


def test_chat_stream_pieces(monkeypatch):
    seen = []
    _fake_ollama(monkeypatch, _ndjson("Hel", "lo ", "world"), seen=seen)
    assert "".join(svc.OllamaService().chat_stream("hi")) == "Hello world"
    assert seen[0]["stream"] is True


def test_chat_stream_ollama_error_line(monkeypatch):
    _fake_ollama(monkeypatch, _ndjson("a", error="model not found"))
    gen = svc.OllamaService().chat_stream("hi")
    assert next(gen) == "a"
    try:
        next(gen)
        assert False, "expected an error"
    except Exception as exc:
        assert "model not found" in str(exc)


def _note():
    tag = uuid.uuid4().hex[:6]
    account = client.post("/api/accounts", json={"name": f"Stream {tag}"}).json()["id"]
    note = client.post(f"/api/accounts/{account}/notes", json={"title": f"N {tag}", "content": "Pilot scope agreed.", "account_id": account}).json()["id"]
    return account, note


def test_summarize_note_stream_tokens_then_done(monkeypatch):
    account, note = _note()
    _fake_ollama(monkeypatch, _ndjson("Sum", "mary ", "text"))
    r = client.post("/api/ai/summarize-note/stream", json={"note_id": note, "account_id": account})
    assert r.status_code == 200
    assert r.headers["content-type"].startswith("text/event-stream")
    events = _events(r.text)
    assert [e for e, _ in events[:-1]] == ["token"] * 3
    assert "".join(d["t"] for _, d in events[:-1]) == "Summary text"
    name, done = events[-1]
    assert name == "done" and done["summary"] == "Summary text" and "llm_model_used" in done


def test_summarize_note_stream_errors_become_events(monkeypatch):
    r = client.post("/api/ai/summarize-note/stream", json={"note_id": 999999, "account_id": 999999})
    assert r.status_code == 200
    assert _events(r.text) == [("error", {"detail": "Note not found", "status": 404})]
    account, note = _note()
    _fake_ollama(monkeypatch, b"boom", status=500)
    events = _events(client.post("/api/ai/summarize-note/stream", json={"note_id": note, "account_id": account}).text)
    assert events[-1][0] == "error" and events[-1][1]["status"] == 500


def test_missing_model_is_a_clear_502(monkeypatch):
    """Ollama answers 404 "model not found" when the chosen chat model is not installed: say so instead of a bare 500."""
    account, note = _note()
    _fake_ollama(monkeypatch, json.dumps({"error": "model 'nomodel' not found"}).encode(), status=404)
    events = _events(client.post("/api/ai/summarize-note/stream", json={"note_id": note, "account_id": account}).text)
    name, data = events[-1]
    assert name == "error" and data["status"] == 502
    assert "not installed in Ollama" in data["detail"] and "ollama pull" in data["detail"]
    r = client.post("/api/ai/summarize-note", json={"note_id": note, "account_id": account})
    assert r.status_code == 502 and "not installed in Ollama" in r.json()["detail"]


def test_plain_summarize_still_works(monkeypatch):
    account, note = _note()
    monkeypatch.setattr(svc.OllamaService, "chat", lambda self, *a, **k: "plain")
    r = client.post("/api/ai/summarize-note", json={"note_id": note, "account_id": account})
    assert r.status_code == 200 and r.json()["summary"] == "plain"


def test_chat_stream_done_carries_the_response(monkeypatch):
    from app.api import ai as ai_module

    class FakeQuery:
        def __init__(self, db):
            pass

        def classify_query(self, message):
            return "content"

        def process_content_query(self, message, **kwargs):
            return {"type": "content", "results": [{"note_id": 1, "title": "Kickoff", "content": "x" * 80, "account_name": "A"}]}

        def format_context_for_ollama(self, result):
            return "context " * 20

    monkeypatch.setattr(ai_module, "QueryService", FakeQuery)
    monkeypatch.setattr(ai_module, "build_citations", lambda db, results: [])
    monkeypatch.setattr(svc.OllamaService, "classify_query_type", lambda self, *a, **k: "content_focused")
    _fake_ollama(monkeypatch, _ndjson("An", "swer"))
    r = client.post("/api/ai/chat/stream", json={"message": "What?", "account_id": 1})
    events = _events(r.text)
    assert events[0] == ("token", {"t": "An"})
    name, done = events[-1]
    assert name == "done" and done["response"].startswith("Answer") and done["milvus_titles"] == ["Kickoff"]


def test_disconnect_closes_the_generator():
    closed = []

    def make():
        try:
            for i in range(100):
                yield ("token", {"t": str(i)})
        finally:
            closed.append(True)

    class Req:
        calls = 0

        async def is_disconnected(self):
            Req.calls += 1
            return Req.calls > 2

    async def run():
        resp = sse_response(Req(), make)
        return [chunk async for chunk in resp.body_iterator]

    chunks = asyncio.run(run())
    assert len(chunks) == 2 and closed == [True]
