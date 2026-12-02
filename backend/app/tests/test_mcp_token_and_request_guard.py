"""BL-001: bearer token for /mcp plus the Host / Origin / Content-Type rules for the whole API."""
import json
import os
import sys
import tempfile

os.environ.setdefault("DATABASE_URL", f"sqlite:///{os.path.join(tempfile.gettempdir(), 'bublex_mcp_token.db')}")
sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..")))

import pytest  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

from app import features  # noqa: E402
from app.api import mcp as mcp_api  # noqa: E402
from app.database import SessionLocal, init_db  # noqa: E402
from app.main import app  # noqa: E402
from app.middleware import request_guard  # noqa: E402
from app.services import mcp_token  # noqa: E402

init_db()

RPC = {"jsonrpc": "2.0", "id": 1, "method": "tools/list", "params": {}}
JSON_HEADERS = {"Content-Type": "application/json"}


def _client() -> TestClient:
    client = TestClient(app)
    client.no_mcp_token = True  # conftest would otherwise add the token for us
    return client


client = _client()


def _token() -> str:
    db = SessionLocal()
    try:
        return mcp_token.get_or_create_token(db)
    finally:
        db.close()


def _auth(token=None):
    return {"Authorization": f"Bearer {token or _token()}", **JSON_HEADERS}


def _rpc(headers, body=None):
    return client.post("/mcp", content=json.dumps(body or RPC), headers=headers)


@pytest.fixture
def flag_off():
    db = SessionLocal()
    try:
        features.set_enabled(db, "mcp_token_required", False)
        yield
    finally:
        features.set_enabled(db, "mcp_token_required", True)
        db.close()


# --- token ---------------------------------------------------------------------------------

def test_token_is_created_once_and_has_enough_entropy():
    token = _token()
    assert token.startswith("syn_")
    assert len(token) >= len("syn_") + 43  # 32 random bytes, urlsafe base64
    assert _token() == token


def test_token_survives_restart_and_a_second_client():
    token = _token()
    init_db()  # what a restart does (create_all + migrations)
    assert _token() == token
    second = TestClient(app)  # a second client sees the same token
    assert second.get("/api/mcp-settings").json()["token"] == token
    assert _token() == token


def test_flag_is_declared_and_on_by_default():
    feature = features.get_feature("mcp_token_required")
    assert feature is not None and feature.default is True and feature.requires_db is True


# --- /mcp authentication ---------------------------------------------------------------------

def test_mcp_without_token_is_401_with_a_helpful_json_rpc_error():
    response = _rpc(JSON_HEADERS)
    assert response.status_code == 401
    assert response.headers["www-authenticate"] == "Bearer"
    body = response.json()
    assert body["jsonrpc"] == "2.0" and body["error"]["code"] == -32001
    assert "Settings" in body["error"]["message"] and "Authorization: Bearer" in body["error"]["message"]
    assert _token() not in response.text


def test_mcp_with_wrong_or_malformed_token_is_401():
    assert _rpc({"Authorization": "Bearer syn_wrong", **JSON_HEADERS}).status_code == 401
    assert _rpc({"Authorization": f"Basic {_token()}", **JSON_HEADERS}).status_code == 401
    assert _rpc({"Authorization": "Bearer", **JSON_HEADERS}).status_code == 401
    assert client.get("/mcp").status_code == 401


def test_mcp_with_token_works():
    response = _rpc(_auth())
    assert response.status_code == 200
    assert len(response.json()["result"]["tools"]) > 10
    assert client.get("/mcp", headers={"Authorization": f"Bearer {_token()}"}).status_code == 200


def test_regenerate_invalidates_the_old_token():
    old = _token()
    response = client.post("/api/mcp-settings/regenerate-token")
    assert response.status_code == 200
    new = response.json()["token"]
    assert new != old and new.startswith("syn_") and response.json()["regenerated_at"]
    assert _rpc(_auth(old)).status_code == 401
    assert _rpc(_auth(new)).status_code == 200
    assert client.get("/api/mcp-settings").json()["token"] == new


def test_flag_off_allows_tokenless_calls_but_keeps_the_other_rules(flag_off):
    assert _rpc(JSON_HEADERS).status_code == 200
    assert client.get("/api/mcp-settings").json()["token_required"] is False
    assert client.post("/mcp", content=json.dumps(RPC), headers={"Content-Type": "text/plain"}).status_code == 415
    assert client.post("/mcp", content=json.dumps(RPC), headers={**JSON_HEADERS, "Origin": "https://evil.example"}).status_code == 403
    assert client.post("/mcp", content=json.dumps(RPC), headers={**JSON_HEADERS, "Host": "evil.example"}).status_code == 403


def test_settings_report_that_the_token_is_required():
    body = client.get("/api/mcp-settings").json()
    assert body["token_required"] is True and body["token"] == _token()


# --- Content-Type -----------------------------------------------------------------------------

def test_text_plain_post_is_rejected_even_with_a_token():
    response = client.post("/mcp", content=json.dumps(RPC), headers={"Authorization": f"Bearer {_token()}", "Content-Type": "text/plain"})
    assert response.status_code == 415
    assert client.post("/mcp", content=json.dumps(RPC), headers={"Authorization": f"Bearer {_token()}"}).status_code == 415
    assert _rpc({"Authorization": f"Bearer {_token()}", "Content-Type": "application/json; charset=utf-8"}).status_code == 200


# --- Origin -----------------------------------------------------------------------------------

def test_foreign_origin_is_rejected_on_mcp_even_with_a_valid_token():
    for origin in ("https://evil.example", "null", "http://localhost.evil.example", "http://localhost:9999"):
        assert _rpc({**_auth(), "Origin": origin}).status_code == 403, origin
    assert client.get("/mcp", headers={"Authorization": f"Bearer {_token()}", "Origin": "https://evil.example"}).status_code == 403


def test_allowed_and_missing_origin_pass_on_mcp():
    assert _rpc(_auth()).status_code == 200  # no Origin: curl, scripts, MCP clients
    assert _rpc({**_auth(), "Origin": "http://localhost:5173"}).status_code == 200


def test_foreign_origin_is_rejected_on_state_changing_rest_routes_before_the_handler_runs(tmp_path):
    target = tmp_path / "must-not-exist"
    for method, path in (("POST", "/api/filesystem/create-directory"), ("DELETE", "/api/milvus/chunks"), ("POST", "/api/admin/search/rebuild-index"), ("PUT", "/api/ai-settings"), ("POST", "/api/backup-settings/restore")):
        response = client.request(method, path, json={"path": str(target)}, headers={"Origin": "https://evil.example"})
        assert response.status_code == 403, (path, response.text)
    # the text/plain trick: no preflight is needed for this request, the Origin check still stops it
    response = client.post("/api/filesystem/create-directory", content=json.dumps({"path": str(target)}), headers={"Content-Type": "text/plain", "Origin": "https://evil.example"})
    assert response.status_code == 403
    assert not target.exists()


def test_rest_posts_without_origin_or_from_the_frontend_origin_pass():
    for headers in ({}, {"Origin": "http://localhost:5173"}, {"Origin": "http://127.0.0.1:5173"}):
        response = client.post("/api/saved-views", json={"scope": "notes", "name": f"guard-{len(headers)}-{headers.get('Origin', '')[-9:]}", "filters": {}}, headers=headers)
        assert response.status_code in (200, 201), (headers, response.text)
        client.delete(f"/api/saved-views/{response.json()['id']}")


def test_reading_the_token_from_a_foreign_origin_is_rejected():
    assert client.get("/api/mcp-settings", headers={"Origin": "https://evil.example"}).status_code == 403
    assert client.post("/api/mcp-settings/regenerate-token", headers={"Origin": "https://evil.example"}).status_code == 403
    assert client.get("/api/mcp-settings", headers={"Origin": "http://localhost:5173"}).status_code == 200


def test_cors_preflight_for_the_frontend_still_works():
    response = client.options(
        "/api/accounts",
        headers={"Origin": "http://localhost:5173", "Access-Control-Request-Method": "POST", "Access-Control-Request-Headers": "content-type"},
    )
    assert response.status_code == 200
    assert response.headers["access-control-allow-origin"] == "http://localhost:5173"


def test_plain_get_routes_are_unchanged():
    assert client.get("/health").json() == {"status": "healthy"}
    assert client.get("/health", headers={"Origin": "https://evil.example"}).status_code == 200  # read-only, CORS keeps it unreadable
    assert client.get("/api/accounts").status_code == 200
    assert client.get("/api/mcp/status").status_code == 200  # live status needs no token


# --- Host -------------------------------------------------------------------------------------

def test_bad_host_is_rejected_everywhere():
    for path in ("/health", "/api/accounts", "/mcp"):
        assert client.get(path, headers={"Host": "attacker.example:8000"}).status_code == 403, path
    assert client.post("/mcp", content="{}", headers={**_auth(), "Host": "localhost.evil.example"}).status_code == 403


def test_local_hosts_are_accepted():
    for host in ("localhost", "localhost:8000", "127.0.0.1:8000", "[::1]:8000", "LOCALHOST:8000"):
        assert client.get("/health", headers={"Host": host}).status_code == 200, host


def test_extra_hosts_come_from_the_environment(monkeypatch):
    assert client.get("/health", headers={"Host": "notes.lan:8000"}).status_code == 403
    monkeypatch.setenv("BUBLEX_ALLOWED_HOSTS", "testserver, notes.lan")
    assert client.get("/health", headers={"Host": "notes.lan:8000"}).status_code == 200
    assert client.post("/api/saved-views", json={"scope": "notes", "name": "lan-origin", "filters": {}}, headers={"Origin": "http://notes.lan:5173", "Host": "notes.lan:8000"}).status_code in (200, 201)
    row = client.get("/api/saved-views", params={"scope": "notes"}).json()
    for view in row:
        if view["name"] == "lan-origin":
            client.delete(f"/api/saved-views/{view['id']}")


def test_responses_carry_nosniff():
    assert client.get("/health").headers["x-content-type-options"] == "nosniff"
    assert _rpc(JSON_HEADERS).headers["x-content-type-options"] == "nosniff"  # the 401 too


def test_origin_and_host_helpers():
    assert request_guard.host_allowed("localhost:8000") and request_guard.host_allowed("[::1]")
    assert not request_guard.host_allowed("") and not request_guard.host_allowed(None) and not request_guard.host_allowed("a.b")
    assert request_guard.origin_allowed("http://localhost:5173")
    assert request_guard.origin_allowed("https://127.0.0.1:8000/")
    assert request_guard.origin_allowed("http://[::1]:5173")
    assert request_guard.origin_allowed("http://localhost:7777", "localhost:7777")  # same origin as the request
    assert not request_guard.origin_allowed("http://localhost:7777", "localhost:8000")
    assert not request_guard.origin_allowed("null") and not request_guard.origin_allowed("file://")
    assert not request_guard.origin_allowed("http://localhost:5173.evil.example")
    assert not request_guard.origin_allowed("http://evil.example:5173")


# --- the token never travels through MCP ----------------------------------------------------------

def test_no_mcp_tool_exposes_or_changes_the_token():
    token = _token()
    names = [tool["name"] for tool in mcp_api.TOOLS]
    assert not [n for n in names if "token" in n or "mcp_settings" in n or "regenerate" in n]
    assert token not in json.dumps(mcp_api.TOOLS)

    # Call every tool that needs no arguments and make sure the token is in none of the outputs.
    headers = _auth(token)
    for tool in mcp_api.TOOLS:
        if tool["inputSchema"].get("required") or "_create_" in tool["name"] or "_update_" in tool["name"] or "_delete_" in tool["name"] or "_import_" in tool["name"] or "reindex" in tool["name"] or "watcher" in tool["name"] or "transcribe" in tool["name"]:
            continue
        response = _rpc(headers, {"jsonrpc": "2.0", "id": 2, "method": "tools/call", "params": {"name": tool["name"], "arguments": {}}})
        assert response.status_code == 200
        assert token not in response.text, tool["name"]
    assert token not in client.get("/api/mcp/status").text
    unknown = _rpc(headers, {"jsonrpc": "2.0", "id": 3, "method": "tools/call", "params": {"name": "bublex_regenerate_token", "arguments": {}}})
    assert "error" in unknown.json()
    assert _token() == token
