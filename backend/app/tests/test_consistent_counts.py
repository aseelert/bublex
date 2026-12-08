"""Every screen counts activities with the same definition (services/counts.py).

Seeds a temp database with open, in-progress, completed, cancelled and archived activities (also in a personal and an
archived account) and checks that the Today feed, GET /action-items, GET /action-items/counts, the statistics overview,
the account list and the MCP tools all report the same numbers.
"""
import os
import sys
import tempfile
from datetime import date, timedelta

_DB_PATH = os.path.join(tempfile.gettempdir(), "bublex_consistent_counts.db")
if os.path.exists(_DB_PATH):
    os.remove(_DB_PATH)
os.environ["DATABASE_URL"] = f"sqlite:///{_DB_PATH}"
sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..")))

import pytest  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402
from sqlalchemy import text  # noqa: E402

from app.api import mcp as mcp_api  # noqa: E402
from app.database import SessionLocal, init_db  # noqa: E402
from app.main import app  # noqa: E402
from app.services import counts as shared  # noqa: E402

init_db()
client = TestClient(app)
TODAY = date.today()


def _iso(days):
    return (TODAY + timedelta(days=days)).isoformat()


def _account(name):
    return client.post("/api/accounts", json={"name": name}).json()["id"]


def _item(account_id, title, days=None, status="open"):
    body = {"account_id": account_id, "title": title, "status": status}
    if days is not None:
        body["due_date"] = _iso(days)
    response = client.post("/api/action-items", json=body)
    assert response.status_code == 201, response.text
    return response.json()["id"]


@pytest.fixture(scope="module")
def seeded():
    a, b = _account("Acme Retail"), _account("Bluefield Energy")
    personal, archived_acc = _account("Private things"), _account("Old customer")
    db = SessionLocal()
    db.execute(text("UPDATE accounts SET is_personal = 1 WHERE id = :i"), {"i": personal})
    db.commit()
    db.close()
    ids = {
        "overdue": _item(a, "overdue", -3),
        "today": _item(a, "today", 0),
        "soon": _item(b, "soon", 4),
        "far": _item(b, "far", 40),
        "progress": _item(b, "progress", -1, "in_progress"),
        "done": _item(a, "done", None, "completed"),
        "cancelled": _item(a, "cancelled", None, "cancelled"),
        "to_archive": _item(a, "archived", -9),
        "private": _item(personal, "private open", -2),
        "of_archived_account": _item(archived_acc, "hidden", -5),
    }
    assert client.put(f"/api/action-items/{ids['to_archive']}/archive").status_code == 200
    db = SessionLocal()
    db.execute(text("UPDATE accounts SET archived_at = CURRENT_TIMESTAMP WHERE id = :i"), {"i": archived_acc})
    db.commit()
    db.close()
    return {"a": a, "b": b, "personal": personal, "ids": ids}


def _list(**params):
    rows, skip = [], 0
    while True:
        page = client.get("/api/action-items", params={**params, "skip": skip, "limit": 100}).json()
        rows += page
        if len(page) < 100:
            return rows
        skip += 100


def test_shared_counts_match_the_seed(seeded):
    c = client.get("/api/action-items/counts").json()
    # a: overdue, today, done, cancelled (archived one is separate); b: soon, far, progress
    assert c["open"] == 5  # overdue, today, soon, far, progress
    assert c["in_progress"] == 1
    assert c["completed"] == 1 and c["cancelled"] == 1
    assert c["archived"] == 1
    assert c["active"] == 7 and c["total"] == 8
    assert c["overdue"] == 2  # overdue + progress (due yesterday)
    assert c["due_today"] == 1 and c["due_soon"] == 1  # soon (4 days); far (40) is neither
    assert c["open_accounts"] == 2


def test_private_accounts_only_with_include_private(seeded):
    c = client.get("/api/action-items/counts", params={"include_private": True}).json()
    assert c["open"] == 6 and c["overdue"] == 3 and c["open_accounts"] == 3
    # an explicit personal account always works
    own = client.get("/api/action-items/counts", params={"account_id": seeded["personal"]}).json()
    assert own["open"] == 1


def test_list_endpoint_agrees_with_counts(seeded):
    counts = client.get("/api/action-items/counts").json()
    visible = _list()
    open_rows = [r for r in visible if r["status"] in ("open", "in_progress")]
    assert len(open_rows) == counts["open"]
    assert len(visible) == counts["active"]
    assert len({r["account_id"] for r in open_rows}) == counts["open_accounts"]
    assert len(_list(archived=True)) == counts["archived"]
    overdue = [r for r in open_rows if r["due_date"] and r["due_date"] < TODAY.isoformat()]
    assert len(overdue) == counts["overdue"]


def test_statistics_overview_agrees(seeded):
    counts = client.get("/api/action-items/counts").json()
    stats = client.get("/api/statistics/overview").json()
    assert stats["total_action_items"] == counts["active"]
    assert stats["action_items_open_total"] == counts["open"]
    assert stats["action_items_open"] + stats["action_items_in_progress"] == counts["open"]
    assert stats["action_items_completed"] == counts["completed"]
    assert stats["action_items_cancelled"] == counts["cancelled"]
    assert stats["action_items_overdue"] == counts["overdue"]
    assert stats["action_items_archived"] == counts["archived"]
    with_private = client.get("/api/statistics/overview", params={"include_private": True}).json()
    assert with_private["action_items_open_total"] == 6


def test_today_feed_counts_and_rows_agree(seeded):
    feed = client.get("/api/notifications", params={"kind": "activity_overdue,activity_due_today,activity_due_soon"}).json()
    counts = client.get("/api/action-items/counts", params={"include_private": True}).json()
    assert feed["counts"]["activities"]["open"] == counts["open"]
    assert feed["counts"]["activities"]["overdue"] == counts["overdue"]
    by_kind = feed["counts"]["by_kind"]
    assert by_kind.get("activity_overdue", 0) == counts["overdue"]
    assert by_kind.get("activity_due_today", 0) == counts["due_today"]
    assert by_kind.get("activity_due_soon", 0) == counts["due_soon"]


def test_mcp_tools_agree(seeded):
    counts = client.get("/api/action-items/counts").json()
    listed = mcp_api.TOOL_HANDLERS["bublex_list_action_items"](_session(), {"limit": 100})
    assert listed["counts"] == shared.activity_counts(_session())
    assert listed["counts"]["open"] == counts["open"]
    feed = _mcp_notifications()
    assert feed["counts"]["activities"]["open"] == client.get("/api/action-items/counts", params={"include_private": True}).json()["open"]


def test_account_list_open_counts_use_the_same_rule(seeded):
    rows = {a["id"]: a for a in client.get("/api/accounts").json()}
    assert rows[seeded["a"]]["open_action_items_count"] == 2  # overdue + today
    assert rows[seeded["b"]]["open_action_items_count"] == 3  # soon, far, progress
    total = sum(r.get("open_action_items_count") or 0 for r in rows.values() if r["id"] in (seeded["a"], seeded["b"]))
    assert total == client.get("/api/action-items/counts").json()["open"]


def test_note_counts_split_archived(seeded):
    n = shared.note_counts(_session())
    assert n["total"] == n["active"] + n["archived"]


def _session():
    return SessionLocal()


def _mcp_notifications():
    from app.api import mcp_overview

    return mcp_overview.OVERVIEW_HANDLERS["bublex_get_notifications"](_session(), {})
