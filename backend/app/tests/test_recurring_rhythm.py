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


def test_moving_the_date_or_the_rhythm_moves_the_day_of_the_month():
    template = _create(recurrence_pattern="monthly", next_generation_date="2030-01-31")
    url = f"/api/recurring-action-items/{template['id']}"
    assert client.patch(url, json={"title": "Report"}).json()["recurrence_day"] == 31
    assert client.patch(url, json={"next_generation_date": "2030-02-15"}).json()["recurrence_day"] == 15
    weekly = _create(recurrence_pattern="weekly", recurrence_day=2, next_generation_date="2030-01-31")
    assert client.patch(f"/api/recurring-action-items/{weekly['id']}", json={"recurrence_pattern": "monthly"}).json()["recurrence_day"] == 31


def test_mcp_moves_the_day_and_resumes_from_today():
    from app.api.mcp_manage import _update_recurring

    template = _create(recurrence_pattern="monthly", next_generation_date="2030-01-31")
    daily = _create(recurrence_pattern="daily", is_active=False, next_generation_date=(TODAY - timedelta(days=4)).isoformat())
    with SessionLocal() as db:
        moved = _update_recurring(db, {"recurring_action_item_id": template["id"], "next_generation_date": "2030-02-15"})
        assert moved["recurring_action_item"]["recurrence_day"] == 15
        resumed = _update_recurring(db, {"recurring_action_item_id": daily["id"], "is_active": True})
        assert resumed["recurring_action_item"]["next_generation_date"] == TODAY.isoformat()


@pytest.mark.parametrize("through", ["rest", "mcp"])
def test_the_31st_survives_a_pause_and_a_new_rhythm(through):
    from app.api.mcp_manage import _update_recurring

    first = TODAY.replace(year=TODAY.year - 1, month=11, day=30)
    template = _create(recurrence_pattern="monthly", recurrence_day=31, is_active=False, next_generation_date=first.isoformat())

    def update(**change):
        if through == "rest":
            return client.patch(f"/api/recurring-action-items/{template['id']}", json=change).json()
        with SessionLocal() as db:
            return _update_recurring(db, {"recurring_action_item_id": template["id"], **change})["recurring_action_item"]

    assert update(recurrence_pattern="quarterly")["recurrence_day"] == 31
    assert update(is_active=True)["recurrence_day"] == 31
    assert update(next_generation_date="2030-05-31", recurrence_day=None)["recurrence_day"] == 31


def test_empty_values_do_not_break_or_clear_the_rhythm():
    """#270"""
    account = client.post("/api/accounts", json={"name": "Null Rhythm Retail"}).json()["id"]
    made = client.post("/api/recurring-action-items", json={"account_id": account, "title": "Report", "recurrence_pattern": "monthly",
                                                            "recurrence_day": 31, "next_generation_date": "2027-02-28"}).json()
    url = f"/api/recurring-action-items/{made['id']}"
    for field in ("next_generation_date", "title", "recurrence_pattern", "is_active"):
        assert client.patch(url, json={field: None}).status_code == 422
    same = client.patch(url, json={"recurrence_day": None, "next_generation_date": "2027-02-28", "description": None})
    assert same.status_code == 200 and same.json()["recurrence_day"] == 31
    assert client.patch(url, json={"recurrence_day": None, "next_generation_date": "2027-03-15"}).json()["recurrence_day"] == 15
