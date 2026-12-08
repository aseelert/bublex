"""Optimistic locking for notes and activities (expected_updated_at), REST and MCP. No database change."""
import os
import sys
import tempfile
from datetime import datetime, timedelta

_DB_PATH = os.path.join(tempfile.gettempdir(), "bublex_optimistic_lock_regression.db")
if os.path.exists(_DB_PATH):
    os.remove(_DB_PATH)
os.environ["DATABASE_URL"] = f"sqlite:///{_DB_PATH}"
sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..")))

from fastapi.testclient import TestClient  # noqa: E402

from app.api import mcp as mcp_api  # noqa: E402
from app.database import init_db  # noqa: E402
from app.main import app  # noqa: E402
from app.services.optimistic_lock import timestamps_match  # noqa: E402

init_db()
mcp_api._refresh_embedding = lambda *args, **kwargs: False
client = TestClient(app)


def _mcp(name, arguments):
    r = client.post("/mcp", json={"jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": {"name": name, "arguments": arguments}})
    assert r.status_code == 200, r.text
    return r.json()["result"]


def _account():
    return client.post("/api/accounts", json={"name": "Lock Test Retail"}).json()["id"]


def test_timestamp_comparison_is_normalised():
    cur = datetime(2026, 12, 8, 10, 0, 0, 123456)
    assert timestamps_match("2026-12-08T10:00:00.123456", cur)
    assert timestamps_match("2026-12-08T10:00:00.123Z", cur)  # JS millisecond precision
    assert not timestamps_match("2026-12-08T10:00:00Z", cur)  # no fraction cannot match a stored fraction
    assert timestamps_match("2026-12-08T10:00:00Z", datetime(2026, 12, 8, 10, 0, 0))  # whole-second rows
    assert timestamps_match("2026-12-08T11:00:00.123+01:00", cur)  # offset
    assert not timestamps_match("2026-12-08T10:00:01.123Z", cur)
    assert not timestamps_match("2026-12-08T10:00:00.900Z", cur)


def test_note_update_conflict_returns_409_with_current_record():
    acc = _account()
    note = client.post(f"/api/accounts/{acc}/notes", json={"title": "Plan", "content": "v1", "meeting_type": "internal"}).json()
    loaded = note["updated_at"]
    # absent param still works (old behaviour)
    r = client.put(f"/api/notes/{note['id']}", json={"content": "v2"})
    assert r.status_code == 200
    fresh = r.json()["updated_at"]
    assert fresh != loaded
    # stale value is refused and nothing is written
    r = client.put(f"/api/notes/{note['id']}", json={"content": "mine", "expected_updated_at": loaded})
    assert r.status_code == 409
    detail = r.json()["detail"]
    assert detail["code"] == "edit_conflict" and detail["current_updated_at"]
    assert detail["current"]["content"] == "v2" and detail["current"]["updated_at"] == fresh
    assert client.get(f"/api/notes/{note['id']}").json()["content"] == "v2"
    # the current value (also in JS precision with Z) is accepted
    js_style = fresh[:23] + "Z" if "." in fresh else fresh + "Z"
    r = client.put(f"/api/notes/{note['id']}", json={"content": "v3", "expected_updated_at": js_style})
    assert r.status_code == 200 and r.json()["content"] == "v3"
    assert client.put(f"/api/notes/{note['id']}", json={"content": "x", "expected_updated_at": "not a date"}).status_code == 422


def test_activity_update_conflict_returns_409():
    acc = _account()
    item = client.post("/api/action-items", json={"account_id": acc, "title": "Call back"}).json()
    loaded = item["updated_at"]
    assert client.put(f"/api/action-items/{item['id']}", json={"title": "Call back today"}).status_code == 200
    r = client.put(f"/api/action-items/{item['id']}", json={"title": "mine", "expected_updated_at": loaded})
    assert r.status_code == 409
    detail = r.json()["detail"]
    assert detail["code"] == "edit_conflict" and detail["current"]["title"] == "Call back today"
    current = client.get(f"/api/action-items/{item['id']}").json()["updated_at"]
    r = client.put(f"/api/action-items/{item['id']}", json={"title": "mine", "expected_updated_at": current})
    assert r.status_code == 200 and r.json()["title"] == "mine"


def test_mcp_update_note_and_activity_conflict_is_a_tool_error():
    acc = _account()
    note = client.post(f"/api/accounts/{acc}/notes", json={"title": "Mcp plan", "content": "a"}).json()
    stale = (datetime.fromisoformat(note["updated_at"]) - timedelta(seconds=30)).isoformat()
    res = _mcp("bublex_update_note", {"note_id": note["id"], "content": "b", "expected_updated_at": stale})
    assert res["isError"] is True
    assert res["structuredContent"]["error"] == "edit_conflict" and res["structuredContent"]["current_updated_at"]
    assert client.get(f"/api/notes/{note['id']}").json()["content"] == "a"
    ok = _mcp("bublex_update_note", {"note_id": note["id"], "content": "b", "expected_updated_at": note["updated_at"]})
    assert not ok.get("isError") and ok["structuredContent"]["note"]["content"] == "b"
    # without the argument the old behaviour stays
    assert not _mcp("bublex_update_note", {"note_id": note["id"], "content": "c"}).get("isError")

    item = client.post("/api/action-items", json={"account_id": acc, "title": "Mcp task"}).json()
    res = _mcp("bublex_update_action_item", {"action_item_id": item["id"], "title": "x", "expected_updated_at": stale})
    assert res["isError"] is True and res["structuredContent"]["error"] == "edit_conflict"
    ok = _mcp("bublex_update_action_item", {"action_item_id": item["id"], "title": "y", "expected_updated_at": item["updated_at"]})
    assert not ok.get("isError") and ok["structuredContent"]["action_item"]["title"] == "y"
