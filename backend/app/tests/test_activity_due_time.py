"""Activities: optional due time and end time (#117) in the REST API, the MCP tools and the .ics export."""
import os
import sys
import tempfile
from datetime import date, datetime, time, timezone

_DB_PATH = os.path.join(tempfile.gettempdir(), "bublex_activity_due_time.db")
if os.path.exists(_DB_PATH):
    os.remove(_DB_PATH)
os.environ["DATABASE_URL"] = f"sqlite:///{_DB_PATH}"
sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..")))

import pytest  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

import app.api.mcp as mcp_api  # noqa: E402
from app.database import init_db  # noqa: E402
from app.main import app  # noqa: E402
from app.services import calendar_ics  # noqa: E402

init_db()
mcp_api._refresh_embedding = lambda *args, **kwargs: False
client = TestClient(app)


@pytest.fixture(autouse=True)
def berlin(monkeypatch):
    monkeypatch.setenv("CALENDAR_TIMEZONE", "Europe/Berlin")


@pytest.fixture(scope="module")
def account():
    return client.post("/api/accounts", json={"name": "Timed Account"}).json()


def _create(account, **fields):
    return client.post("/api/action-items", json={"account_id": account["id"], "title": "Call", **fields})


def _dtlines(text):
    lines = text.replace("\r\n ", "").split("\r\n")
    return [l for l in lines if l.startswith(("DTSTART;", "DTEND;"))]


def test_date_only_stays_a_whole_day_block(account):
    item = _create(account, due_date="2026-10-14").json()
    assert item["due_time"] is None and item["due_end_time"] is None
    text = client.get(f"/api/calendar/activities/{item['id']}.ics").text
    assert _dtlines(text) == ["DTSTART;TZID=Europe/Berlin:20261014T080000", "DTEND;TZID=Europe/Berlin:20261014T200000"]


def test_time_range_and_start_only_in_the_ics(account):
    ranged = _create(account, due_date="2026-10-14", due_time="10:00", due_end_time="12:30").json()
    assert ranged["due_time"] == "10:00:00" and ranged["due_end_time"] == "12:30:00"
    text = client.get(f"/api/calendar/activities/{ranged['id']}.ics").text
    assert _dtlines(text) == ["DTSTART;TZID=Europe/Berlin:20261014T100000", "DTEND;TZID=Europe/Berlin:20261014T123000"]
    start_only = _create(account, due_date="2026-10-14", due_time="14:00").json()
    text = client.get(f"/api/calendar/activities/{start_only['id']}.ics").text
    assert _dtlines(text) == ["DTSTART;TZID=Europe/Berlin:20261014T140000", "DTEND;TZID=Europe/Berlin:20261014T143000"]


def test_feed_contains_timed_events(account):
    item = _create(account, title="Feed timed", due_date="2026-10-20", due_time="09:15").json()
    text = client.get("/api/calendar/feed.ics").text.replace("\r\n ", "")
    assert f"UID:activity-{item['id']}@synaptik.local" in text and "DTSTART;TZID=Europe/Berlin:20261020T091500" in text


@pytest.mark.parametrize("fields", [
    {"due_time": "10:00"},  # time without a date
    {"due_date": "2026-10-14", "due_end_time": "11:00"},  # end without a start
    {"due_date": "2026-10-14", "due_time": "11:00", "due_end_time": "10:00"},  # end before start
    {"due_date": "2026-10-14", "due_time": "11:00", "due_end_time": "11:00"},
])
def test_impossible_combinations_are_rejected(account, fields):
    assert _create(account, **fields).status_code == 422


def test_update_clears_and_validates(account):
    item = _create(account, due_date="2026-10-14", due_time="10:00", due_end_time="11:00").json()
    url = f"/api/action-items/{item['id']}"
    assert client.put(url, json={"due_end_time": "09:00"}).status_code == 422
    cleared = client.put(url, json={"due_time": None}).json()
    assert cleared["due_time"] is None and cleared["due_end_time"] is None  # no start, no end
    again = client.put(url, json={"due_time": "08:00", "due_end_time": "08:45"}).json()
    assert again["due_time"] == "08:00:00"
    gone = client.put(url, json={"due_date": None}).json()
    assert gone["due_date"] is None and gone["due_time"] is None and gone["due_end_time"] is None


def test_event_without_time_uses_the_day_window():
    event = calendar_ics.CalendarEvent(uid="x@y", summary="s", day=date(2026, 1, 5), last_modified=datetime(2026, 1, 1, tzinfo=timezone.utc))
    assert "DTSTART;TZID=Europe/Berlin:20260105T080000" in calendar_ics.build_calendar([event], "Europe/Berlin")
    timed = calendar_ics.CalendarEvent(uid="x@y", summary="s", day=date(2026, 1, 5), start_time=time(23, 45), last_modified=datetime(2026, 1, 1, tzinfo=timezone.utc))
    assert "DTEND;TZID=Europe/Berlin:20260106T001500" in calendar_ics.build_calendar([timed], "Europe/Berlin")  # rolls over midnight


def test_mcp_tools_read_and_write_the_times(account):
    from app.database import SessionLocal

    db = SessionLocal()
    try:
        created = mcp_api.TOOL_HANDLERS["bublex_create_action_item"](db, {"account_id": account["id"], "title": "MCP timed", "due_date": "2026-10-15", "due_time": "13:00", "due_end_time": "14:00"})
        item = created.get("action_item", created)
        assert item["due_time"] == "13:00" and item["due_end_time"] == "14:00"
        updated = mcp_api.TOOL_HANDLERS["bublex_update_action_item"](db, {"action_item_id": item["id"], "due_time": None})
        item = updated.get("action_item", updated)
        assert item["due_time"] is None and item["due_end_time"] is None
        with pytest.raises(ValueError):
            mcp_api.TOOL_HANDLERS["bublex_update_action_item"](db, {"action_item_id": item["id"], "due_end_time": "09:00"})
    finally:
        db.close()
