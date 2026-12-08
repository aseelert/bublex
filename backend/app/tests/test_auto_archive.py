"""Auto-archive of old completed activities: eligibility, exemptions, restore, completed_at upkeep, migration.

The job takes ``now``, so the tests use a fake clock in the past: activities created by other tests
(completed "today" in real time) are never old enough to be picked up by these runs.
"""
import os
import sys
import tempfile
from datetime import date, datetime, timedelta

_DB_PATH = os.path.join(tempfile.gettempdir(), "bublex_auto_archive.db")
if os.path.exists(_DB_PATH):
    os.remove(_DB_PATH)
os.environ["DATABASE_URL"] = f"sqlite:///{_DB_PATH}"
sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..")))

import pytest  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402
from sqlalchemy import create_engine, text  # noqa: E402

from app.database import SessionLocal, init_db  # noqa: E402
from app.main import app  # noqa: E402
from app.migrations.scripts import m0010_auto_archive_activities as m0010  # noqa: E402
from app.models.action_item import ActionItem, ActionItemStatus  # noqa: E402
from app.services import auto_archive  # noqa: E402
from app.services.action_item_status import set_status  # noqa: E402
from app.services.recurring_action_items_service import generate_action_items_from_recurring  # noqa: E402

init_db()
client = TestClient(app)

NOW = datetime(2026, 1, 15, 12, 0, 0)


@pytest.fixture(autouse=True)
def default_settings():
    client.put("/api/activity-settings", json={"auto_archive_enabled": True, "auto_archive_days": 90, "auto_archive_include_cancelled": False})
    yield


def _account(name):
    return client.post("/api/accounts", json={"name": name}).json()["id"]


def _item(account_id, title, **extra):
    response = client.post("/api/action-items", json={"account_id": account_id, "title": title, **extra})
    assert response.status_code == 201, response.text
    return response.json()


def _template(account_id, title):
    response = client.post(
        "/api/recurring-action-items",
        json={"account_id": account_id, "title": title, "recurrence_pattern": "weekly", "next_generation_date": date.today().isoformat()},
    )
    assert response.status_code == 201, response.text
    return response.json()


def _get(item_id):
    return client.get(f"/api/action-items/{item_id}").json()


def _age(item_id, days, seconds=0):
    """Make the activity's completion (and last edit) ``days`` old relative to NOW."""
    stamp = (NOW - timedelta(days=days, seconds=seconds)).strftime("%Y-%m-%d %H:%M:%S")
    db = SessionLocal()
    try:
        db.execute(text("UPDATE action_items SET completed_at = CASE WHEN UPPER(status) = 'COMPLETED' THEN :s END, updated_at = :s WHERE id = :id"), {"s": stamp, "id": item_id})
        db.commit()
    finally:
        db.close()


def _run(**kwargs):
    db = SessionLocal()
    try:
        return auto_archive.auto_archive_completed(db, NOW, **kwargs)
    finally:
        db.close()


def _eligible():
    db = SessionLocal()
    try:
        return auto_archive.count_eligible(db, NOW)
    finally:
        db.close()


def _call(name, arguments=None):
    response = client.post("/mcp", json={"jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": {"name": name, "arguments": arguments or {}}})
    assert response.status_code == 200, response.text
    payload = response.json()
    assert "error" not in payload, payload
    return payload["result"]["structuredContent"]


def _completed(account_id, title, days):
    item = _item(account_id, title, status="completed")
    _age(item["id"], days)
    return item["id"]


# ---- eligibility -------------------------------------------------------------------------------

def test_defaults_are_on_90_days_and_cancelled_off():
    settings = client.get("/api/activity-settings").json()
    assert settings["auto_archive_enabled"] is True
    assert settings["auto_archive_days"] == 90
    assert settings["auto_archive_include_cancelled"] is False


def test_boundaries_89_90_91_days():
    account_id = _account("Boundaries")
    d89 = _completed(account_id, "89 days", 89)
    d90 = _completed(account_id, "90 days", 90)
    d90_plus = _completed(account_id, "90 days and a second", 90, )
    _age(d90_plus, 90, seconds=1)
    d91 = _completed(account_id, "91 days", 91)

    result = _run()
    assert set(result["ids"]) & {d89, d90, d90_plus, d91} == {d90_plus, d91}  # more than 90 days ago
    assert _get(d89)["is_archived"] is False
    assert _get(d90)["is_archived"] is False
    for item_id in (d90_plus, d91):
        item = _get(item_id)
        assert item["is_archived"] is True and item["archived_by"] == "auto" and item["archived_at"]


def test_clock_is_completed_at_not_updated_at():
    account_id = _account("Clock")
    old_done = _completed(account_id, "Done long ago, edited recently", 120)
    fresh_done = _completed(account_id, "Done recently, last edit long ago", 5)
    stamp = lambda days: (NOW - timedelta(days=days)).strftime("%Y-%m-%d %H:%M:%S")
    db = SessionLocal()
    try:
        db.execute(text("UPDATE action_items SET updated_at = :s WHERE id = :id"), {"s": stamp(1), "id": old_done})
        db.execute(text("UPDATE action_items SET updated_at = :s WHERE id = :id"), {"s": stamp(200), "id": fresh_done})
        db.commit()
    finally:
        db.close()
    ids = _run()["ids"]
    assert old_done in ids and fresh_done not in ids


def test_days_setting_changes_the_cutoff():
    account_id = _account("Days")
    item_id = _completed(account_id, "Ten days", 10)
    assert _run()["ids"].count(item_id) == 0
    client.put("/api/activity-settings", json={"auto_archive_days": 7})
    assert item_id in _run()["ids"]


def test_open_and_in_progress_are_never_archived():
    account_id = _account("Active")
    ids = []
    for status in ("open", "in_progress"):
        item = _item(account_id, status, status=status)
        _age(item["id"], 400)
        ids.append(item["id"])
    _run()
    assert all(_get(i)["is_archived"] is False for i in ids)


def test_cancelled_only_with_the_toggle_and_uses_updated_at():
    account_id = _account("Cancelled")
    cancelled = _item(account_id, "Dropped", status="cancelled")
    _age(cancelled["id"], 120)
    assert _get(cancelled["id"])["completed_at"] is None

    assert cancelled["id"] not in _run()["ids"]
    assert _get(cancelled["id"])["is_archived"] is False

    client.put("/api/activity-settings", json={"auto_archive_include_cancelled": True})
    recent = _item(account_id, "Dropped recently", status="cancelled")
    _age(recent["id"], 5)
    ids = _run()["ids"]
    assert cancelled["id"] in ids and recent["id"] not in ids
    assert _get(cancelled["id"])["archived_by"] == "auto"


def test_exempt_and_already_archived_items_are_skipped():
    account_id = _account("Skips")
    exempt = _completed(account_id, "Exempt", 200)
    manual = _completed(account_id, "Manually archived", 200)
    db = SessionLocal()
    try:
        db.execute(text("UPDATE action_items SET auto_archive_exempt = 1 WHERE id = :id"), {"id": exempt})
        db.commit()
    finally:
        db.close()
    client.put(f"/api/action-items/{manual}/archive")
    manual_before = _get(manual)

    ids = _run()["ids"]
    assert exempt not in ids and manual not in ids
    assert _get(exempt)["is_archived"] is False
    after = _get(manual)
    assert after["archived_by"] == "user" and after["archived_at"] == manual_before["archived_at"]


def test_recurring_templates_are_untouched():
    account_id = _account("Templates")
    template = _template(account_id, "Weekly")
    _run()
    assert client.get(f"/api/recurring-action-items/{template['id']}").json()["is_archived"] is False


def test_job_is_idempotent_and_does_not_bump_updated_at():
    account_id = _account("Idempotent")
    item_id = _completed(account_id, "Old", 100)
    before = _get(item_id)

    assert item_id in _run()["ids"]
    first = _get(item_id)
    assert first["updated_at"] == before["updated_at"]
    assert first["completed_at"] == before["completed_at"]
    assert first["archived_at"] == NOW.strftime("%Y-%m-%dT%H:%M:%S")

    again = _run()
    assert item_id not in again["ids"]
    assert _get(item_id)["archived_at"] == first["archived_at"]


def test_disabled_job_does_nothing_but_run_now_still_works():
    account_id = _account("Disabled")
    item_id = _completed(account_id, "Old", 100)
    client.put("/api/activity-settings", json={"auto_archive_enabled": False})

    assert _run() == {"ran": False, "archived": 0, "ids": []}
    assert _get(item_id)["is_archived"] is False

    manual_run = client.post("/api/activity-settings/auto-archive/run")
    assert manual_run.status_code == 200 and manual_run.json()["archived"] >= 0
    # the manual run uses the real clock, so only check it ran with the explicit override
    assert _run(respect_enabled=False)["ran"] is True
    assert _get(item_id)["archived_by"] == "auto"


# ---- reversibility -----------------------------------------------------------------------------

def test_unarchiving_an_auto_archived_completed_item_works_and_exempts_it():
    account_id = _account("Unarchive")
    item_id = _completed(account_id, "Done long ago", 100)
    _run()
    assert _get(item_id)["archived_by"] == "auto"

    restored = client.put(f"/api/action-items/{item_id}/unarchive").json()
    assert restored["is_archived"] is False and restored["archived_at"] is None and restored["archived_by"] is None
    assert restored["auto_archive_exempt"] is True and restored["status"] == "completed"

    assert item_id not in _run()["ids"]
    assert _get(item_id)["is_archived"] is False


def test_unarchiving_a_manually_archived_item_does_not_exempt_it():
    account_id = _account("Manual unarchive")
    item_id = _completed(account_id, "Old", 100)
    client.put(f"/api/action-items/{item_id}", json={"is_archived": True})
    assert _get(item_id)["archived_by"] == "user"
    restored = client.put(f"/api/action-items/{item_id}", json={"is_archived": False}).json()
    assert restored["is_archived"] is False and restored["auto_archive_exempt"] is False
    assert item_id in _run()["ids"]  # still old and completed: the job may take it


def test_restore_all_unarchives_only_auto_archived_and_exempts_them():
    account_id = _account("Restore all")
    auto_one = _completed(account_id, "Auto one", 100)
    auto_two = _completed(account_id, "Auto two", 150)
    manual = _completed(account_id, "Manual", 100)
    client.put(f"/api/action-items/{manual}/archive")
    _run()
    assert _get(auto_one)["archived_by"] == "auto"

    response = client.post("/api/activity-settings/auto-archive/restore")
    assert response.status_code == 200 and response.json()["restored"] >= 2
    for item_id in (auto_one, auto_two):
        item = _get(item_id)
        assert item["is_archived"] is False and item["auto_archive_exempt"] is True
    assert _get(manual)["is_archived"] is True and _get(manual)["archived_by"] == "user"

    assert not {auto_one, auto_two} & set(_run()["ids"])
    assert client.post("/api/activity-settings/auto-archive/restore").json()["restored"] == 0


def test_a_new_completion_clears_the_exemption():
    account_id = _account("Recompleted")
    item_id = _completed(account_id, "Done", 100)
    _run()
    client.put(f"/api/action-items/{item_id}/unarchive")
    assert _get(item_id)["auto_archive_exempt"] is True
    client.put(f"/api/action-items/{item_id}", json={"status": "completed"})  # no transition
    assert _get(item_id)["auto_archive_exempt"] is True
    client.put(f"/api/action-items/{item_id}", json={"status": "in_progress"})
    client.put(f"/api/action-items/{item_id}", json={"status": "completed"})
    assert _get(item_id)["auto_archive_exempt"] is False


# ---- completed_at upkeep ---------------------------------------------------------------------------

def test_rest_create_and_update_maintain_completed_at():
    account_id = _account("Completed at")
    open_item = _item(account_id, "Open")
    assert open_item["completed_at"] is None
    born_done = _item(account_id, "Born done", status="completed")
    assert born_done["completed_at"]

    done = client.put(f"/api/action-items/{open_item['id']}", json={"status": "completed"}).json()
    assert done["completed_at"]
    stamp = done["completed_at"]

    # editing a finished activity does not move its completion date
    edited = client.put(f"/api/action-items/{open_item['id']}", json={"title": "Renamed", "status": "completed"}).json()
    assert edited["completed_at"] == stamp

    # board drag to another column clears it, to completed again stamps it anew
    reopened = client.put(f"/api/action-items/{open_item['id']}", json={"status": "in_progress"}).json()
    assert reopened["completed_at"] is None
    cancelled = client.put(f"/api/action-items/{born_done['id']}", json={"status": "cancelled"}).json()
    assert cancelled["completed_at"] is None
    assert client.put(f"/api/action-items/{open_item['id']}", json={"status": "completed"}).json()["completed_at"]


def test_mcp_create_and_update_maintain_completed_at():
    account_id = _account("Mcp completed")
    created = _call("bublex_create_action_item", {"account_id": account_id, "title": "Done already", "status": "completed"})["action_item"]
    assert created["completed_at"] and created["archived_by"] is None
    open_item = _call("bublex_create_action_item", {"account_id": account_id, "title": "Todo"})["action_item"]
    assert open_item["completed_at"] is None

    done = _call("bublex_update_action_item", {"action_item_id": open_item["id"], "status": "completed"})["action_item"]
    assert done["completed_at"]
    back = _call("bublex_update_action_item", {"action_item_id": open_item["id"], "status": "open"})["action_item"]
    assert back["completed_at"] is None


def test_recurring_generation_creates_open_items_without_completed_at():
    account_id = _account("Recurring completed")
    _template(account_id, "Weekly review")
    generate_action_items_from_recurring()
    rows = client.get("/api/action-items", params={"account_id": account_id}).json()
    assert rows and all(r["status"] == "open" and r["completed_at"] is None for r in rows)


def test_set_status_helper_directly():
    item = ActionItem(account_id=1, title="x")
    set_status(item, ActionItemStatus.COMPLETED, NOW)
    assert item.completed_at == NOW
    set_status(item, ActionItemStatus.COMPLETED, NOW + timedelta(days=1))
    assert item.completed_at == NOW
    set_status(item, ActionItemStatus.CANCELLED)
    assert item.completed_at is None


# ---- settings API, preview, MCP ----------------------------------------------------------------------

def test_settings_are_validated():
    assert client.put("/api/activity-settings", json={"auto_archive_days": 6}).status_code == 422
    assert client.put("/api/activity-settings", json={"auto_archive_days": 0}).status_code == 422
    assert client.put("/api/activity-settings", json={"auto_archive_days": "soon"}).status_code == 422
    assert client.put("/api/activity-settings", json={"auto_archive_days": 99999}).status_code == 422
    ok = client.put("/api/activity-settings", json={"auto_archive_days": 7, "auto_archive_include_cancelled": True})
    assert ok.status_code == 200 and ok.json()["auto_archive_days"] == 7 and ok.json()["auto_archive_include_cancelled"] is True


def test_preview_counts_without_changing_anything_and_last_run_is_recorded():
    account_id = _account("Preview")
    item_id = _completed(account_id, "Old", 100)
    before = _eligible()
    assert before >= 1
    assert _eligible() == before and _get(item_id)["is_archived"] is False  # dry run

    result = _run()
    assert result["archived"] == before
    assert _eligible() == 0

    db = SessionLocal()
    try:
        status = auto_archive.get_status(db, NOW)
    finally:
        db.close()
    assert status["last_auto_archive_at"] == NOW.isoformat()
    assert status["last_auto_archive_count"] == before
    assert status["auto_archived_count"] >= 1
    api = client.get("/api/activity-settings").json()
    assert api["last_auto_archive_count"] == before and api["eligible_count"] >= 0


def test_mcp_status_tool_is_read_only_and_reports_the_state():
    account_id = _account("Mcp status")
    _completed(account_id, "Old", 100)
    tool = next(t for t in client.get("/api/mcp/status").json()["tools"] if t["name"] == "bublex_get_auto_archive_status")
    assert tool["kind"] == "read"
    status = _call("bublex_get_auto_archive_status")
    assert status["auto_archive_enabled"] is True and status["auto_archive_days"] == 90
    assert {"eligible_count", "auto_archived_count", "last_auto_archive_at", "last_auto_archive_count"} <= set(status)


# ---- startup catch-up / scheduler entry point --------------------------------------------------------

def test_run_scheduled_never_raises_when_the_database_is_broken():
    def broken_factory():
        raise RuntimeError("database is gone")

    assert auto_archive.run_scheduled(session_factory=broken_factory) is None

    engine = create_engine("sqlite:///:memory:")  # no tables at all
    from sqlalchemy.orm import sessionmaker
    assert auto_archive.run_scheduled(session_factory=sessionmaker(bind=engine)) is None


def test_run_scheduled_archives_with_the_real_session_factory():
    account_id = _account("Scheduled")
    item_id = _completed(account_id, "Old", 100)
    result = auto_archive.run_scheduled(now=NOW)
    assert result and item_id in result["ids"]


# ---- migration 0010 ----------------------------------------------------------------------------------

def test_migration_backfills_completed_at_and_archived_by_and_is_idempotent(tmp_path):
    engine = create_engine(f"sqlite:///{tmp_path / 'pre0010.db'}")
    with engine.begin() as conn:
        conn.execute(text(
            "CREATE TABLE action_items (id INTEGER PRIMARY KEY, title TEXT, status VARCHAR(11) NOT NULL,"
            " is_archived BOOLEAN DEFAULT 0 NOT NULL, archived_at DATETIME, updated_at DATETIME)"
        ))
        conn.execute(text(
            "INSERT INTO action_items (id, title, status, is_archived, archived_at, updated_at) VALUES"
            " (1, 'done', 'COMPLETED', 0, NULL, '2026-03-01 09:00:00'),"
            " (2, 'open', 'open', 0, NULL, '2026-03-02 09:00:00'),"
            " (3, 'done and archived', 'completed', 1, '2026-04-01 00:00:00', '2026-03-03 09:00:00'),"
            " (4, 'cancelled', 'cancelled', 0, NULL, '2026-03-04 09:00:00')"
        ))
        m0010.up(conn)
        m0010.up(conn)  # idempotent
    with engine.connect() as conn:
        rows = {r[0]: r[1:] for r in conn.execute(text("SELECT id, completed_at, archived_by, auto_archive_exempt, updated_at FROM action_items"))}
        assert rows[1] == ("2026-03-01 09:00:00", None, 0, "2026-03-01 09:00:00")  # proxied from updated_at
        assert rows[2][0] is None and rows[4][0] is None  # only completed rows get a date
        assert rows[3] == ("2026-03-03 09:00:00", "user", 0, "2026-03-03 09:00:00")  # existing archives are manual
        assert conn.execute(text("SELECT count(*) FROM activity_settings")).scalar() == 0  # row is created lazily


def test_mcp_can_change_run_and_restore_auto_archive():
    from fastapi.testclient import TestClient
    from app.main import app as _app

    c = TestClient(_app)

    def call(name, arguments=None):
        r = c.post("/mcp", json={"jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": {"name": name, "arguments": arguments or {}}})
        assert r.status_code == 200, r.text
        payload = r.json()
        assert "error" not in payload, payload
        return payload["result"]["structuredContent"]

    status = call("bublex_update_auto_archive_settings", {"auto_archive_days": 30, "auto_archive_enabled": True})
    assert status["auto_archive_days"] == 30
    r = c.post("/mcp", json={"jsonrpc": "2.0", "id": 2, "method": "tools/call", "params": {"name": "bublex_update_auto_archive_settings", "arguments": {"auto_archive_days": 2}}})
    assert r.json()["result"]["isError"] is True
    assert "archived" in call("bublex_run_auto_archive")
    assert "restored" in call("bublex_restore_auto_archived")
    call("bublex_update_auto_archive_settings", {"auto_archive_days": 90})
