"""Recurring activities: the dates of a rhythm, late runs, pause and resume (#211)."""
import os
import sys
import tempfile
from datetime import date, timedelta

_DB_PATH = os.path.join(tempfile.gettempdir(), "bublex_recurring_rhythm.db")
if os.path.exists(_DB_PATH):
    os.remove(_DB_PATH)
os.environ["DATABASE_URL"] = f"sqlite:///{_DB_PATH}"
sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..")))

import pytest  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

from app.database import SessionLocal, init_db  # noqa: E402
from app.main import app  # noqa: E402
from app.models.account import Account  # noqa: E402
from app.models.action_item import ActionItem  # noqa: E402
from app.models.recurring_action_item import RecurrencePattern, RecurringActionItem  # noqa: E402
from app.services.recurring_action_items_service import generate_action_items_from_recurring  # noqa: E402

init_db()
client = TestClient(app)
TODAY = date.today()


def _dates(pattern, first, day, count):
    item = RecurringActionItem(recurrence_pattern=RecurrencePattern(pattern), recurrence_day=day, next_generation_date=first)
    out = []
    for _ in range(count):
        item.next_generation_date = item.calculate_next_generation_date()
        out.append(item.next_generation_date.isoformat())
    return out


@pytest.mark.parametrize("pattern, first, day, expected", [
    ("monthly", date(2026, 12, 31), 31, ["2027-01-31", "2027-02-28", "2027-03-31", "2027-04-30"]),
    ("monthly", date(2028, 1, 29), 29, ["2028-02-29", "2028-03-29"]),
    ("quarterly", date(2026, 11, 30), 30, ["2027-02-28", "2027-05-30"]),
    ("weekly", date(2026, 12, 29), None, ["2027-01-05", "2027-01-12"]),
    ("biweekly", date(2026, 12, 29), None, ["2027-01-12"]),
    ("daily", date(2026, 12, 31), None, ["2027-01-01"]),
])
def test_dates_of_a_rhythm(pattern, first, day, expected):
    assert _dates(pattern, first, day, len(expected)) == expected


def _create(**fields):
    with SessionLocal() as db:
        account = Account(name=f"Acme Retail {db.query(Account).count()}")
        db.add(account)
        db.commit()
        account_id = account.id
    response = client.post("/api/recurring-action-items", json={"account_id": account_id, "title": "Status call", **fields})
    assert response.status_code == 201, response.text
    return response.json()


def _created(template_id):
    with SessionLocal() as db:
        return db.query(ActionItem).filter(ActionItem.parent_recurring_id == template_id).count()


def test_a_late_run_creates_one_activity_and_keeps_the_weekday():
    template = _create(recurrence_pattern="weekly", next_generation_date=(TODAY - timedelta(days=16)).isoformat())
    generate_action_items_from_recurring()
    generate_action_items_from_recurring()
    after = client.get(f"/api/recurring-action-items/{template['id']}").json()
    assert _created(template["id"]) == 1
    assert after["next_generation_date"] == (TODAY + timedelta(days=5)).isoformat()


def test_a_monthly_template_without_a_day_remembers_its_first_date():
    assert _create(recurrence_pattern="monthly", next_generation_date="2030-01-31")["recurrence_day"] == 31
    assert _create(recurrence_pattern="weekly", next_generation_date="2030-01-31")["recurrence_day"] is None


def test_resuming_skips_the_dates_of_the_pause():
    template = _create(recurrence_pattern="weekly", is_active=False, next_generation_date=(TODAY - timedelta(days=3)).isoformat())
    resumed = client.patch(f"/api/recurring-action-items/{template['id']}", json={"is_active": True}).json()
    assert resumed["next_generation_date"] == (TODAY + timedelta(days=4)).isoformat()
    generate_action_items_from_recurring()
    assert _created(template["id"]) == 0
