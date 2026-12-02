"""Activities: the "Show in my calendar" toggle (#157) in the REST API, the MCP tools, the feed and the .ics."""
import os
import sys
import tempfile

_DB_PATH = os.path.join(tempfile.gettempdir(), "bublex_activity_include_in_calendar.db")
if os.path.exists(_DB_PATH):
    os.remove(_DB_PATH)
os.environ["DATABASE_URL"] = f"sqlite:///{_DB_PATH}"
sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..")))

import pytest  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

import app.api.mcp as mcp_api  # noqa: E402
from app.database import init_db  # noqa: E402
from app.main import app  # noqa: E402

init_db()
mcp_api._refresh_embedding = lambda *args, **kwargs: False
client = TestClient(app)


@pytest.fixture(scope="module")
def account():
    return client.post("/api/accounts", json={"name": "Calendar Toggle Account"}).json()


def _create(account, **fields):
    return client.post("/api/action-items", json={"account_id": account["id"], "title": "Call", "due_date": "2026-10-14", **fields})


def test_default_is_in_calendar(account):
    item = _create(account).json()
    assert item["include_in_calendar"] is True
    assert client.get(f"/api/calendar/activities/{item['id']}.ics").status_code == 200
    assert f"activity-{item['id']}@" in client.get("/api/calendar/feed.ics").text


def test_off_leaves_feed_and_ics_but_keeps_the_due_date(account):
    item = _create(account, title="Private block", include_in_calendar=False).json()
    assert item["include_in_calendar"] is False and item["due_date"] == "2026-10-14"
    assert client.get(f"/api/calendar/activities/{item['id']}.ics").status_code == 422
    assert f"activity-{item['id']}@" not in client.get("/api/calendar/feed.ics").text
    listed = [i for i in client.get(f"/api/action-items?account_id={account['id']}").json() if i["id"] == item["id"]]
    assert listed and listed[0]["include_in_calendar"] is False


def test_update_toggles_both_ways(account):
    item = _create(account).json()
    off = client.put(f"/api/action-items/{item['id']}", json={"include_in_calendar": False}).json()
    assert off["include_in_calendar"] is False
    assert f"activity-{item['id']}@" not in client.get("/api/calendar/feed.ics").text
    on = client.put(f"/api/action-items/{item['id']}", json={"include_in_calendar": True}).json()
    assert on["include_in_calendar"] is True
    assert f"activity-{item['id']}@" in client.get("/api/calendar/feed.ics").text


def test_mcp_tools_write_and_read_the_flag(account):
    from app.database import SessionLocal

    db = SessionLocal()
    try:
        created = mcp_api.TOOL_HANDLERS["bublex_create_action_item"](db, {"account_id": account["id"], "title": "MCP off", "due_date": "2026-10-15", "include_in_calendar": False})
        item = created.get("action_item", created)
        assert item["include_in_calendar"] is False
        updated = mcp_api.TOOL_HANDLERS["bublex_update_action_item"](db, {"action_item_id": item["id"], "include_in_calendar": True})
        assert updated.get("action_item", updated)["include_in_calendar"] is True
    finally:
        db.close()
