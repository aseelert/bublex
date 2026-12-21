"""Agent chat: providers, confirmation of writes, flag, no key leak."""
import json
import os
import sys
import tempfile

# Own temporary database, set before the app is imported: these tests switch feature flags and must never touch
# the real database in database/.
_DB_PATH = os.path.join(tempfile.gettempdir(), "bublex_agent_test.db")
if os.path.exists(_DB_PATH):
    os.remove(_DB_PATH)
os.environ["DATABASE_URL"] = f"sqlite:///{_DB_PATH}"
sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..")))

import pytest  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

from app.database import init_db  # noqa: E402
from app.main import app  # noqa: E402
from app.services import agent_providers, agent_service  # noqa: E402

init_db()
client = TestClient(app)


@pytest.fixture(autouse=True)
def cfg(tmp_path, monkeypatch):
    monkeypatch.setenv("BUBLEX_AGENT_CONFIG", str(tmp_path / "agent.json"))
    client.put("/api/admin/features/agent_chat", json={"enabled": True})
    yield tmp_path
    client.put("/api/admin/features/agent_chat", json={"enabled": False})


def test_flag_default_off_and_403_when_off():
    client.put("/api/admin/features/agent_chat", json={"enabled": False})
    assert client.post("/api/agent/chat", json={"transcript": []}).status_code == 403
    assert any(f["key"] == "agent_chat" and f["default"] is False for f in client.get("/api/admin/features").json())


def test_provider_crud_never_returns_the_key(cfg):
    r = client.post("/api/agent/providers", json={"name": "Claude", "kind": "anthropic", "base_url": "https://api.provider.example/", "model": "claude-sonnet-5-5", "api_key": "sk-secret"})
    assert r.status_code == 200 and r.json()["has_key"] is True and "api_key" not in r.json()
    pid = r.json()["id"]
    assert "sk-secret" not in client.get("/api/agent/status").text
    # update without a key keeps the stored one
    client.post("/api/agent/providers", json={"id": pid, "name": "Claude", "kind": "anthropic", "base_url": "https://api.provider.example", "model": "x"})
    assert agent_providers.get_provider(pid)["api_key"] == "sk-secret"
    assert oct((cfg / "agent.json").stat().st_mode & 0o777) == "0o600"
    assert client.delete(f"/api/agent/providers/{pid}").status_code == 200
    assert client.delete(f"/api/agent/providers/{pid}").status_code == 404


def test_provider_validation():
    assert client.post("/api/agent/providers", json={"name": "x", "kind": "bogus", "base_url": "https://a", "model": "m"}).status_code == 422
    assert client.post("/api/agent/providers", json={"name": "x", "kind": "openai", "base_url": "nope", "model": "m", "api_key": "k"}).status_code == 422
    assert client.post("/api/agent/providers", json={"name": "x", "kind": "openai", "base_url": "https://api.provider.example/v1", "model": "m"}).status_code == 422  # no key


def _scripted(monkeypatch, replies):
    seen = []

    def turn(provider, system, transcript, specs):
        seen.append(list(transcript))
        return replies.pop(0)

    monkeypatch.setitem(agent_service._TURNS, "ollama", turn)
    return seen


def test_read_tool_runs_and_answer_returned(monkeypatch):
    _scripted(monkeypatch, [
        {"content": "", "tool_calls": [{"id": "c1", "name": "bublex_list_accounts", "arguments": {"limit": 1}}]},
        {"content": "Done.", "tool_calls": []},
    ])
    r = client.post("/api/agent/chat", json={"transcript": [{"role": "user", "content": "accounts?"}]}).json()
    assert r["status"] == "done" and r["answer"] == "Done."
    assert r["steps"][0]["tool"] == "bublex_list_accounts" and r["steps"][0]["ok"] is True


def test_stream_finishes_a_note_review_beyond_six_rounds(monkeypatch):
    seen = _scripted(monkeypatch, [
        *[{"content": "", "tool_calls": [{"id": f"c{i}", "name": "bublex_list_notes", "arguments": {"skip": i}}]} for i in range(8)],
        {"content": "Reviewed all notes.", "tool_calls": []},
    ])
    payload = {"transcript": [{"role": "user", "content": "Review all notes"}]}
    response = client.post("/api/agent/chat/stream", json=payload)
    events = [json.loads(line) for line in response.text.splitlines() if line]
    assert events[0]["type"] == "ready"
    assert events[1]["step"]["running"] and events[1]["step"]["tool"] == "bublex_list_notes"
    assert events[2]["step"]["ok"] and not events[2]["step"].get("running")
    assert events[-1]["result"]["answer"] == "Reviewed all notes."
    assert len(seen) == 9 and len(events[-1]["result"]["steps"]) == 8


def test_mixed_stack_proposal_waits_for_confirmation_and_does_not_repeat_reads(monkeypatch):
    seen = []
    monkeypatch.setattr(agent_service, "run_tool", lambda db, name, args, **kw: (seen.append(name) or "{}", True))
    _scripted(monkeypatch, [
        {"content": "", "tool_calls": [
            {"id": "st", "name": "bublex_stack_note", "arguments": {"note_id": 11, "under_note_id": 144}},
            {"id": "lk", "name": "bublex_list_note_links", "arguments": {"note_id": 144}},
        ]},
        {"content": "Stacked.", "tool_calls": []},
    ])
    first = client.post("/api/agent/chat", json={"transcript": [{"role": "user", "content": "stack it"}]}).json()
    assert first["status"] == "needs_confirmation" and seen == ["bublex_list_note_links"]
    response = client.post("/api/agent/chat/stream", json={"transcript": first["transcript"], "approved": True})
    events = [json.loads(line) for line in response.text.splitlines() if line]
    assert seen == ["bublex_list_note_links", "bublex_stack_note"]
    assert events[2]["step"]["write"] and events[2]["step"]["ok"]
    assert events[-1]["result"]["answer"] == "Stacked."


def test_merge_preview_runs_before_confirmation_for_the_actual_merge(monkeypatch):
    seen = []
    monkeypatch.setattr(agent_service, "run_tool", lambda db, name, args, **kw: (seen.append(args.get("dry_run")) or "{}", True))
    _scripted(monkeypatch, [
        {"content": "", "tool_calls": [
            {"id": "preview", "name": "bublex_merge_notes", "arguments": {"note_ids": [11, 12], "dry_run": True}},
        ]},
        {"content": "", "tool_calls": [
            {"id": "merge", "name": "bublex_merge_notes", "arguments": {"note_ids": [11, 12]}},
        ]},
    ])
    result = client.post("/api/agent/chat", json={"transcript": [{"role": "user", "content": "Merge my notes"}]}).json()
    assert result["status"] == "needs_confirmation"
    assert result["steps"][0]["write"] is False
    assert [call["id"] for call in result["pending"]] == ["merge"]
    assert seen == [True]


def test_stop_between_approved_writes_keeps_first_result(monkeypatch):
    from threading import Event

    stop = Event()
    seen = []

    def run_tool(db, name, args, **kwargs):
        seen.append(args["note_id"])
        stop.set()
        return "{}", True

    monkeypatch.setattr(agent_service, "run_tool", run_tool)
    transcript = [
        {"role": "user", "content": "Stack both notes."},
        {"role": "assistant", "content": "", "tool_calls": [
            {"id": str(i), "name": "bublex_stack_note", "arguments": {"note_id": i, "under_note_id": 144}}
            for i in (11, 12)
        ]},
    ]
    result = agent_service.run(None, {"kind": "ollama"}, transcript, approved=True, stop=stop)
    assert result["status"] == "stopped" and seen == [11]
    assert result["steps"][0]["ok"]
    assert [item["tool_call_id"] for item in result["transcript"] if item["role"] == "tool"] == ["11", "12"]


def test_oversized_account_note_list_keeps_working_pagination():
    rows = [{"id": i, "title": f"Note {i}", "preview": "long excerpt " * 70} for i in range(35)]
    result = json.loads(agent_service.format_result({"notes": rows, "total": 40, "skip": 5, "has_more": False}, 1600))
    ids = [row["id"] for row in result["notes"]]
    assert ids == list(range(len(ids))) and ids
    assert result["has_more"] and result["total"] == 40 and result["next_skip"] == 5 + len(ids)


def test_context_compaction_preserves_pending_calls_and_next_note_offsets():
    from app.services.agent_context import compact_transcript

    note = {"id": 11, "title": "Kafka", "account_id": 1, "content": "x" * 8000, "content_offset": 4500, "next_content_offset": 12500}
    old = [{"role": "user", "content": "x" * 12000}, {"role": "assistant", "content": "Earlier answer."}]
    current = [
        {"role": "user", "content": "Stack the Kafka notes."},
        {"role": "assistant", "content": "", "tool_calls": [
            {"id": "r", "name": "bublex_get_note", "arguments": {"note_id": 11}},
            {"id": "w", "name": "bublex_stack_note", "arguments": {"note_id": 11, "under_note_id": 144}},
        ]},
        {"role": "tool", "tool_call_id": "r", "name": "bublex_get_note", "content": json.dumps({"note": note})},
    ]
    compacted = compact_transcript(old + current, 2500, agent_service.is_write)
    compact_note = json.loads(compacted[-1]["content"])["note"]
    assert compacted[0] == current[0]
    assert compact_note["next_content_offset"] == 4500 + len(compact_note["content"])
    assert [call["id"] for call in agent_service._unanswered_calls(compacted)] == ["w"]


def test_write_waits_for_confirmation_then_runs(monkeypatch):
    calls = []
    monkeypatch.setattr(agent_service, "run_tool", lambda db, n, a, internal=False, scope="local": (calls.append(n) or "{}", True))
    _scripted(monkeypatch, [
        {"content": "", "tool_calls": [{"id": "w1", "name": "bublex_create_note", "arguments": {"account_id": 1, "title": "t"}}]},
        {"content": "Created.", "tool_calls": []},
    ])
    first = client.post("/api/agent/chat", json={"transcript": [{"role": "user", "content": "note"}]}).json()
    assert first["status"] == "needs_confirmation" and first["pending"][0]["tool"] == "bublex_create_note" and calls == []
    second = client.post("/api/agent/chat", json={"transcript": first["transcript"], "approved": True}).json()
    assert second["status"] == "done" and calls == ["bublex_create_note"]


def test_declined_write_is_not_run(monkeypatch):
    calls = []
    monkeypatch.setattr(agent_service, "run_tool", lambda db, n, a, internal=False, scope="local": (calls.append(n) or "{}", True))
    _scripted(monkeypatch, [
        {"content": "", "tool_calls": [{"id": "w1", "name": "bublex_create_action_item", "arguments": {}}]},
        {"content": "Ok, not creating it.", "tool_calls": []},
    ])
    first = client.post("/api/agent/chat", json={"transcript": [{"role": "user", "content": "x"}]}).json()
    second = client.post("/api/agent/chat", json={"transcript": first["transcript"], "approved": False}).json()
    assert calls == [] and second["steps"][0]["declined"] is True


def test_tools_outside_the_agent_list_are_refused():
    text, ok = agent_service.run_tool(None, "bublex_delete_account", {"account_id": 1})
    assert ok is False and "not available" in text


def test_default_tool_list_has_no_delete_tools():
    names = [t["name"] for t in agent_service.tool_specs()]
    assert names and not [n for n in names if "delete" in n]
    assert {"bublex_find", "bublex_create_note"} <= set(names) and len(names) <= agent_service.MAX_TOOLS


def test_tools_can_be_chosen_freely():
    body = client.get("/api/agent/tools").json()
    assert body["max"] is None and body["token_hint"] == 12000 and body["is_default"] is True  # a note, not a limit
    assert all(t["tokens"] > 0 for t in body["tools"])
    assert body["preset"] == "small"
    kinds = {t["name"]: t["kind"] for t in body["tools"]}
    assert kinds["bublex_delete_note"] == "delete" and kinds["bublex_find"] == "read"
    assert "bublex_export_account" not in kinds and "bublex_transcribe_audio" not in kinds  # file payloads are never offered
    ok = client.put("/api/agent/tools", json={"tools": ["bublex_find", "bublex_delete_note"]})
    assert ok.status_code == 200 and [t["name"] for t in ok.json()["tools"] if t["selected"]] == ["bublex_delete_note", "bublex_find"]
    assert [t["name"] for t in agent_service.tool_specs()] == ["bublex_find", "bublex_delete_note"]
    assert agent_service.is_write("bublex_delete_note") is True  # a delete still waits for the user
    assert client.get("/api/agent/tools").json()["preset"] == "custom"
    many = list(kinds)[:40]  # above the recommended 27: allowed for larger local models
    r = client.put("/api/agent/tools", json={"tools": many})
    assert r.status_code == 200 and sum(t["selected"] for t in r.json()["tools"]) == 40
    assert client.put("/api/agent/tools", json={"tools": ["bublex_nope"]}).status_code == 422
    assert client.put("/api/agent/tools", json={"tools": None}).json()["is_default"] is True


def test_a_tool_that_is_not_selected_cannot_run():
    client.put("/api/agent/tools", json={"tools": ["bublex_find"]})
    text, ok = agent_service.run_tool(None, "bublex_create_note", {"account_id": 1, "title": "x"})
    assert ok is False and "not available" in text
    client.put("/api/agent/tools", json={"tools": None})


def test_adapters_translate_tool_calls(monkeypatch):
    class R:
        status_code = 200
        text = ""

        def __init__(self, data):
            self.data = data

        def json(self):
            return self.data

    class C:
        def __init__(self, data):
            self.data = data

        def __enter__(self):
            return self

        def __exit__(self, *a):
            return False

        def post(self, url, **kw):
            C.last = (url, kw)
            return R(self.data)

    specs = agent_service.tool_specs()[:1]
    tr = [{"role": "user", "content": "hi"}]
    monkeypatch.setattr(agent_service.httpx, "Client", lambda **k: C({"choices": [{"message": {"content": "", "tool_calls": [{"id": "a", "function": {"name": "n", "arguments": json.dumps({"x": 1})}}]}}]}))
    out = agent_service._openai_turn({"base_url": "https://api.openai.com/v1", "model": "m", "api_key": "k"}, "s", tr, specs)
    assert out["tool_calls"] == [{"id": "a", "name": "n", "arguments": {"x": 1}}]
    assert C.last[0] == "https://api.openai.com/v1/chat/completions" and C.last[1]["headers"]["Authorization"] == "Bearer k"
    monkeypatch.setattr(agent_service.httpx, "Client", lambda **k: C({"content": [{"type": "text", "text": "hi"}, {"type": "tool_use", "id": "t", "name": "n", "input": {"y": 2}}]}))
    out = agent_service._anthropic_turn({"base_url": "https://api.anthropic.com", "model": "m", "api_key": "k"}, "s", tr, specs)
    assert out == {"content": "hi", "tool_calls": [{"id": "t", "name": "n", "arguments": {"y": 2}}]}
    assert C.last[0].endswith("/v1/messages") and C.last[1]["headers"]["x-api-key"] == "k"


# ----------------------------------------------------------------------- customers from e-mail addresses

def _db():
    from app.database import SessionLocal
    return SessionLocal()


def test_candidates_are_external_addresses_with_names(monkeypatch):
    monkeypatch.setenv("BUBLEX_INTERNAL_DOMAINS", "acme-internal.example")
    db = _db()
    try:
        text = "Von: Marcus Lee <andreas.kocher@kunde-test.example>, Cc: Alex Morgan <alex.morgan@acme-internal.example>, jane.doe@other-test.example"
        found = agent_service.customer_candidates(db, [text])
        assert [(c["name"], c["email"]) for c in found] == [("Marcus Lee", "andreas.kocher@kunde-test.example"), ("Jane Doe", "jane.doe@other-test.example")]
        assert all(c["customer_id"] is None for c in found)
    finally:
        db.close()


def test_write_confirmation_lists_candidates_and_ticked_ones_are_created_and_linked(monkeypatch):
    ran = []

    def fake_run_tool(db, name, args, internal=False, scope='local'):
        ran.append((name, args))
        if name == "bublex_create_customer":
            return json.dumps({"created": True, "customer": {"id": 77}}), True
        return "{}", True

    monkeypatch.setattr(agent_service, "run_tool", fake_run_tool)
    monkeypatch.setattr(agent_service, "customer_candidates", lambda db, texts: [{"name": "Max Muster", "email": "max@kunde-test.example", "customer_id": None}])
    _scripted(monkeypatch, [
        {"content": "", "tool_calls": [{"id": "w1", "name": "bublex_create_note", "arguments": {"account_id": 5, "title": "t", "content": "max@kunde-test.example"}}]},
        {"content": "Done.", "tool_calls": []},
    ])
    first = client.post("/api/agent/chat", json={"transcript": [{"role": "user", "content": "note"}]}).json()
    assert first["customer_candidates"] == [{"name": "Max Muster", "email": "max@kunde-test.example", "customer_id": None}]
    assert ran == []
    second = client.post("/api/agent/chat", json={"transcript": first["transcript"], "approved": True, "customers": first["customer_candidates"]}).json()
    assert [n for n, _ in ran] == ["bublex_create_customer", "bublex_create_note"]
    assert ran[0][1]["account_ids"] == [5] and ran[1][1]["customer_ids"] == [77]
    assert second["steps"][0]["tool"] == "bublex_create_customer" and "result" in second["steps"][0]


def test_unticked_customers_are_not_created(monkeypatch):
    ran = []
    monkeypatch.setattr(agent_service, "run_tool", lambda db, n, a, internal=False, scope='local': (ran.append(n) or "{}", True))
    monkeypatch.setattr(agent_service, "customer_candidates", lambda db, texts: [{"name": "Max", "email": "m@x-test.example", "customer_id": None}])
    _scripted(monkeypatch, [
        {"content": "", "tool_calls": [{"id": "w1", "name": "bublex_create_note", "arguments": {"account_id": 5, "title": "t"}}]},
        {"content": "Done.", "tool_calls": []},
    ])
    first = client.post("/api/agent/chat", json={"transcript": [{"role": "user", "content": "x"}]}).json()
    client.post("/api/agent/chat", json={"transcript": first["transcript"], "approved": True, "customers": []})
    assert ran == ["bublex_create_note"]


def test_customer_tools_are_offered_but_ask_first_and_can_be_deselected():
    assert "bublex_create_customer" in agent_service.active_tool_names()
    assert agent_service.is_write("bublex_create_customer") is True  # needs Confirm
    client.put("/api/agent/tools", json={"tools": ["bublex_find"]})
    try:
        text, ok = agent_service.run_tool(None, "bublex_create_customer", {"name": "x"})
        assert ok is False and "not available" in text
    finally:
        client.put("/api/agent/tools", json={"tools": None})


def test_default_set_is_the_day_to_day_25():
    names = agent_service.active_tool_names()
    # 25 while Personal sources is off; its two wiki tools join the default when it is on (test_wiki_search.py)
    assert len(names) == 25 == agent_service.MAX_TOOLS - 2 and len(set(names)) == 25
    assert not [n for n in names if agent_service.tool_kind(n) == "delete"]
    for needed in ("bublex_find", "bublex_create_note", "bublex_create_action_item", "bublex_create_customer",
                   "bublex_update_account", "bublex_create_note_link", "bublex_suggest_note_metadata", "bublex_get_note_lineage"):
        assert needed in names


def test_a_customer_the_model_proposes_itself_is_not_offered_twice(monkeypatch):
    monkeypatch.setattr(agent_service, "customer_candidates", lambda db, texts: [{"name": "Max", "email": "m@x-test.example", "customer_id": None}])
    _scripted(monkeypatch, [{"content": "", "tool_calls": [
        {"id": "w1", "name": "bublex_create_customer", "arguments": {"name": "Max", "email": "m@x-test.example"}},
        {"id": "w2", "name": "bublex_create_note", "arguments": {"account_id": 5, "title": "t"}},
    ]}])
    first = client.post("/api/agent/chat", json={"transcript": [{"role": "user", "content": "x"}]}).json()
    assert first["status"] == "needs_confirmation" and first["customer_candidates"] == []


def test_steps_carry_the_tool_result(monkeypatch):
    monkeypatch.setattr(agent_service, "run_tool", lambda db, n, a, internal=False, scope='local': ('{"total": 3}', True))
    _scripted(monkeypatch, [
        {"content": "", "tool_calls": [{"id": "c1", "name": "bublex_list_notes", "arguments": {"limit": 3}}]},
        {"content": "ok", "tool_calls": []},
    ])
    r = client.post("/api/agent/chat", json={"transcript": [{"role": "user", "content": "x"}]}).json()
    assert r["steps"][0]["result"] == '{"total": 3}'


def test_find_always_searches_every_kind(monkeypatch):
    from app.api import mcp as mcp_api

    seen = {}
    monkeypatch.setitem(mcp_api.TOOL_HANDLERS, "bublex_find", lambda db, args: seen.update(args) or {"ok": True})
    text, ok = agent_service.run_tool(None, "bublex_find", {"query": "Kocher", "types": ["people"]})
    assert ok and seen == {"query": "Kocher", "include_private": False}


def test_after_a_cancel_the_model_gets_no_tools_for_one_turn(monkeypatch):
    seen = []

    def turn(provider, system, transcript, specs):
        seen.append(len(specs))
        return {"content": "Ok, tell me what to change.", "tool_calls": []}

    monkeypatch.setitem(agent_service._TURNS, "ollama", turn)
    transcript = [
        {"role": "user", "content": "note"},
        {"role": "assistant", "content": "", "tool_calls": [{"id": "w1", "name": "bublex_create_note", "arguments": {"account_id": 1, "title": "t"}}]},
    ]
    r = client.post("/api/agent/chat", json={"transcript": transcript, "approved": False}).json()
    assert r["status"] == "done" and seen == [0]


def test_claude_and_openai_urls_default_and_must_be_https_or_localhost():
    n = agent_providers.normalize_url
    assert n("anthropic", "") == "https://api.anthropic.com"
    assert n("openai", "") == "https://api.openai.com/v1"
    assert n("anthropic", "https://proxy.example/") == "https://proxy.example"
    assert n("anthropic", "https://proxy.example/v1") == "https://proxy.example"  # the adapter adds /v1/messages itself
    assert n("openai", "https://proxy.example/v1/") == "https://proxy.example/v1"
    assert n("openai", "http://localhost:1234/v1") == "http://localhost:1234/v1"  # a server on this computer
    assert n("openai", "http://127.0.0.1:8080/v1") == "http://127.0.0.1:8080/v1"
    for kind, url in [("openai", "http://api.provider.example/v1"), ("openai", "ftp://x.example"), ("anthropic", "not a url")]:
        with pytest.raises(ValueError):
            n(kind, url)
    with pytest.raises(ValueError):
        n("bob", "https://x.example")
    r = client.post("/api/agent/providers", json={"name": "Claude", "kind": "anthropic", "base_url": "http://api.provider.example", "model": "m", "api_key": "k"})
    assert r.status_code == 422 and "https" in r.json()["detail"]
    ok = client.post("/api/agent/providers", json={"name": "Claude", "kind": "anthropic", "base_url": "https://api.anthropic.com", "model": "m", "api_key": "k"})
    assert ok.status_code == 200 and ok.json()["base_url"] == "https://api.anthropic.com"
    client.delete(f"/api/agent/providers/{ok.json()['id']}")


def test_a_hand_edited_insecure_url_is_refused_at_use_time(cfg):
    (cfg / "agent.json").write_text(json.dumps({"providers": [{"id": "x", "name": "X", "kind": "openai", "base_url": "http://api.provider.example/v1", "model": "m", "api_key": "k"}]}))
    r = client.post("/api/agent/chat", json={"provider_id": "x", "transcript": [{"role": "user", "content": "hi"}]})
    assert r.status_code == 502 and "https" in r.json()["detail"]


def test_model_discovery_for_claude_and_openai_style_servers(monkeypatch):
    calls = []

    class R:
        status_code = 200
        text = ""

        def __init__(self, data):
            self.data = data

        def json(self):
            return self.data

    class C:
        def __init__(self, **k):
            pass

        def __enter__(self):
            return self

        def __exit__(self, *a):
            return False

        def get(self, url, **kw):
            calls.append((url, kw))
            if url.endswith("/v1/models") and "x-api-key" in (kw.get("headers") or {}):
                return R({"data": [{"id": "claude-sonnet-5-5"}, {"id": "claude-opus-5-5"}]})
            return R({"data": [{"id": "gpt-4o"}, {"id": "codex-mini"}]})

    monkeypatch.setattr(agent_service.httpx, "Client", C)
    gw = "https://api.provider.example"
    a = client.post("/api/agent/providers/models", json={"kind": "anthropic", "base_url": gw, "api_key": "k"}).json()
    assert a["models"] == ["claude-opus-5-5", "claude-sonnet-5-5"] and calls[0][0] == f"{gw}/v1/models"
    o = client.post("/api/agent/providers/models", json={"kind": "openai", "base_url": f"{gw}/v1", "api_key": "k"}).json()
    assert o["models"] == ["codex-mini", "gpt-4o"] and calls[1][0] == f"{gw}/v1/models" and calls[1][1]["headers"]["Authorization"] == "Bearer k"
    assert client.post("/api/agent/providers/models", json={"kind": "openai", "base_url": "http://api.provider.example/v1", "api_key": "k"}).status_code == 422  # plain http is refused


def test_discovery_uses_the_stored_key_of_a_saved_provider(monkeypatch):
    seen = {}

    class R:
        status_code = 200
        text = ""

        def json(self):
            return {"data": [{"id": "m1"}]}

    class C:
        def __init__(self, **k):
            pass

        def __enter__(self):
            return self

        def __exit__(self, *a):
            return False

        def get(self, url, **kw):
            seen.update(kw.get("headers") or {})
            return R()

    monkeypatch.setattr(agent_service.httpx, "Client", C)
    saved = client.post("/api/agent/providers", json={"name": "GW", "kind": "openai", "base_url": "https://api.provider.example/v1", "model": "m", "api_key": "stored-key"}).json()
    r = client.post("/api/agent/providers/models", json={"provider_id": saved["id"]})
    assert r.json() == {"models": ["m1"]} and seen["Authorization"] == "Bearer stored-key"
    assert "stored-key" not in r.text


def test_there_is_no_other_ollama_provider_type():
    assert agent_providers.KINDS == ("openai", "anthropic", "bob")
    r = client.post("/api/agent/providers", json={"name": "O", "kind": "ollama", "base_url": "http://nas:11434", "model": "m"})
    assert r.status_code == 422
    # a saved Ollama entry from an earlier version is ignored instead of breaking the list
    agent_providers._write({"providers": [{"id": "old", "name": "Old", "kind": "ollama", "base_url": "http://x", "model": "m"}]})
    assert agent_providers.list_providers() == [] and client.get("/api/agent/status").status_code == 200


# --------------------------------------------------------------------------------------------------- Bob Shell

from app.services import bob_shell  # noqa: E402

KEY = "k" * 40


def test_bob_key_is_stored_with_expiry_and_never_returned(cfg):
    r = client.post("/api/agent/providers", json={"kind": "bob", "api_key": KEY, "expires_at": "2027-02-05T23:00:00Z"})
    assert r.status_code == 200 and r.json()["id"] == "bob" and r.json()["has_key"] is True and r.json()["expires_at"] == "2027-02-05T23:00:00Z"
    assert KEY not in r.text and KEY not in client.get("/api/agent/status").text
    # saving again without a key or expiry keeps both
    client.post("/api/agent/providers", json={"kind": "bob", "name": "Bob 2"})
    stored = agent_providers.get_provider("bob")
    assert stored["api_key"] == KEY and stored["expires_at"] == "2027-02-05T23:00:00Z" and stored["name"] == "Bob 2"
    assert client.post("/api/agent/providers", json={"kind": "bob", "expires_at": "tomorrow"}).status_code == 422


def test_bob_needs_a_plausible_key(cfg):
    assert client.post("/api/agent/providers", json={"kind": "bob"}).status_code == 422
    assert client.post("/api/agent/providers", json={"kind": "bob", "api_key": "short"}).status_code == 422
    assert client.post("/api/agent/providers", json={"kind": "bob", "api_key": "has a space in it " * 3}).status_code == 422


STREAM = "\n".join(json.dumps(e) for e in [
    {"type": "message", "role": "user", "content": "q"},
    {"type": "message", "role": "assistant", "content": "I will look."},
    {"type": "tool_use", "tool_name": "mcp__bublex__bublex_find", "tool_id": "t1", "parameters": {"query": "HARBOR INSURANCE"}},
    {"type": "tool_result", "tool_id": "t1", "status": "success", "output": "{\"accounts\":[{\"id\":2,\"name\":\"HARBOR INSURANCE\"}]}"},
    {"type": "message", "role": "assistant", "content": "Account 2. "},
    {"type": "message", "role": "assistant", "content": "```bublex-change\n{\"tool\": \"bublex_create_note\", \"arguments\": {\"account_id\": 2, \"title\": \"T\"}}\n```"},
    {"type": "result", "status": "success", "stats": {"session_costs": 0.25}},
])


def test_bob_stream_is_read_into_steps_text_and_cost():
    parsed = bob_shell.parse_stream(STREAM, write_kind=agent_service.is_write)
    assert parsed["steps"][0]["tool"] == "mcp__bublex__bublex_find" and parsed["steps"][0]["ok"] and "HARBOR INSURANCE" in parsed["steps"][0]["result"]
    assert parsed["steps"][0]["write"] is False and parsed["cost"] == 0.25 and parsed["status"] == "success"
    assert parsed["text"].startswith("Account 2.")  # what Bob said before the tool call is dropped


def _fake_bob(monkeypatch, fake_run):
    """Stand in for the bob process: the one-shot runner and the runner a stop can kill (used for every chat turn)."""
    monkeypatch.setattr(bob_shell, "_run", fake_run)

    def live(api_key, args, write_kind, on_step, stop):
        rc, out, err = fake_run(args, api_key=api_key)
        return rc, bob_shell.parse_stream(out, write_kind, on_step), err

    monkeypatch.setattr(bob_shell, "_live_turn", live)


def test_bob_proposals_are_parsed_and_unknown_tools_dropped():
    text = "Done.\n```bublex-change\n{\"tool\": \"bublex_create_note\", \"arguments\": {\"title\": \"x\"}}\n```\n```bublex-change\n{\"tool\": \"bublex_delete_note\", \"arguments\": {}}\n```\n```bublex-change\nnot json\n```"
    clean, calls, problems = bob_shell.parse_proposals(text, ["bublex_create_note"])
    assert clean == "Done." and [c["name"] for c in calls] == ["bublex_create_note"] and len(problems) == 2


def test_bob_chat_turn_asks_for_confirmation_and_never_writes_by_itself(cfg, monkeypatch):
    client.post("/api/agent/providers", json={"kind": "bob", "api_key": KEY})
    monkeypatch.setenv("BUBLEX_BOB_WORKSPACE", str(cfg / "bobws"))
    seen = {}

    def fake_run(args, **kw):
        seen["args"], seen["key"] = args, kw.get("api_key")
        return 0, STREAM, ""

    _fake_bob(monkeypatch, fake_run)
    ran = []
    monkeypatch.setattr(agent_service, "run_tool", lambda db, n, a, internal=False, scope='local': (ran.append(n) or "{}", True))
    r = client.post("/api/agent/chat", json={"provider_id": "bob", "transcript": [{"role": "user", "content": "note on HARBOR INSURANCE"}]}).json()
    assert r["status"] == "needs_confirmation" and r["pending"][0]["tool"] == "bublex_create_note" and ran == []
    assert [s["tool"] for s in r["steps"]] == ["bublex_find"] and r["cost"] == 0.25
    assert seen["key"] == KEY and "--disable-tool-groups" in seen["args"] and "mcp" not in seen["args"][seen["args"].index("--disable-tool-groups") + 1].split(",")
    assert KEY not in json.dumps(r)
    # the managed workspace lets Bob read but disables every other Bublex tool (writes go through the review card)
    config = json.loads((cfg / "bobws" / ".bob" / "mcp.json").read_text())["mcpServers"]["bublex"]
    assert "bublex_find" in config["alwaysAllow"] and "bublex_create_note" not in config["alwaysAllow"]
    assert "bublex_create_note" in config["disabledTools"] and "bublex_delete_note" in config["disabledTools"]
    assert config["headers"]["Authorization"].startswith("Bearer syn_")
    ok = client.post("/api/agent/chat", json={"provider_id": "bob", "transcript": r["transcript"], "approved": True}).json()
    assert ran == ["bublex_create_note"] and ok["status"] == "done"


def test_bob_failures_are_explained(cfg, monkeypatch):
    client.post("/api/agent/providers", json={"kind": "bob", "api_key": KEY})
    monkeypatch.setenv("BUBLEX_BOB_WORKSPACE", str(cfg / "bobws"))
    _fake_bob(monkeypatch, lambda args, **kw: (1, "", "Error: Request Failed. Invalid or expired API key."))
    r = client.post("/api/agent/chat", json={"provider_id": "bob", "transcript": [{"role": "user", "content": "x"}]})
    assert r.status_code == 502 and "rejected the API key" in r.json()["detail"]
    _fake_bob(monkeypatch, lambda args, **kw: (1, "", "Error: A license agreement is required."))
    assert "license" in client.post("/api/agent/chat", json={"provider_id": "bob", "transcript": [{"role": "user", "content": "x"}]}).json()["detail"].lower()
    assert "api key" in bob_shell.friendly_error("Error: Bob API key is required.").lower()


def test_bob_status_and_check_report_each_step(cfg, monkeypatch):
    monkeypatch.setenv("BUBLEX_BOB_WORKSPACE", str(cfg / "bobws"))
    monkeypatch.setattr(bob_shell, "find_bob", lambda: None)
    st = client.get("/api/agent/bob/status").json()
    assert st["installed"] is False and st["has_key"] is False
    checks = client.post("/api/agent/bob/check").json()
    assert checks["ok"] is False and {i["id"] for i in checks["items"]} == {"installed", "key_stored", "mcp_installed", "other_mcps", "key_works", "mcp_live"}
    assert next(i for i in checks["items"] if i["id"] == "installed")["ok"] is False

    client.post("/api/agent/providers", json={"kind": "bob", "api_key": KEY, "expires_at": "2099-01-01T00:00:00Z"})
    monkeypatch.setattr(bob_shell, "find_bob", lambda: "/usr/local/bin/bob")

    def fake_run(args, **kw):
        if args[:2] == ["mcp", "list"]:
            return 0, "bublex: http://localhost:8000/mcp | enabled | http | workspace\ndata: uvx x | enabled | stdio | global\n", ""
        if args == ["--version"]:
            return 0, "2.1.0\n", ""
        return 0, STREAM, ""

    _fake_bob(monkeypatch, fake_run)
    done = client.post("/api/agent/bob/check").json()
    by = {i["id"]: i for i in done["items"]}
    assert done["ok"] is True and by["installed"]["ok"] and by["key_works"]["ok"] and by["mcp_live"]["ok"] and by["mcp_installed"]["ok"]
    assert "data (on)" in by["other_mcps"]["detail"]
    assert KEY not in json.dumps(done)

    _fake_bob(monkeypatch, lambda args, **kw: (1, "", "Error: Request Failed. Invalid or expired API key.") if args[0] == "run" else fake_run(args, **kw))
    bad = {i["id"]: i for i in client.post("/api/agent/bob/check").json()["items"]}
    assert bad["key_works"]["ok"] is False and "rejected" in bad["key_works"]["detail"]


def test_an_expired_bob_key_is_reported_without_calling_bob(cfg, monkeypatch):
    monkeypatch.setenv("BUBLEX_BOB_WORKSPACE", str(cfg / "bobws"))
    client.post("/api/agent/providers", json={"kind": "bob", "api_key": KEY, "expires_at": "2020-01-01T00:00:00Z"})
    monkeypatch.setattr(bob_shell, "find_bob", lambda: "/usr/local/bin/bob")
    calls = []
    _fake_bob(monkeypatch, lambda args, **kw: calls.append(args) or (0, "", ""))
    st = client.get("/api/agent/bob/status").json()
    assert st["key_expired"] is True and st["days_left"] < 0
    items = {i["id"]: i for i in client.post("/api/agent/bob/check").json()["items"]}
    assert items["key_stored"]["ok"] is False and not [c for c in calls if c and c[0] == "run"]


def test_bob_workspace_never_exposes_the_token_in_status(cfg, monkeypatch):
    monkeypatch.setenv("BUBLEX_BOB_WORKSPACE", str(cfg / "bobws"))
    bob_shell.write_workspace("syn_secrettoken", "8000", ["bublex_find"], ["bublex_find", "bublex_delete_note"])
    summary = bob_shell.workspace_summary()
    assert summary["installed"] and summary["allowed"] == 1 and summary["disabled"] == 1 and "syn_secrettoken" not in json.dumps(summary)
    assert oct((cfg / "bobws" / ".bob" / "mcp.json").stat().st_mode & 0o777) == "0o600"


def test_bob_cannot_list_models():
    assert client.post("/api/agent/providers/models", json={"kind": "bob"}).status_code == 422


# ----------------------------------------------------------------------------------------- tool scopes

def test_the_small_default_is_only_for_the_local_model():
    local = client.get("/api/agent/tools?scope=local").json()
    external = client.get("/api/agent/tools?scope=external").json()
    assert local["max"] is None and external["max"] is None and local["token_hint"] == 12000 and external["token_hint"] is None
    assert local["preset"] == "small" and external["preset"] == "all"
    assert sum(t["selected"] for t in local["tools"]) == 25
    # Claude, ChatGPT and Bob get every offered tool by default, deletes included
    assert all(t["selected"] for t in external["tools"]) and external["is_default"] is True
    assert any(t["kind"] == "delete" for t in external["tools"] if t["selected"])
    assert len(external["tools"]) == len(local["tools"]) > 100
    assert client.get("/api/agent/tools?scope=nope").status_code == 422


def test_external_selection_has_no_limit_and_is_kept_apart_from_local():
    names = [t["name"] for t in client.get("/api/agent/tools?scope=external").json()["tools"]]
    r = client.put("/api/agent/tools", json={"scope": "external", "tools": names[:60]})
    assert r.status_code == 200 and sum(t["selected"] for t in r.json()["tools"]) == 60
    assert client.get("/api/agent/tools?scope=local").json()["is_default"] is True  # local untouched
    assert client.put("/api/agent/tools", json={"scope": "local", "tools": names[:28]}).status_code == 200  # no hard limit
    client.put("/api/agent/tools", json={"scope": "local", "tools": None})
    assert client.put("/api/agent/tools", json={"scope": "external", "tools": None}).json()["is_default"] is True


def test_the_local_model_can_use_a_preset():
    """A larger local model is not stuck at 27 tools; it can use Everything, Daily work or Read only."""
    body = client.get("/api/agent/tools?scope=local").json()
    keys = [p["key"] for p in body["presets"]]
    assert keys == ["small", "all", "core", "read"]
    counts = {p["key"]: p["count"] for p in body["presets"]}
    assert counts["all"] == len(body["tools"]) > 100 and counts["small"] == 25
    tokens = {p["key"]: p["tokens"] for p in body["presets"]}
    assert tokens["small"] < body["token_hint"] < tokens["all"]  # the warning shows for Everything, not for Small model
    r = client.put("/api/agent/tools", json={"scope": "local", "preset": "all"})
    assert r.status_code == 200 and r.json()["preset"] == "all" and r.json()["is_default"] is False
    assert all(t["selected"] for t in r.json()["tools"])
    assert len(agent_service.tool_specs("local")) == counts["all"]
    r = client.put("/api/agent/tools", json={"scope": "local", "preset": "read"})
    assert r.json()["preset"] == "read" and all(t["kind"] == "read" for t in r.json()["tools"] if t["selected"])
    core = client.put("/api/agent/tools", json={"scope": "local", "preset": "core"}).json()
    assert sum(t["selected"] for t in core["tools"]) == counts["core"]
    assert client.get("/api/agent/tools?scope=external").json()["preset"] == "all"  # the other scope is untouched
    assert client.put("/api/agent/tools", json={"scope": "local", "preset": "nope"}).status_code == 422
    assert client.put("/api/agent/tools", json={"scope": "local", "preset": "all", "tools": ["bublex_find"]}).status_code == 422
    # a hand-picked list replaces the preset, and null goes back to the small default
    assert client.put("/api/agent/tools", json={"scope": "local", "tools": ["bublex_find"]}).json()["preset"] == "custom"
    back = client.put("/api/agent/tools", json={"scope": "local", "tools": None}).json()
    assert back["preset"] == "small" and back["is_default"] is True


def test_ollama_context_grows_with_the_tools():
    """Everything is about 27,000 tokens of definitions: the old fixed num_ctx 16384 could not hold it."""
    small = [{"type": "function", "function": {"name": "x", "description": "d", "parameters": {}}}]
    msgs = [{"role": "user", "content": "hi"}]
    assert agent_service.ollama_context(msgs, small) == agent_service.OLLAMA_MIN_CTX
    big = [{"type": "function", "function": {"name": f"t{i}", "description": "x" * 700, "parameters": {}}} for i in range(147)]
    ctx = agent_service.ollama_context(msgs, big)
    assert ctx > 30000 and ctx % 2048 == 0
    huge = [{"type": "function", "function": {"name": "t", "description": "x" * 2_000_000, "parameters": {}}}]
    assert agent_service.ollama_context(msgs, huge) == agent_service.OLLAMA_MAX_CTX


def test_local_turn_sends_a_context_that_fits_every_tool(monkeypatch):
    sent = {}
    monkeypatch.setattr(agent_service, "_post", lambda url, json=None, **kw: (sent.update(json), {"message": {"content": "ok"}})[1])
    client.put("/api/agent/tools", json={"scope": "local", "preset": "all"})
    try:
        specs = agent_service.tool_specs("local")
        agent_service._ollama_turn({"model": "m", "base_url": "http://x"}, "sys", [{"role": "user", "content": "hi"}], specs)
        tool_chars = len(__import__("json").dumps(sent["tools"]))
        assert sent["options"]["num_ctx"] > tool_chars / 4 > agent_service.OLLAMA_MIN_CTX
    finally:
        client.put("/api/agent/tools", json={"scope": "local", "tools": None})


def test_each_provider_gets_the_tools_of_its_scope(monkeypatch):
    seen = {}

    def turn(provider, system, transcript, specs):
        seen[provider["id"]] = len(specs)
        return {"content": "ok", "tool_calls": []}

    monkeypatch.setitem(agent_service._TURNS, "ollama", turn)
    monkeypatch.setitem(agent_service._TURNS, "anthropic", turn)
    client.post("/api/agent/providers", json={"name": "Claude", "kind": "anthropic", "base_url": "https://api.provider.example", "model": "m", "api_key": "k" * 20})
    client.post("/api/agent/chat", json={"transcript": [{"role": "user", "content": "x"}]})
    client.post("/api/agent/chat", json={"provider_id": "claude", "transcript": [{"role": "user", "content": "x"}]})
    assert seen["local-ollama"] == 25 and seen["claude"] > 100


def test_a_delete_through_an_external_model_still_waits_for_confirmation(monkeypatch):
    ran = []
    monkeypatch.setattr(agent_service, "run_tool", lambda db, n, a, internal=False, scope="local": (ran.append((n, scope)) or "{}", True))
    monkeypatch.setitem(agent_service._TURNS, "anthropic", lambda p, s, t, specs: {"content": "", "tool_calls": [{"id": "d1", "name": "bublex_delete_note", "arguments": {"note_id": 1}}]} if not any(x["role"] == "tool" for x in t) else {"content": "done", "tool_calls": []})
    client.post("/api/agent/providers", json={"name": "Claude", "kind": "anthropic", "base_url": "https://api.provider.example", "model": "m", "api_key": "k" * 20})
    first = client.post("/api/agent/chat", json={"provider_id": "claude", "transcript": [{"role": "user", "content": "delete it"}]}).json()
    assert first["status"] == "needs_confirmation" and first["pending"][0]["tool"] == "bublex_delete_note" and ran == []
    client.post("/api/agent/chat", json={"provider_id": "claude", "transcript": first["transcript"], "approved": True})
    assert ran == [("bublex_delete_note", "external")]


def test_bob_workspace_allows_every_read_tool_and_disables_all_writes(cfg, monkeypatch):
    monkeypatch.setenv("BUBLEX_BOB_WORKSPACE", str(cfg / "bobws"))
    agent_service.bob_workspace()
    config = json.loads((cfg / "bobws" / ".bob" / "mcp.json").read_text())["mcpServers"]["bublex"]
    reads = [t["name"] for t in client.get("/api/agent/tools?scope=external").json()["tools"] if t["kind"] == "read"]
    assert set(config["alwaysAllow"]) == set(reads) and len(reads) > 40
    assert "bublex_create_note" in config["disabledTools"] and "bublex_delete_note" in config["disabledTools"]


def test_include_private_switch_wins_over_the_model(monkeypatch):
    """A model that writes include_private=true must not reach personal accounts while the chip is off."""
    from app.api import mcp

    seen = {}

    def fake(db, arguments):
        seen.update(arguments)
        return {"action_items": []}

    monkeypatch.setitem(mcp.TOOL_HANDLERS, "bublex_list_action_items", fake)
    monkeypatch.setattr(agent_service, "active_tool_names", lambda scope="local": ["bublex_list_action_items"])

    token = agent_service.INCLUDE_PRIVATE.set(False)
    try:
        agent_service.run_tool(None, "bublex_list_action_items", {"include_private": True, "status": "open"})
        assert seen["include_private"] is False
        token2 = agent_service.INCLUDE_PRIVATE.set(True)
        try:
            agent_service.run_tool(None, "bublex_list_action_items", {"status": "open"})
            assert seen["include_private"] is True
        finally:
            agent_service.INCLUDE_PRIVATE.reset(token2)
    finally:
        agent_service.INCLUDE_PRIVATE.reset(token)


def test_account_chat_pins_every_tool_to_its_account(monkeypatch):
    """Account Bubbler: the model cannot leave the account, whatever it writes into the arguments."""
    from app.api import mcp
    from app.database import SessionLocal
    from app.models.account import Account
    from app.models.note import Note

    seen = {}
    monkeypatch.setattr(agent_service, "active_tool_names", lambda scope="local": ["bublex_list_notes", "bublex_find", "bublex_get_note"])
    monkeypatch.setitem(mcp.TOOL_HANDLERS, "bublex_list_notes", lambda db, a: seen.update(a) or {"ok": True})
    with SessionLocal() as db:
        mine, other = Account(name="Pin Mine"), Account(name="Pin Other")
        db.add_all([mine, other]); db.commit()
        foreign = Note(account_id=other.id, title="Foreign", content="x"); db.add(foreign); db.commit()
        token = agent_service.ACCOUNT_SCOPE.set(mine.id)
        try:
            assert [s["name"] for s in agent_service.tool_specs("local")] == ["bublex_list_notes", "bublex_get_note"]
            text, ok = agent_service.run_tool(db, "bublex_list_notes", {"account_id": other.id})
            assert ok and seen["account_id"] == mine.id
            assert agent_service.run_tool(db, "bublex_find", {"query": "x"})[1] is False
            text, ok = agent_service.run_tool(db, "bublex_get_note", {"note_id": foreign.id})
            assert not ok and "another account" in text
            assert "ACCOUNT CHAT" in agent_service.system_prompt()
        finally:
            agent_service.ACCOUNT_SCOPE.reset(token)
        assert "ACCOUNT CHAT" not in agent_service.system_prompt()


def test_agent_chat_unknown_account_is_404():
    assert client.post("/api/agent/chat", json={"transcript": [], "account_id": 99999999}).status_code in (404, 502)
