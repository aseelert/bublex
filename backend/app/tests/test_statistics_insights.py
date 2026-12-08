"""Statistics insights: trends, sensitive counts, activity runtime, weekly flow, calendar and rhythm.

Own temp database, fictional data. Sensitive notes must only ever appear as counts."""
import os
import sys
import tempfile
from datetime import datetime, timedelta, timezone

_DB_PATH = os.path.join(tempfile.gettempdir(), "bublex_statistics_insights.db")
if os.path.exists(_DB_PATH):
    os.remove(_DB_PATH)
os.environ["DATABASE_URL"] = f"sqlite:///{_DB_PATH}"
sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..")))

from fastapi.testclient import TestClient  # noqa: E402

from app.database import SessionLocal, init_db  # noqa: E402
from app.main import app  # noqa: E402
from app.models.account import Account  # noqa: E402
from app.models.action_item import ActionItem, ActionItemStatus  # noqa: E402
from app.models.note import Note, NoteTag  # noqa: E402
from app.models.product_highlight import ProductHighlight  # noqa: E402
from app.services.statistics_insights import _state, build_insights  # noqa: E402

init_db()
client = TestClient(app)
NOW = datetime.now(timezone.utc).replace(microsecond=0)


def _ago(days: float) -> datetime:
    return NOW - timedelta(days=days)


def _seed():
    with SessionLocal() as db:
        acme = Account(name="Insights Acme Retail")
        blue = Account(name="Insights Bluefield")
        secret = Account(name="Insights Private", is_personal=True)
        db.add_all([acme, blue, secret])
        db.flush()
        db.add(ProductHighlight(product_name="Zephyr Suite", is_competitor=False))
        notes = [
            # recent window (last 30 days): the tag "renewal" and the product Zephyr Suite rise, "legacy" cools
            Note(account_id=acme.id, title="n1", content="Talked about Zephyr Suite", created_at=_ago(2)),
            Note(account_id=acme.id, title="n2", content="Zephyr Suite pricing", created_at=_ago(5)),
            Note(account_id=acme.id, title="n3", content="plain", created_at=_ago(9)),
            Note(account_id=blue.id, title="n4", content="plain", created_at=_ago(12)),
            # previous window (30-60 days ago)
            Note(account_id=acme.id, title="n5", content="old legacy", created_at=_ago(35)),
            Note(account_id=acme.id, title="n6", content="old legacy", created_at=_ago(40)),
            Note(account_id=blue.id, title="n7", content="old", created_at=_ago(45)),
            # sensitive: counted, never named
            Note(account_id=acme.id, title="TOPSECRET title", content="TOPSECRET Zephyr Suite", created_at=_ago(3), is_sensitive=True),
            Note(account_id=blue.id, title="TOPSECRET two", content="x", created_at=_ago(50), is_sensitive=True),
            # archived: never counted
            Note(account_id=acme.id, title="gone", content="Zephyr Suite", created_at=_ago(1), is_archived=True),
            # personal account: hidden unless include_private
            Note(account_id=secret.id, title="mine", content="x", created_at=_ago(1)),
        ]
        db.add_all(notes)
        db.flush()
        tags = {"n1": ["renewal"], "n2": ["renewal"], "n3": ["renewal"], "n5": ["legacy"], "n6": ["legacy"], "n7": ["legacy"], "TOPSECRET title": ["hush"]}
        for n in notes:
            for t in tags.get(n.title, []):
                db.add(NoteTag(note_id=n.id, tag_name=t))
        items = [
            ActionItem(account_id=acme.id, title="done fast", status=ActionItemStatus.COMPLETED, created_at=_ago(10), completed_at=_ago(9.5)),
            ActionItem(account_id=acme.id, title="done slow", status=ActionItemStatus.COMPLETED, created_at=_ago(30), completed_at=_ago(5), due_date=(NOW - timedelta(days=20)).date()),
            ActionItem(account_id=blue.id, title="done mid", status=ActionItemStatus.COMPLETED, created_at=_ago(14), completed_at=_ago(8)),
            ActionItem(account_id=acme.id, title="open old", status=ActionItemStatus.OPEN, created_at=_ago(60), due_date=(NOW - timedelta(days=3)).date()),
            ActionItem(account_id=blue.id, title="open new", status=ActionItemStatus.IN_PROGRESS, created_at=_ago(1)),
        ]
        db.add_all(items)
        db.commit()
        return acme.id, blue.id, secret.id


ACME, BLUE, SECRET = _seed()
SCOPE = f"{ACME},{BLUE}"


def _insights(**params):
    params.setdefault("account_ids", SCOPE)
    r = client.get("/api/statistics/insights", params=params)
    assert r.status_code == 200, r.text
    return r.json()


def test_state_labels():
    assert _state(3, 0) == "new"
    assert _state(0, 4) == "quiet"
    assert _state(5, 2) == "rising"
    assert _state(2, 5) == "cooling"
    assert _state(4, 4) == "steady"
    assert _state(5, 4) == "rising"  # +25 percent is the step
    assert _state(9, 8) == "steady"  # +1 on 8 is under it


def test_all_sections_and_shapes():
    body = _insights()
    assert set(body) >= {"weekly", "calendar", "rhythm", "trending", "sensitive", "runtime", "window_days", "weeks"}
    assert len(body["weekly"]) == 26
    assert body["calendar"]["days"][-1]["date"] == body["calendar"]["to"]
    assert set(body["trending"]) == {"tags", "products", "accounts"}


def test_sections_filter():
    body = _insights(sections="runtime,bogus")
    assert "runtime" in body and "trending" not in body and "weekly" not in body


def test_trending_tags_products_accounts():
    body = _insights()
    tags = {t["name"]: t for t in body["trending"]["tags"]}
    assert tags["renewal"]["recent"] == 3 and tags["renewal"]["previous"] == 0 and tags["renewal"]["state"] == "new"
    assert tags["legacy"]["recent"] == 0 and tags["legacy"]["previous"] == 3 and tags["legacy"]["state"] == "quiet"
    assert len(tags["renewal"]["spark"]) == 8
    assert "hush" not in tags  # the tag of a sensitive note is not ranked
    prods = {p["name"]: p for p in body["trending"]["products"]}
    # n1 and n2 count; the sensitive and the archived note do not
    assert prods["Zephyr Suite"]["recent"] == 2
    names = {a["name"]: a for a in body["trending"]["accounts"]}
    assert names["Insights Acme Retail"]["recent"] >= 3
    assert "Insights Private" not in names


def test_sensitive_is_counts_only():
    body = _insights()
    s = body["sensitive"]
    assert s["total"] == 2 and s["recent"] == 1 and s["previous"] == 1
    assert s["by_account"][0]["count"] == 1
    assert 0 < s["share_pct"] < 100
    assert len(s["by_month"]) == 12
    raw = client.get("/api/statistics/insights", params={"account_ids": SCOPE}).text
    assert "TOPSECRET" not in raw


def test_runtime_numbers():
    rt = _insights()["runtime"]
    assert rt["completed"] == 3
    assert rt["median_days"] == 6.0  # 0.5, 6, 25 -> 6
    assert rt["with_due_date"] == 1 and rt["on_time_pct"] == 0  # done 5 days ago, due 20 days ago
    assert sum(b["count"] for b in rt["buckets"]) == 3
    assert rt["open"] == 2 and rt["overdue"] == 1
    assert sum(b["count"] for b in rt["open_age_buckets"]) == 2
    titles = [g["title"] for g in rt["gantt"]]
    assert "open old" in titles and "done fast" in titles
    old = next(g for g in rt["gantt"] if g["title"] == "open old")
    assert old["overdue"] is True and old["completed"] is None


def test_weekly_flow_counts_completed():
    weekly = _insights()["weekly"]
    assert sum(w["activities_completed"] for w in weekly) == 3
    assert sum(w["activities_created"] for w in weekly) == 5
    assert sum(w["notes"] for w in weekly) == 9  # 7 plain + 2 sensitive; not the archived one, not the personal account


def test_calendar_and_rhythm_totals_match_notes():
    body = _insights()
    assert sum(d["notes"] for d in body["calendar"]["days"]) == 9  # sensitive notes count as notes; the archived one and the personal account do not
    assert body["rhythm"]["total"] == sum(c["count"] for c in body["rhythm"]["cells"])


def test_personal_account_only_with_flag_or_explicit_selection():
    with SessionLocal() as db:
        hidden = build_insights(db, sections=["weekly"])
        shown = build_insights(db, include_private=True, sections=["weekly"])
        explicit = build_insights(db, account_ids=[SECRET], sections=["weekly"])
    assert sum(w["notes"] for w in shown["weekly"]) >= sum(w["notes"] for w in hidden["weekly"]) + 1
    assert sum(w["notes"] for w in explicit["weekly"]) == 1


def test_empty_scope_is_fine():
    with SessionLocal() as db:
        empty = Account(name="Insights Empty")
        db.add(empty)
        db.commit()
        eid = empty.id
    body = _insights(account_ids=str(eid))
    assert body["runtime"]["completed"] == 0 and body["runtime"]["median_days"] is None
    assert body["sensitive"]["total"] == 0 and body["trending"]["tags"] == []


def test_mcp_tool_returns_the_same_shape():
    from app.api.mcp import TOOL_HANDLERS, TOOLS

    assert any(t["name"] == "bublex_get_statistics_insights" for t in TOOLS)
    with SessionLocal() as db:
        out = TOOL_HANDLERS["bublex_get_statistics_insights"](db, {"account_ids": [ACME, BLUE], "sections": ["sensitive", "runtime"]})
    assert set(out) >= {"sensitive", "runtime"} and "trending" not in out
