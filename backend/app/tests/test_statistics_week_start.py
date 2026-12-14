"""The week starts on Monday at midnight (Berlin), not at the current time of day."""
from datetime import datetime
from zoneinfo import ZoneInfo

from app.api.statistics import _get_week_start


def test_week_starts_monday_midnight():
    berlin = ZoneInfo("Europe/Berlin")
    monday_morning = datetime(2026, 12, 14, 8, 16, tzinfo=berlin)
    assert _get_week_start(monday_morning) == datetime(2026, 12, 14, 0, 0, tzinfo=berlin)
    sunday_night = datetime(2026, 12, 20, 23, 59, tzinfo=berlin)
    assert _get_week_start(sunday_night) == datetime(2026, 12, 14, 0, 0, tzinfo=berlin)
