"""Outgoing webhooks: flag, safety, signature, retry, events, secrets never exposed."""
import hashlib
import hmac
import os
import sys
import tempfile

os.environ["DATABASE_URL"] = f"sqlite:///{os.path.join(tempfile.gettempdir(), 'bublex_webhooks_test.db')}"
os.environ["BUBLEX_SECRET_STORE"] = "file"
sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..")))

import pytest  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

from app.database import init_db  # noqa: E402
from app.features import FEATURES  # noqa: E402
from app.main import app  # noqa: E402
from app.services import webhooks as svc  # noqa: E402

init_db()
client = TestClient(app)


@pytest.fixture(autouse=True)
def isolated(tmp_path, monkeypatch):
    monkeypatch.setenv("BUBLEX_WEBHOOKS_CONFIG", str(tmp_path / "webhooks.json"))
    monkeypatch.setattr(svc, "_submit", lambda fn, *a: fn(*a))  # run deliveries inline
    monkeypatch.setattr(svc.time, "sleep", lambda s: None)
    monkeypatch.setattr(svc, "_addresses", lambda host, port: ["127.0.0.1"])
    client.put("/api/admin/features/webhooks", json={"enabled": True})
    yield
    client.put("/api/admin/features/webhooks", json={"enabled": False})


def test_flag_default_off_and_403_when_off():
    assert next(f for f in FEATURES if f.key == "webhooks").default is False
    client.put("/api/admin/features/webhooks", json={"enabled": False})
    assert client.post("/api/webhooks", json={"name": "a", "url": "http://127.0.0.1:9/x"}).status_code == 403
    assert client.get("/api/webhooks").json()["enabled"] is False


def test_url_rules():
    ok = lambda ips: (lambda h: ips)  # noqa: E731
    assert svc.classify_url("http://127.0.0.1:9/x", ok(["127.0.0.1"]))[1] is False
    assert svc.classify_url("https://hooks.example.com/x", ok(["93.184.216.34"]))[1] is True
    for bad in ("ftp://a.b/x", "http://169.254.169.254/latest", "http://u:p@127.0.0.1/x", "nope"):
        with pytest.raises(ValueError):
            svc.classify_url(bad, ok(["169.254.169.254"]))


def test_create_shows_secret_once_and_never_in_file_or_list(tmp_path):
    r = client.post("/api/webhooks", json={"name": "Local", "url": "http://127.0.0.1:9/x", "events": ["note.created"]})
    assert r.status_code == 201
    secret = r.json()["secret"]
    assert secret.startswith("whsec_") and r.json()["webhook"]["secret_set"] is True
    listed = client.get("/api/webhooks").json()["webhooks"]
    assert len(listed) == 1 and secret not in str(listed)
    assert secret not in (tmp_path / "webhooks.json").read_text()
    assert client.post("/api/webhooks", json={"name": "x", "url": "http://127.0.0.1:9/x", "events": ["bogus"]}).status_code == 422


def test_external_is_flagged(monkeypatch):
    monkeypatch.setattr(svc, "_addresses", lambda host, port: ["93.184.216.34"])
    r = client.post("/api/webhooks", json={"name": "Ext", "url": "https://hooks.example.com/x"})
    assert r.json()["webhook"]["external"] is True and r.json()["webhook"]["warning"]


def test_signature_and_retry(monkeypatch):
    created = client.post("/api/webhooks", json={"name": "L", "url": "http://127.0.0.1:9/x"}).json()
    secret, hook_id = created["secret"], created["webhook"]["id"]
    calls = []

    def fake_post(url, body, headers, timeout):
        calls.append((body, headers))
        return 500 if len(calls) < 3 else 200

    monkeypatch.setattr(svc, "_post", fake_post)
    res = client.post(f"/api/webhooks/{hook_id}/test").json()
    assert res["attempts"] == 1 and res["ok"] is False  # test-fire is one attempt
    calls.clear()
    out = svc.deliver(svc.load()[0], "note.created", {"id": 1})
    assert out["ok"] and out["attempts"] == 3
    body, headers = calls[-1]
    expected = "sha256=" + hmac.new(secret.encode(), headers["X-Bublex-Timestamp"].encode() + b"." + body, hashlib.sha256).hexdigest()
    assert headers["X-Bublex-Signature"] == expected and headers["X-Bublex-Event"] == "note.created"


def test_network_error_keeps_only_type(monkeypatch):
    created = client.post("/api/webhooks", json={"name": "L", "url": "http://127.0.0.1:9/x"}).json()

    def boom(*a):
        raise ConnectionError("secret-host.internal refused")

    monkeypatch.setattr(svc, "_post", boom)
    res = svc.deliver(svc.load()[0], "note.created", {}, attempts=2)
    assert res["error"] == "ConnectionError" and "internal" not in str(res)


def test_events_fire_from_rest(monkeypatch):
    client.post("/api/webhooks", json={"name": "L", "url": "http://127.0.0.1:9/x"})
    sent = []
    monkeypatch.setattr(svc, "_post", lambda url, body, headers, timeout: sent.append((headers["X-Bublex-Event"], body)) or 200)
    acc = client.post("/api/accounts", json={"name": "Webhook Test Account"}).json()
    note = client.post(f"/api/accounts/{acc['id']}/notes", json={"title": "Hello", "content": "secret text", "is_sensitive": True}).json()
    item = client.post("/api/action-items", json={"account_id": acc["id"], "title": "Do it"}).json()
    client.put(f"/api/action-items/{item['id']}", json={"status": "completed"})
    client.put(f"/api/action-items/{item['id']}", json={"title": "Do it again"})  # not a new completion
    opp = client.post("/api/opportunities", json={"account_id": acc["id"], "title": "Deal", "link": "https://example.com/d", "stage": "engage"}).json()
    client.put(f"/api/opportunities/{opp['id']}", json={"stage": "qualify"})
    events = [e for e, _ in sent]
    assert events == ["note.created", "activity.completed", "opportunity.stage_changed"]
    assert all(b"secret text" not in b and b"Hello" not in b for _, b in sent)  # no note text, sensitive title left out


def test_no_events_while_off(monkeypatch):
    client.post("/api/webhooks", json={"name": "L", "url": "http://127.0.0.1:9/x"})
    client.put("/api/admin/features/webhooks", json={"enabled": False})
    monkeypatch.setattr(svc, "_post", lambda *a: pytest.fail("sent while off"))
    acc = client.post("/api/accounts", json={"name": "Webhook Off Account"}).json()
    client.post(f"/api/accounts/{acc['id']}/notes", json={"title": "x"})


def test_openapi_is_documented():
    spec = client.get("/openapi.json").json()
    assert {t["name"] for t in spec["tags"]} >= {"accounts", "notes", "webhooks"}
    assert spec["paths"]["/api/webhooks"]["get"]["summary"].startswith("The webhooks")
    assert "/docs" in spec["info"]["description"]


def test_mcp_tools():
    def call(name, arguments=None):
        r = client.post("/mcp", json={"jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": {"name": name, "arguments": arguments or {}}})
        return r.json()

    made = call("bublex_create_webhook", {"name": "M", "url": "http://127.0.0.1:9/x"})["result"]["structuredContent"]
    assert "secret" not in made and made["webhook"]["secret_set"] is True
    hook_id = made["webhook"]["id"]
    assert call("bublex_list_webhooks")["result"]["structuredContent"]["webhooks"][0]["id"] == hook_id
    assert call("bublex_delete_webhook", {"webhook_id": hook_id})["result"]["structuredContent"]["deleted"] is True
