"""playbooks.generate: no hidden thinking, and an empty answer is tried once more, then reported (not shown as a blank panel)."""
import os
import sys
import tempfile

os.environ["DATABASE_URL"] = f"sqlite:///{os.path.join(tempfile.gettempdir(), 'bublex_generate_empty.db')}"
sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..")))

import pytest  # noqa: E402

from app.services import playbooks  # noqa: E402


class _Resp:
    def __init__(self, body):
        self.body = body

    def raise_for_status(self):
        pass

    def json(self):
        return self.body


class _Client:
    def __init__(self, bodies, seen):
        self.bodies, self.seen = list(bodies), seen

    def __enter__(self):
        return self

    def __exit__(self, *a):
        return False

    def post(self, path, json=None):
        self.seen.append(json)
        return _Resp(self.bodies.pop(0))


def _patch(monkeypatch, bodies):
    seen = []
    from app.services import ollama_service

    fake = _Client(bodies, seen)
    monkeypatch.setattr(ollama_service.OllamaService, "_post", lambda self, path, payload, **k: fake.post(path, json=payload))
    return seen


def test_generate_turns_thinking_off_and_returns_the_answer(monkeypatch):
    seen = _patch(monkeypatch, [{"response": "  Four.  "}])
    assert playbooks.generate("2+2?") == "Four."
    assert seen[0]["think"] is False and seen[0]["options"]["num_predict"] == playbooks.ANSWER_TOKENS


def test_an_empty_answer_is_tried_once_more(monkeypatch):
    seen = _patch(monkeypatch, [{"response": "", "thinking": "..."}, {"response": "Second try"}])
    assert playbooks.generate("question") == "Second try"
    assert len(seen) == 2


def test_two_empty_answers_become_a_clear_error(monkeypatch):
    _patch(monkeypatch, [{"response": ""}, {"response": "   "}])
    with pytest.raises(playbooks.ModelUnavailable, match="empty answer"):
        playbooks.generate("question")


def test_the_ask_endpoint_answers_503_with_that_message_instead_of_a_blank(monkeypatch):
    from fastapi.testclient import TestClient

    from app.database import init_db
    from app.main import app

    init_db()
    client = TestClient(app)
    client.put("/api/admin/features/personal_sources", json={"enabled": True})
    acc = client.post("/api/accounts", json={"name": "EmptyCo"}).json()
    _patch(monkeypatch, [{"response": ""}, {"response": ""}])
    r = client.post(f"/api/personal-sources/accounts/{acc['id']}/ask", json={"question": "What is new at EmptyCo?"})
    assert r.status_code == 503 and "empty answer" in r.json()["detail"]
    client.put("/api/admin/features/personal_sources", json={"enabled": False})
