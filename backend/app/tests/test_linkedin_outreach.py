"""LinkedIn outreach: feature flag and the "Add info" TL;DR.

Off: every /linkedin endpoint answers 403 (saved data is kept). Info: the pasted text is summarized by the local
model into a TL;DR that goes into the outreach prompt; nothing is saved if the model fails. The model is mocked.
"""
import os
import sys
import tempfile

_DB_PATH = os.path.join(tempfile.gettempdir(), "bublex_linkedin_outreach.db")
if os.path.exists(_DB_PATH):
    os.remove(_DB_PATH)
os.environ["DATABASE_URL"] = f"sqlite:///{_DB_PATH}"

sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..")))

from fastapi.testclient import TestClient  # noqa: E402

from app.api import linkedin as api  # noqa: E402
from app.database import init_db  # noqa: E402
from app.features import FEATURES  # noqa: E402
from app.main import app  # noqa: E402

init_db()
client = TestClient(app)
FLAG = "linkedin_outreach"


def _contact():
    account = client.post("/api/accounts", json={"name": "LinkedCo"}).json()
    return client.post("/api/linkedin/contacts", json={"account_id": account["id"], "name": "Erika Muster", "title": "CIO"}).json()


class _FakeOllama:
    reply = "- CIO at LinkedCo since 2022\n- Posts about data platforms"
    prompts = []

    def chat(self, prompt, context=None):
        _FakeOllama.prompts.append(prompt)
        if _FakeOllama.reply is None:
            raise RuntimeError("ollama down")
        return _FakeOllama.reply


def test_flag_is_declared_on_by_default():
    flag = next(f for f in FEATURES if f.key == FLAG)
    assert flag.default is True and flag.requires_db


def test_endpoints_follow_the_flag():
    contact = _contact()
    assert client.get("/api/linkedin/contacts").status_code == 200

    assert client.put(f"/api/admin/features/{FLAG}", json={"enabled": False}).status_code == 200
    assert client.get("/api/linkedin/contacts").status_code == 403
    assert client.put(f"/api/linkedin/contacts/{contact['id']}/info", json={"info": "x"}).status_code == 403

    assert client.put(f"/api/admin/features/{FLAG}", json={"enabled": True}).status_code == 200
    listed = client.get("/api/linkedin/contacts").json()
    assert any(c["id"] == contact["id"] for c in listed)  # saved data is kept


def test_info_is_summarized_and_used_in_the_recipient(monkeypatch):
    monkeypatch.setattr(api, "OllamaService", _FakeOllama)
    monkeypatch.setattr("app.services.text_generation.OllamaService", _FakeOllama)
    contact = _contact()

    r = client.put(f"/api/linkedin/contacts/{contact['id']}/info", json={"info": "  CIO at LinkedCo, posts about data  "})
    assert r.status_code == 200
    body = r.json()
    assert body["info"] == "CIO at LinkedCo, posts about data"
    assert body["info_tldr"].startswith("- CIO at LinkedCo")
    assert body["info_updated_at"]
    assert "Erika Muster (CIO), LinkedCo" in _FakeOllama.prompts[-1]

    from app.database import SessionLocal

    with SessionLocal() as db:
        recipient = api._build_recipient(db, api.GenerateRequest(account_id=contact["account_id"], prompt_id="x", contact_id=contact["id"]))
    assert "What we know about them" in recipient and "Posts about data platforms" in recipient

    cleared = client.put(f"/api/linkedin/contacts/{contact['id']}/info", json={"info": "   "}).json()
    assert cleared["info"] is None and cleared["info_tldr"] is None and cleared["info_updated_at"] is None


def test_nothing_is_saved_when_the_model_fails(monkeypatch):
    monkeypatch.setattr(api, "OllamaService", _FakeOllama)
    monkeypatch.setattr("app.services.text_generation.OllamaService", _FakeOllama)
    contact = _contact()
    monkeypatch.setattr(_FakeOllama, "reply", None)
    assert client.put(f"/api/linkedin/contacts/{contact['id']}/info", json={"info": "something"}).status_code == 502
    monkeypatch.setattr(_FakeOllama, "reply", "   ")
    assert client.put(f"/api/linkedin/contacts/{contact['id']}/info", json={"info": "something"}).status_code == 502
    after = [c for c in client.get("/api/linkedin/contacts").json() if c["id"] == contact["id"]][0]
    assert after["info"] is None and after["info_tldr"] is None


def test_unknown_contact_is_404():
    assert client.put("/api/linkedin/contacts/99999/info", json={"info": "x"}).status_code == 404


def _mcp(name, arguments=None):
    r = client.post("/mcp", json={"jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": {"name": name, "arguments": arguments or {}}})
    assert r.status_code == 200, r.text
    return r.json()


def test_mcp_logs_a_manual_outreach_and_manages_contacts():
    account = client.post("/api/accounts", json={"name": "McpLinkedCo"}).json()
    contact = _mcp("bublex_create_linkedin_contact", {"account_id": account["id"], "name": "Max Mustermann"})["result"]["structuredContent"]
    assert contact["name"] == "Max Mustermann"

    # Manual log: only account, contact and message, no AI involved.
    outreach = _mcp(
        "bublex_create_linkedin_outreach",
        {"account_id": account["id"], "contact_id": contact["id"], "message": "Hi Max, wrote this myself"},
    )["result"]["structuredContent"]
    assert outreach["message"] == "Hi Max, wrote this myself" and outreach["prompt_name"] is None

    listed = _mcp("bublex_list_linkedin_contacts", {"account_id": account["id"]})["result"]["structuredContent"]["contacts"]
    assert listed[0]["status"] == "sent"

    upd = _mcp("bublex_update_linkedin_contact", {"contact_id": contact["id"], "status": "accepted"})["result"]["structuredContent"]
    assert upd["status"] == "accepted"
    edited = _mcp("bublex_update_linkedin_outreach", {"outreach_id": outreach["id"], "message": "edited"})["result"]["structuredContent"]
    assert edited["message"] == "edited"
    assert _mcp("bublex_list_linkedin_outreaches", {"account_id": account["id"]})["result"]["structuredContent"]["outreaches"]

    assert _mcp("bublex_delete_linkedin_outreach", {"outreach_id": outreach["id"]})["result"]["structuredContent"]["deleted"] is True
    assert _mcp("bublex_delete_linkedin_contact", {"contact_id": contact["id"]})["result"]["structuredContent"]["deleted"] is True


def test_mcp_options_and_errors_follow_the_flag():
    opts = _mcp("bublex_get_linkedin_options")["result"]["structuredContent"]
    assert set(opts) == {"prompts", "templates", "products", "contact_statuses"}

    assert client.put(f"/api/admin/features/{FLAG}", json={"enabled": False}).status_code == 200
    try:
        res = _mcp("bublex_list_linkedin_contacts")
        assert "error" in res or res["result"].get("isError")
    finally:
        client.put(f"/api/admin/features/{FLAG}", json={"enabled": True})
