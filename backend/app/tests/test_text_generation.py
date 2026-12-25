"""Models per feature: routing of AI text generation, the feature-models API, no key leak, call sites pass their id."""
import os
import sys
import tempfile

_DB_PATH = os.path.join(tempfile.gettempdir(), "bublex_text_generation_test.db")
if os.path.exists(_DB_PATH):
    os.remove(_DB_PATH)
os.environ["DATABASE_URL"] = f"sqlite:///{_DB_PATH}"
sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..")))

import json  # noqa: E402

import httpx  # noqa: E402
import pytest  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

from app.database import init_db  # noqa: E402
from app.main import app  # noqa: E402
from app.services import agent_providers, ai_http, text_generation  # noqa: E402
from app.services.ollama_service import OllamaService  # noqa: E402

init_db()
client = TestClient(app)
FLAG = "ai_external_features"
GATEWAY = "https://api.provider.example"


@pytest.fixture(autouse=True)
def cfg(tmp_path, monkeypatch):
    monkeypatch.setenv("BUBLEX_AGENT_CONFIG", str(tmp_path / "agent.json"))
    client.put(f"/api/admin/features/{FLAG}", json={"enabled": False})
    yield tmp_path
    client.put(f"/api/admin/features/{FLAG}", json={"enabled": False})


class _Http:
    """Stands in for httpx.Client in agent_service; records the requests."""
    seen: list = []

    def __init__(self, *a, **k):
        pass

    def __enter__(self):
        return self

    def __exit__(self, *a):
        return False

    def post(self, url, **kwargs):
        _Http.seen.append((url, kwargs))

        class R:
            status_code = 200
            text = ""

            def json(self_inner):
                if url.endswith("/v1/messages"):
                    return {"content": [{"type": "text", "text": "from claude"}]}
                return {"choices": [{"message": {"content": "from openai"}}]}

        return R()


@pytest.fixture
def http(monkeypatch):
    from app.services import agent_service

    _Http.seen = []
    monkeypatch.setattr(agent_service.httpx, "Client", _Http)
    # a feature call can be stopped by the user, so it goes through ai_http (see test_ai_stop.py for the stop itself)
    monkeypatch.setattr(agent_service.ai_http, "post", lambda url, stop=None, timeout=None, **kw: _Http().post(url, **kw))
    return _Http


@pytest.fixture
def ollama(monkeypatch):
    calls = []

    def fake_chat(self, message, context=None, model=None, query_classification=None):
        calls.append({"message": message, "context": context, "model": model})
        return "from ollama"

    monkeypatch.setattr(OllamaService, "chat", fake_chat)
    return calls


def _provider(kind="anthropic", model="claude-x"):
    url = GATEWAY if kind == "anthropic" else f"{GATEWAY}/v1"
    return agent_providers.save_provider({"name": "Gateway " + kind, "kind": kind, "base_url": url, "model": model, "api_key": "sk-secret-key"})


def test_flag_declared_default_off_without_db():
    flag = next(f for f in client.get("/api/admin/features").json() if f["key"] == FLAG)
    assert flag["default"] is False and flag["requires_db"] is False and flag["label"] == "External models for AI features"


def test_flag_off_uses_ollama_and_ignores_external_routes(ollama, http):
    pid = _provider()["id"]
    agent_providers.set_feature_models({"summary": {"provider_id": pid, "model": None}})
    assert text_generation.complete("write it", feature="summary") == "from ollama"
    assert http.seen == [] and ollama[0]["model"] is None


def test_local_model_route_applies_even_with_flag_off(ollama):
    agent_providers.set_feature_models({"title": {"provider_id": "ollama", "model": "gemma3:27b"}})
    text_generation.complete("t", feature="title")
    assert ollama[0]["model"] == "gemma3:27b"
    assert text_generation.model_used("title", "default") == "gemma3:27b"


def test_flag_on_anthropic_route_sends_prompt_to_gateway(ollama, http):
    pid = _provider("anthropic", "claude-x")["id"]
    client.put(f"/api/admin/features/{FLAG}", json={"enabled": True})
    agent_providers.set_feature_models({"summary": {"provider_id": pid, "model": "claude-y"}})
    assert text_generation.complete("Summarize this", feature="summary") == "from claude"
    url, kwargs = http.seen[0]
    assert url == f"{GATEWAY}/v1/messages" and ollama == []
    assert kwargs["json"]["model"] == "claude-y"
    assert kwargs["json"]["messages"] == [{"role": "user", "content": "Summarize this"}]
    assert "tools" not in kwargs["json"] and kwargs["headers"]["x-api-key"] == "sk-secret-key"
    assert text_generation.model_used("summary", "local") == "claude-y"


def test_global_default_applies_to_features_without_a_route(ollama, http):
    pid = _provider("anthropic", "claude-x")["id"]
    client.put(f"/api/admin/features/{FLAG}", json={"enabled": True})
    agent_providers.set_default_model(pid, "claude-d")
    agent_providers.set_feature_models({"title": {"provider_id": "ollama", "model": None}})
    assert text_generation.complete("Summarize", feature="summary") == "from claude"
    assert http.seen[0][1]["json"]["model"] == "claude-d" and ollama == []
    # a route to the local Ollama keeps that feature local
    assert text_generation.complete("t", feature="title") == "from ollama"
    assert len(http.seen) == 1
    assert text_generation.routed_elsewhere("summary") and not text_generation.routed_elsewhere("title")


def test_global_default_is_ignored_while_the_flag_is_off_and_goes_when_the_provider_is_deleted(ollama, http):
    pid = _provider()["id"]
    agent_providers.set_default_model(pid, None)
    assert text_generation.complete("x", feature="summary") == "from ollama" and http.seen == []
    assert agent_providers.get_default_model()["provider_id"] == pid
    agent_providers.delete_provider(pid)
    assert agent_providers.get_default_model() == {"provider_id": None, "model": None}


def test_api_default_provider_and_effective_route(cfg, monkeypatch):
    monkeypatch.setattr(OllamaService, "list_models", lambda self: ["llama3.2"])
    pid = _provider()["id"]
    assert client.get("/api/ai-settings/feature-models").json()["default"] == {"provider_id": None, "model": None}
    put = client.put("/api/ai-settings/feature-models", json={"routes": {"title": {"provider_id": "ollama", "model": None}}, "default": {"provider_id": pid, "model": "claude-d"}})
    assert put.status_code == 200
    body = put.json()
    by_id = {f["id"]: f for f in body["features"]}
    assert body["default"] == {"provider_id": pid, "model": "claude-d"}
    assert by_id["summary"]["provider_id"] is None and by_id["summary"]["effective_provider_id"] == pid and by_id["summary"]["effective_model"] == "claude-d"
    assert by_id["title"]["effective_provider_id"] == "ollama"
    assert "sk-secret-key" not in put.text
    # omitted default stays; an empty one goes back to local; unknown provider is a 422
    assert client.put("/api/ai-settings/feature-models", json={"routes": {}}).json()["default"]["provider_id"] == pid
    assert client.put("/api/ai-settings/feature-models", json={"routes": {}, "default": {"provider_id": None}}).json()["default"]["provider_id"] is None
    assert client.put("/api/ai-settings/feature-models", json={"routes": {}, "default": {"provider_id": "nope"}}).status_code == 422


def test_flag_on_openai_route_uses_chat_completions(http):
    pid = _provider("openai", "gpt-x")["id"]
    client.put(f"/api/admin/features/{FLAG}", json={"enabled": True})
    agent_providers.set_feature_models({"rewrite": {"provider_id": pid, "model": None}})
    assert text_generation.complete("Rewrite", feature="rewrite") == "from openai"
    url, kwargs = http.seen[0]
    assert url == f"{GATEWAY}/v1/chat/completions" and kwargs["json"]["model"] == "gpt-x" and "tools" not in kwargs["json"]


def test_context_builds_the_same_rag_prompt_for_a_provider(http):
    pid = _provider()["id"]
    client.put(f"/api/admin/features/{FLAG}", json={"enabled": True})
    agent_providers.set_feature_models({"chat": {"provider_id": pid, "model": None}})
    text_generation.complete("Respond in English.\nWhat happened?", feature="chat", context="NOTE: shipped on Monday")
    sent = http.seen[0][1]["json"]["messages"][0]["content"]
    assert "NOTE: shipped on Monday" in sent and "What happened?" in sent


def test_provider_failure_is_a_clear_error_without_fallback(monkeypatch, ollama):
    from app.services import agent_service

    pid = _provider()["id"]
    client.put(f"/api/admin/features/{FLAG}", json={"enabled": True})
    agent_providers.set_feature_models({"summary": {"provider_id": pid, "model": None}})

    def boom(*a, **k):
        raise agent_service.AgentError("The provider answered 401: bad key")

    monkeypatch.setattr(agent_service, "_anthropic_turn", boom)
    with pytest.raises(text_generation.TextGenerationError) as err:
        text_generation.complete("x", feature="summary")
    assert "401" in str(err.value) and ollama == []


def test_deleted_provider_route_is_dropped(ollama):
    pid = _provider()["id"]
    agent_providers.set_feature_models({"summary": {"provider_id": pid, "model": None}})
    agent_providers.delete_provider(pid)
    assert agent_providers.get_feature_models() == {}


def test_unknown_feature_is_a_programming_error():
    with pytest.raises(ValueError):
        text_generation.complete("x", feature="nope")


def test_api_get_put_validation_and_no_secrets(cfg, monkeypatch):
    monkeypatch.setattr(OllamaService, "list_models", lambda self: ["llama3.2", "gemma3:27b"])
    pid = _provider()["id"]
    data = client.get("/api/ai-settings/feature-models").json()
    assert data["enabled"] is False
    assert {f["id"] for f in data["features"]} == set(text_generation.FEATURES)
    assert all(f["provider_id"] is None and f["model"] is None for f in data["features"])
    assert data["providers"][0] == {"id": "ollama", "label": "Local Ollama", "kind": "ollama", "models": ["llama3.2", "gemma3:27b"]}
    assert any(p["id"] == pid and p["kind"] == "anthropic" and p["models"] == ["claude-x"] for p in data["providers"])

    put = client.put("/api/ai-settings/feature-models", json={"routes": {"summary": {"provider_id": pid, "model": "claude-z"}, "title": {"provider_id": "ollama", "model": "gemma3:27b"}}})
    assert put.status_code == 200
    by_id = {f["id"]: f for f in put.json()["features"]}
    assert by_id["summary"]["provider_id"] == pid and by_id["summary"]["model"] == "claude-z"
    assert by_id["title"]["provider_id"] == "ollama"
    assert "sk-secret-key" not in put.text and "api_key" not in put.text
    assert "sk-secret-key" not in client.get("/api/ai-settings/feature-models").text

    # PUT replaces all routes; an empty route is the local default
    again = client.put("/api/ai-settings/feature-models", json={"routes": {"summary": {"provider_id": None, "model": None}}}).json()
    assert all(f["provider_id"] is None and f["model"] is None for f in again["features"])

    assert client.put("/api/ai-settings/feature-models", json={"routes": {"bogus": {"provider_id": None}}}).status_code == 422
    assert client.put("/api/ai-settings/feature-models", json={"routes": {"summary": {"provider_id": "nope"}}}).status_code == 422
    assert oct((cfg / "agent.json").stat().st_mode & 0o777) == "0o600"


# ---- call sites pass their feature id --------------------------------------------------------------------

def _record(monkeypatch, *modules):
    seen = []

    def fake(prompt, *, feature, **kwargs):
        seen.append(feature)
        return "Titel"

    for module in modules:
        monkeypatch.setattr(module, "complete", fake)
    return seen


def test_title_and_rewrite_call_sites(monkeypatch):
    from app.api import ai

    seen = _record(monkeypatch, ai)
    assert client.post("/api/ai/generate-title", json={"content": "Some note about a meeting"}).status_code == 200
    account = client.post("/api/accounts", json={"name": "Rewrite Corp"}).json()
    assert client.post("/api/ai/rewrite-note", json={"content": "text to rewrite", "account_id": account["id"], "target_language": "en"}).status_code == 200
    # a general activity has no account yet
    assert client.post("/api/ai/rewrite-note", json={"content": "text to rewrite", "account_id": None, "target_language": "en"}).status_code == 200
    assert client.post("/api/ai/rewrite-note", json={"content": "text to rewrite", "account_id": 999999}).status_code == 404
    assert seen == ["title", "rewrite", "rewrite"]


def test_prompt_critique_and_activity_draft_call_sites(monkeypatch):
    from app.api import ai_settings
    from app.services import activity_suggestion

    seen = _record(monkeypatch, ai_settings, activity_suggestion)
    assert client.post("/api/ai-settings/critique-prompt", json={"prompt": "Do {content}"}).status_code == 200

    class _Note:
        title, content, due_date = "t", "c", None
        related_notes = []

    try:
        activity_suggestion.suggest_activity_from_note(_Note(), OllamaService())
    except Exception:
        pass  # the draft needs a real note; only the feature id matters here
    assert seen[0] == "prompt_critique" and "activity_draft" in seen


def test_provider_error_becomes_a_502_on_the_api(monkeypatch):
    from app.api import ai

    def boom(prompt, *, feature, **kwargs):
        raise text_generation.TextGenerationError("Note title could not use Claude: 401")

    monkeypatch.setattr(ai, "complete", boom)
    r = client.post("/api/ai/generate-title", json={"content": "Some note"})
    assert r.status_code == 502 and "401" in r.json()["detail"]


def test_account_ask_and_playbooks_have_their_own_feature_ids(cfg, monkeypatch):
    """The account question and the playbooks are separate model choices; the account question uses ``account_ask``."""
    from app.services import account_brief, playbooks

    assert text_generation.FEATURES["account_ask"]["label"] == "Ask about the account"
    assert "playbooks" in text_generation.FEATURES

    pid = _provider()["id"]
    client.put(f"/api/admin/features/{FLAG}", json={"enabled": True})
    agent_providers.set_feature_models({"account_ask": {"provider_id": pid, "model": "claude-ask"}})
    sent = []
    monkeypatch.setattr(text_generation, "complete", lambda prompt, *, feature, **k: sent.append(feature) or "answer")
    assert playbooks.generate("q", feature="account_ask") == "answer"
    assert sent == ["account_ask"]

    # ask() without an injected chat routes through generate(feature="account_ask")
    seen = []
    monkeypatch.setattr(playbooks, "generate", lambda prompt, max_tokens=0, feature="playbooks": seen.append(feature) or "ok")
    monkeypatch.setattr(account_brief, "AccountContext", lambda *a, **k: type("C", (), {"has_org": False})())
    monkeypatch.setattr(account_brief, "retrieve", lambda *a, **k: {"people": [], "play_groups": [], "notes": [], "contacts": []})
    monkeypatch.setattr(account_brief, "context_text", lambda *a, **k: "")
    monkeypatch.setattr(playbooks, "reader", lambda cfg: {})
    monkeypatch.setattr(account_brief, "ASK_PROMPT", "{account}{question}{context}{conversation}")
    account = type("A", (), {"name": "Acme"})()
    out = account_brief.ask(None, account, {}, None, None, "who?")
    assert out["answer"] == "ok" and seen == ["account_ask"]


def test_provider_config_file_is_private_from_creation(cfg):
    import stat

    agent_providers.set_feature_models({"title": {"provider_id": None, "model": "x"}})
    path = agent_providers.config_path()
    assert stat.S_IMODE(path.stat().st_mode) == 0o600
    assert not path.with_suffix(".tmp").exists()


# ---- streaming for Claude and OpenAI-compatible providers (#113, part 2) --------------------------------

def _sse(*events):
    return ("".join(f"data: {json.dumps(e)}\n\n" if isinstance(e, dict) else f"data: {e}\n\n" for e in events)).encode()


def _fake_stream(monkeypatch, body, status=200, seen=None):
    def handler(request):
        if seen is not None:
            seen.append((str(request.url), json.loads(request.content), dict(request.headers)))
        return httpx.Response(status, content=body)

    monkeypatch.setattr(ai_http, "_transport", httpx.MockTransport(handler))


def test_claude_route_streams_piece_by_piece(monkeypatch):
    pid = _provider("anthropic", "claude-x")["id"]
    client.put(f"/api/admin/features/{FLAG}", json={"enabled": True})
    agent_providers.set_feature_models({"summary": {"provider_id": pid, "model": None}})
    seen = []
    _fake_stream(monkeypatch, _sse(
        {"type": "message_start"}, {"type": "content_block_delta", "delta": {"type": "thinking_delta", "thinking": "hmm"}},
        {"type": "content_block_delta", "delta": {"type": "text_delta", "text": "Hel"}},
        {"type": "content_block_delta", "delta": {"type": "text_delta", "text": "lo"}}, {"type": "message_stop"}), seen=seen)
    assert list(text_generation.complete_stream("Summarize", feature="summary")) == ["Hel", "lo"]
    url, body, headers = seen[0]
    assert url == f"{GATEWAY}/v1/messages" and body["stream"] is True and "tools" not in body
    assert body["messages"] == [{"role": "user", "content": "Summarize"}] and headers["x-api-key"] == "sk-secret-key"


def test_openai_route_streams_piece_by_piece(monkeypatch):
    pid = _provider("openai", "gpt-x")["id"]
    client.put(f"/api/admin/features/{FLAG}", json={"enabled": True})
    agent_providers.set_default_model(pid, None)  # also through the global default
    seen = []
    _fake_stream(monkeypatch, _sse({"choices": [{"delta": {"role": "assistant"}}]}, {"choices": [{"delta": {"content": "A"}}]},
                                  {"choices": [{"delta": {"content": "B"}}]}, "[DONE]"), seen=seen)
    assert "".join(text_generation.complete_stream("Rewrite", feature="rewrite")) == "AB"
    assert seen[0][0] == f"{GATEWAY}/v1/chat/completions" and seen[0][1]["stream"] is True


def test_stream_retries_without_an_optional_key_the_server_refuses(monkeypatch):
    pid = _provider("openai", "gpt-5-x")["id"]
    client.put(f"/api/admin/features/{FLAG}", json={"enabled": True})
    agent_providers.set_feature_models({"chat": {"provider_id": pid, "model": None}})
    calls = []

    def handler(request):
        body = json.loads(request.content)
        calls.append(body)
        if "reasoning_effort" in body:
            return httpx.Response(400, json={"error": {"message": "Unsupported parameter: reasoning_effort"}})
        return httpx.Response(200, content=_sse({"choices": [{"delta": {"content": "ok"}}]}, "[DONE]"))

    monkeypatch.setattr(ai_http, "_transport", httpx.MockTransport(handler))
    assert "".join(text_generation.complete_stream("q", feature="chat")) == "ok"
    assert len(calls) == 2 and "reasoning_effort" not in calls[1]


def test_stream_errors_are_readable_and_empty_answers_too(monkeypatch):
    pid = _provider("anthropic")["id"]
    client.put(f"/api/admin/features/{FLAG}", json={"enabled": True})
    agent_providers.set_feature_models({"summary": {"provider_id": pid, "model": None}})
    _fake_stream(monkeypatch, b'{"error": "bad key"}', status=401)
    with pytest.raises(text_generation.TextGenerationError, match="401"):
        list(text_generation.complete_stream("x", feature="summary"))
    _fake_stream(monkeypatch, _sse({"type": "error", "error": {"message": "overloaded"}}))
    with pytest.raises(text_generation.TextGenerationError, match="overloaded"):
        list(text_generation.complete_stream("x", feature="summary"))
    _fake_stream(monkeypatch, _sse({"type": "message_stop"}))
    with pytest.raises(text_generation.TextGenerationError, match="empty answer"):
        list(text_generation.complete_stream("x", feature="summary"))


def test_stop_raises_ai_stopped_and_gives_no_partial_text(monkeypatch):
    from app.services import ai_activity

    pid = _provider("anthropic")["id"]
    client.put(f"/api/admin/features/{FLAG}", json={"enabled": True})
    agent_providers.set_feature_models({"summary": {"provider_id": pid, "model": None}})
    _fake_stream(monkeypatch, _sse({"type": "content_block_delta", "delta": {"type": "text_delta", "text": "a"}},
                                  {"type": "content_block_delta", "delta": {"type": "text_delta", "text": "b"}}, {"type": "message_stop"}))
    gen = text_generation.complete_stream("x", feature="summary")
    assert next(gen) == "a"
    assert ai_activity.cancel(everything=True)  # the user clicks Stop (or the X on the indicator)
    with pytest.raises(ai_activity.AiStopped):
        list(gen)
    assert ai_activity.snapshot()["active"] == []


def test_bob_shell_still_answers_in_one_piece(monkeypatch):
    monkeypatch.setattr(text_generation, "resolve", lambda feature: text_generation.Route({"kind": "bob", "name": "Bob"}, None, "Bob"))
    monkeypatch.setattr(text_generation, "complete", lambda *a, **k: "whole answer")
    assert list(text_generation.complete_stream("x", feature="summary")) == ["whole answer"]


# ---- error pages and short outages of a provider --------------------------------------------------------

ERROR_PAGE = b"<!DOCTYPE html>\n<!--[if lt IE 7]> <html class=\"no-js ie6 oldie\" lang=\"en-US\"> <![endif]--><html><title>525</title></html>"


def _route_to(monkeypatch, feature, *answers, kind="openai", model="gpt-x"):
    """Route ``feature`` to a provider that gives these (status, body) answers in turn, the last one for good."""
    pid = _provider(kind, model)["id"]
    client.put(f"/api/admin/features/{FLAG}", json={"enabled": True})
    agent_providers.set_feature_models({feature: {"provider_id": pid, "model": None}})
    calls = []

    def handler(request):
        calls.append(json.loads(request.content))
        status, body = answers[min(len(calls), len(answers)) - 1]
        return httpx.Response(status, content=body if isinstance(body, bytes) else json.dumps(body).encode())

    monkeypatch.setattr(ai_http, "_transport", httpx.MockTransport(handler))
    monkeypatch.setattr(ai_http, "RETRY_DELAYS", (0.0, 0.0))
    return calls


ANSWER = (200, {"choices": [{"message": {"content": "written"}}]})


@pytest.mark.parametrize("write", [
    lambda: text_generation.complete("x", feature="manager_report"),
    lambda: "".join(text_generation.complete_stream("x", feature="manager_report")),
], ids=["whole", "streamed"])
def test_an_error_page_becomes_a_short_message(monkeypatch, write):
    calls = _route_to(monkeypatch, "manager_report", (525, ERROR_PAGE))
    with pytest.raises(text_generation.TextGenerationError) as err:
        write()
    text = str(err.value)
    assert "525" in text and "api.provider.example" in text and "temporary" in text
    assert "<" not in text and len(text) < 300
    assert len(calls) == 3


def test_a_short_outage_is_tried_again(monkeypatch):
    calls = _route_to(monkeypatch, "manager_report", (525, ERROR_PAGE), ANSWER)
    assert text_generation.complete("x", feature="manager_report") == "written"
    assert len(calls) == 2
    calls = _route_to(monkeypatch, "summary", (503, b""), (200, _sse({"choices": [{"delta": {"content": "ok"}}]}, "[DONE]")))
    assert "".join(text_generation.complete_stream("x", feature="summary")) == "ok"
    assert len(calls) == 2


@pytest.mark.parametrize("status", [401, 429, 500, 504, 524])
def test_other_errors_are_not_tried_again_and_keep_the_providers_words(monkeypatch, status):
    calls = _route_to(monkeypatch, "manager_report", (status, {"error": {"message": "in the provider's words"}}))
    with pytest.raises(text_generation.TextGenerationError, match=rf"{status} .*in the provider's words"):
        text_generation.complete("x", feature="manager_report")
    assert len(calls) == 1


@pytest.mark.parametrize("write", [
    lambda: text_generation.complete("x", feature="manager_report"),
    lambda: list(text_generation.complete_stream("x", feature="manager_report")),
], ids=["whole", "streamed"])
def test_stop_ends_the_wait_before_the_next_try(monkeypatch, write):
    import threading
    import time

    from app.services import ai_activity

    calls = _route_to(monkeypatch, "manager_report", (525, ERROR_PAGE))
    monkeypatch.setattr(ai_http, "RETRY_DELAYS", (30.0, 30.0))
    threading.Timer(0.5, lambda: ai_activity.cancel(everything=True)).start()
    started = time.monotonic()
    with pytest.raises(ai_activity.AiStopped):
        write()
    assert time.monotonic() - started < 10 and len(calls) == 1


def test_a_failed_report_question_is_not_sent_again_with_the_next_one(monkeypatch):
    calls = _route_to(monkeypatch, "manager_report", (401, {"error": "bad key"}), ANSWER)
    body = {"conversation_id": "failed-question", "filters": {"dateRange": {"start": "2026-12-01", "end": "2026-12-31"}, "accountIds": []}}
    failed = client.post("/api/manager-report/chat", json={**body, "message": "FIRST QUESTION"})
    assert failed.status_code == 502 and "bad key" in failed.json()["detail"]
    assert client.post("/api/manager-report/chat", json={**body, "message": "SECOND QUESTION"}).status_code == 200
    assert "FIRST QUESTION" in str(calls[0]) and "FIRST QUESTION" not in str(calls[1])


def test_ollama_errors_are_readable_too(monkeypatch):
    monkeypatch.setattr(ai_http, "_transport", httpx.MockTransport(lambda request: httpx.Response(502, content=ERROR_PAGE)))
    with pytest.raises(Exception, match="502") as err:
        OllamaService().chat("x")
    assert "<" not in str(err.value) and "temporary" in str(err.value)
