"""Account health score: pure rules and the batched database computation."""
import os
import sys
import tempfile
import uuid
from datetime import date, datetime, timedelta, timezone

_DB_PATH = os.path.join(tempfile.gettempdir(), "bublex_account_health.db")
if os.path.exists(_DB_PATH):
    os.remove(_DB_PATH)
os.environ["DATABASE_URL"] = f"sqlite:///{_DB_PATH}"
sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..")))

import pytest  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

from app.database import SessionLocal, init_db  # noqa: E402
from app.main import app  # noqa: E402

from app.models.account import Account
from app.models.action_item import ActionItem, ActionItemStatus
from app.models.customer import Customer
from app.models.note import Note
from app.models.opportunity import Opportunity
from app.services.account_health import HealthInputs, compute_health, health_for_accounts

init_db()
client = TestClient(app)


@pytest.fixture
def db_session():
    db = SessionLocal()
    yield db
    db.close()


def test_no_notes_is_no_data_not_risk():
    h = compute_health(HealthInputs(days_since_note=None, overdue_activities=3))
    assert h == {"score": None, "level": "no_data", "reasons": ["No notes yet"]}


def test_fresh_account_with_everything_is_good():
    h = compute_health(HealthInputs(2, open_activities=1, customer_contacts=2))
    assert h["score"] == 100 and h["level"] == "good"
    assert h["reasons"][0] == "Last note 2 days ago"


def test_recency_dominates_and_reasons_name_the_problem():
    h = compute_health(HealthInputs(41, open_activities=1, customer_contacts=1))
    assert h["level"] == "watch" and "No activity for 41 days" == h["reasons"][0]
    old = compute_health(HealthInputs(90, open_activities=1, customer_contacts=1))
    assert old["level"] == "risk"


def test_penalties_and_threshold_setting():
    h = compute_health(HealthInputs(5, overdue_activities=2, stale_opportunities=1, open_activities=2, customer_contacts=1), 30, 30)
    assert h["score"] == 55 + 6 + 10 + 5 + 5
    assert "2 overdue activities" in h["reasons"] and "1 opportunity not checked for 30 days" in h["reasons"]
    # the same 40 days is fine with a 90 day threshold
    assert compute_health(HealthInputs(40, open_activities=1, customer_contacts=1), 90)["level"] == "good"
    assert len(h["reasons"]) <= 3


def test_batch_from_database(db_session):
    db = db_session
    now = datetime.now(timezone.utc)
    a = Account(name="Fresh"); b = Account(name="Old"); c = Account(name="Empty")
    db.add_all([a, b, c]); db.flush()
    db.add(Note(account_id=a.id, title="n", content="x", created_at=now, updated_at=now))
    db.add(Note(account_id=b.id, title="n", content="x", created_at=now - timedelta(days=80), updated_at=now - timedelta(days=80)))
    db.add(ActionItem(account_id=a.id, title="late", status=ActionItemStatus.OPEN, due_date=date.today() - timedelta(days=3)))
    db.add(Opportunity(account_id=a.id, title="o", link="https://x.my.salesforce.com/006", stage="proposal", last_checked=None))
    cust = Customer(name="Cu"); db.add(cust); db.flush()
    a.assigned_customers.append(cust)
    db.commit()
    result = health_for_accounts(db)
    assert result[c.id]["level"] == "no_data"
    assert result[b.id]["level"] == "risk"
    assert result[a.id]["level"] in ("good", "watch")
    assert "1 overdue activity" in result[a.id]["reasons"]
    assert any("not checked" in r for r in result[a.id]["reasons"])
    assert set(health_for_accounts(db, [a.id])) == {a.id}


def test_endpoint(db_session):
    db_session.add(Account(name="Solo")); db_session.commit()
    res = client.get("/api/accounts/health")
    assert res.status_code == 200
    assert any(v["level"] == "no_data" for v in res.json().values())
    assert client.get("/api/accounts/health?account_ids=x").status_code == 422


# ---------------------------------------------------------------- manual settings (migration 0029)

from app.services.account_health import ManualHealth, apply_manual  # noqa: E402

TODAY = date.today()


def _account_with_note(db, name, days_old):
    now = datetime.now(timezone.utc)
    acc = Account(name=name)
    db.add(acc); db.flush()
    db.add(Note(account_id=acc.id, title="n", content="x", created_at=now - timedelta(days=days_old), updated_at=now - timedelta(days=days_old)))
    db.commit()
    return acc


def test_apply_manual_snooze_override_and_expiry():
    auto = compute_health(HealthInputs(90))
    assert auto["level"] == "risk"
    snoozed = apply_manual(auto, ManualHealth(snooze_until=TODAY + timedelta(days=5)), TODAY)
    assert snoozed["level"] == "snoozed" and snoozed["score"] == auto["score"] and snoozed["auto_level"] == "risk"
    assert snoozed["reasons"][0] == f"Snoozed until {(TODAY + timedelta(days=5)).strftime('%d.%m.%Y')}" and len(snoozed["reasons"]) <= 3
    assert apply_manual(auto, ManualHealth(snooze_until=TODAY - timedelta(days=1)), TODAY)["level"] == "risk"  # expired
    over = apply_manual(auto, ManualHealth(override_level="good", note="quarterly rhythm"), TODAY)
    assert over["level"] == "good" and over["reasons"][0] == "Set by you: quarterly rhythm"
    assert over["manual"]["override_level"] == "good" and over["auto_level"] == "risk"
    # an override wins over a snooze, and expires by itself
    both = apply_manual(auto, ManualHealth(override_level="watch", override_until=TODAY, snooze_until=TODAY + timedelta(days=9)), TODAY)
    assert both["level"] == "watch"
    gone = apply_manual(auto, ManualHealth(override_level="watch", override_until=TODAY - timedelta(days=1)), TODAY)
    assert gone["level"] == "risk"


def test_cadence_relaxes_the_recency_rule(db_session):
    acc = _account_with_note(db_session, "Quiet Corp", 60)
    assert health_for_accounts(db_session, [acc.id])[acc.id]["level"] != "good"
    res = client.put(f"/api/accounts/{acc.id}/health-settings", json={"cadence_days": 180})
    assert res.status_code == 200, res.text
    body = res.json()
    assert body["manual"]["cadence_days"] == 180 and body["auto_level"] in ("watch", "risk")
    assert body["score"] > health_for_accounts(db_session, [acc.id], thresholds={"stale_account_days": 30, "stale_opportunity_days": 14})[acc.id]["score"] - 1
    assert not any(r.startswith("No activity for") for r in body["reasons"])


def test_settings_endpoint_set_clear_and_validate(db_session):
    acc = _account_with_note(db_session, "Settings Corp", 100)
    url = f"/api/accounts/{acc.id}/health-settings"
    until = (TODAY + timedelta(days=14)).isoformat()
    res = client.put(url, json={"snooze_until": until})
    assert res.status_code == 200 and res.json()["level"] == "snoozed"
    res = client.put(url, json={"override_level": "watch", "note": "  on purpose "})
    assert res.json()["level"] == "watch" and res.json()["manual"]["note"] == "on purpose"
    assert res.json()["manual"]["snooze_until"] == until  # untouched keys stay
    assert client.get("/api/accounts/health").json()[str(acc.id)]["manual"]["override_level"] == "watch"
    res = client.put(url, json={"override_level": None, "snooze_until": None, "cadence_days": None})
    assert res.status_code == 200 and res.json()["manual"] == {"cadence_days": None, "snooze_until": None, "override_level": None, "override_until": None, "note": None}
    assert res.json()["level"] == res.json()["auto_level"] == "risk"
    assert client.put(url, json={"cadence_days": 3}).status_code == 422
    assert client.put(url, json={"cadence_days": 9999}).status_code == 422
    assert client.put(url, json={"override_level": "purple"}).status_code == 422
    assert client.put(url, json={"snooze_until": (TODAY - timedelta(days=1)).isoformat()}).status_code == 422
    assert client.put("/api/accounts/987654/health-settings", json={"cadence_days": 30}).status_code == 404


def test_mcp_set_account_health(db_session):
    acc = _account_with_note(db_session, "Mcp Health Corp", 100)

    def call(name, arguments):
        r = client.post("/mcp", json={"jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": {"name": name, "arguments": arguments}})
        assert r.status_code == 200, r.text
        return r.json()

    out = call("bublex_set_account_health", {"account_id": acc.id, "override_level": "good", "note": "fine"})["result"]["structuredContent"]
    assert out["health"]["level"] == "good" and out["health"]["manual"]["note"] == "fine"
    out = call("bublex_set_account_health", {"account_id": acc.id, "override_level": None})["result"]["structuredContent"]
    assert out["health"]["level"] == "risk"
    bad = call("bublex_set_account_health", {"account_id": acc.id, "cadence_days": 1})
    assert "error" in bad or bad["result"].get("isError")


def test_real_edits_count_and_bulk_edits_do_not():
    """Updating a note keeps its account active; a bulk change of many notes in one minute does not."""
    from app.services.account_health import BULK_EDIT_NOTES, newest_note_ages
    db = SessionLocal()
    try:
        now = datetime.utcnow()
        old = now - timedelta(days=60)
        edited = Account(name=f"Edited {uuid.uuid4().hex[:6]}")
        bulk = Account(name=f"Bulk {uuid.uuid4().hex[:6]}")
        db.add_all([edited, bulk]); db.flush()
        db.add(Note(account_id=edited.id, title="n", content="x", created_at=old, updated_at=now - timedelta(days=2)))
        stamp = (now - timedelta(days=5)).replace(second=7, microsecond=0)
        for _ in range(BULK_EDIT_NOTES):
            db.add(Note(account_id=bulk.id, title="n", content="x", created_at=old, updated_at=stamp))
        db.commit()
        ages = newest_note_ages(db, [edited.id, bulk.id])
        assert ages[edited.id]["days"] == 2 and ages[edited.id]["kind"] == "edit"
        assert ages[bulk.id]["days"] >= 59 and ages[bulk.id]["kind"] == "meeting"
    finally:
        db.close()
