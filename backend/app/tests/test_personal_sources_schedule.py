"""Schedule maths and the rule that pre-sync commands cannot be set through the API."""
import json
import os
import sys
import tempfile
from datetime import datetime

os.environ["DATABASE_URL"] = f"sqlite:///{os.path.join(tempfile.gettempdir(), 'bublex_ps_schedule.db')}"
sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..")))

from app.services.personal_sources_schedule import is_due, last_slot, next_slot  # noqa: E402


def test_weekly_and_daily_slots():
    now = datetime(2026, 10, 16, 17, 0)             # a Friday
    assert last_slot({"day": "monday", "time": "06:00"}, now) == datetime(2026, 10, 12, 6, 0)
    assert next_slot({"day": "monday", "time": "06:00"}, now) == datetime(2026, 10, 19, 6, 0)
    assert last_slot({"day": "friday", "time": "18:00"}, now) == datetime(2026, 10, 9, 18, 0)
    assert last_slot({"day": "daily", "time": "06:00"}, now) == datetime(2026, 10, 16, 6, 0)
    assert last_slot({"day": "someday"}, now) is None


def test_due_catches_up_once():
    s = {"enabled": True, "day": "monday", "time": "06:00"}
    monday_noon = datetime(2026, 10, 19, 12, 0)    # the Mac slept through 06:00
    assert is_due(s, {}, monday_noon)
    assert is_due(s, {"last_started": "2026-10-12T06:00:05"}, monday_noon)
    assert not is_due(s, {"last_started": "2026-10-19T12:00:00"}, monday_noon)
    assert not is_due(dict(s, enabled=False), {}, monday_noon)


def test_pre_sync_commands_cannot_be_set_through_the_api(tmp_path, monkeypatch):
    from fastapi.testclient import TestClient

    from app.api import personal_sources as api
    from app.database import init_db
    from app.main import app

    init_db()
    cfgfile = tmp_path / "ps.json"
    cfgfile.write_text(json.dumps({"pre_sync_commands": ["echo safe"]}))
    monkeypatch.setattr(api, "config_path", lambda: cfgfile)
    monkeypatch.setattr(api, "is_enabled", lambda db, key: True)
    client = TestClient(app)
    r = client.put("/api/personal-sources", json={"pre_sync_commands": ["rm -rf /"], "schedule": {"enabled": True, "day": "daily", "time": "07:30"}})
    assert r.status_code == 200
    stored = json.loads(cfgfile.read_text())
    assert stored["pre_sync_commands"] == ["echo safe"] and stored["schedule"]["time"] == "07:30"
    s = client.get("/api/personal-sources/schedule").json()
    assert s["pre_sync_commands"] == ["echo safe"] and s["next_run"]
