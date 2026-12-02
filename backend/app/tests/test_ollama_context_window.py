"""Every generate call asks Ollama for a context window that fits the prompt (Ollama's default silently cuts it)."""
import os
import sys
import tempfile

os.environ["DATABASE_URL"] = f"sqlite:///{os.path.join(tempfile.gettempdir(), 'bublex_ollama_ctx.db')}"
sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..")))

from app.services import ollama_service as svc  # noqa: E402


def test_context_window_default_and_long_prompts():
    assert svc.context_window("short") == 16384
    assert svc.context_window("x" * 70000) == 22528          # 20000 + 2048 tokens, rounded up to 2048
    assert svc.context_window("x" * 10_000_000) == 131072     # capped


def test_chat_sends_num_ctx(monkeypatch):
    sent = {}

    class Resp:
        def raise_for_status(self):
            pass

        def json(self):
            return {"response": "ok"}

    class Client:
        def __enter__(self):
            return self

        def __exit__(self, *a):
            return False

        def post(self, path, json):
            sent.update(path=path, payload=json)
            return Resp()

    s = svc.OllamaService(use_db_settings=False)
    monkeypatch.setattr(s, "_get_client", lambda: Client())
    assert s.chat("hello", context=None) == "ok"
    assert sent["path"] == "/api/generate" and sent["payload"]["options"]["num_ctx"] == 16384
