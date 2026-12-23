"""The week starts on Monday at midnight (Berlin), not at the current time of day."""
from datetime import datetime
from zoneinfo import ZoneInfo

from fastapi.testclient import TestClient

from app.api.statistics import _get_week_start
from app.main import app


def test_week_starts_monday_midnight():
    berlin = ZoneInfo("Europe/Berlin")
    monday_morning = datetime(2026, 12, 14, 8, 16, tzinfo=berlin)
    assert _get_week_start(monday_morning) == datetime(2026, 12, 14, 0, 0, tzinfo=berlin)
    sunday_night = datetime(2026, 12, 20, 23, 59, tzinfo=berlin)
    assert _get_week_start(sunday_night) == datetime(2026, 12, 14, 0, 0, tzinfo=berlin)


def test_every_week_in_the_statistics_is_labelled_with_its_monday():
    client = TestClient(app)
    notes = client.get("/api/statistics/notes").json()["by_week"]
    activities = client.get("/api/statistics/activities").json()["by_week"]
    performance = client.get("/api/statistics/performance").json()["weekly_summary"]
    for week in [*notes, *activities, *performance]:
        assert datetime.strptime(week["week_start"], "%Y-%m-%d").weekday() == 0, week
    for week in notes:
        assert datetime.strptime(week["week_end"], "%Y-%m-%d").weekday() == 6, week
