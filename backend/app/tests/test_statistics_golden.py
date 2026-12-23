"""Golden tests for /api/statistics: the SQL GROUP BY results equal what the old Python-side grouping produced,
and the shared ``account_ids`` dependency behaves like the old inline parsing."""
import os
import re
import sys
import tempfile
from collections import defaultdict
from datetime import datetime, timedelta

_DB_PATH = os.path.join(tempfile.gettempdir(), "bublex_statistics_golden.db")
if os.path.exists(_DB_PATH):
    os.remove(_DB_PATH)
os.environ["DATABASE_URL"] = f"sqlite:///{_DB_PATH}"
sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..")))

from fastapi.testclient import TestClient  # noqa: E402

from app.api.statistics import parse_account_ids  # noqa: E402
from app.database import SessionLocal, init_db  # noqa: E402
from app.main import app  # noqa: E402
from app.models.account import Account  # noqa: E402
from app.models.action_item import ActionItem  # noqa: E402
from app.models.note import Note  # noqa: E402

init_db()
client = TestClient(app)

DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']


def _seed():
    """Two accounts; notes spread over the last 40 days, a few on the same day, some across midnight."""
    base = datetime.now().replace(hour=0, minute=0, second=0, microsecond=0)
    with SessionLocal() as db:
        accounts = [Account(name="Golden A"), Account(name="Golden B")]
        db.add_all(accounts)
        db.flush()
        offsets = [0, 0, 1, 2, 2, 2, 3, 5, 8, 9, 13, 14, 20, 21, 27, 33, 39]
        for i, off in enumerate(offsets):
            stamp = base - timedelta(days=off) + timedelta(hours=(i * 5) % 24, minutes=59 if i % 4 == 0 else 0)
            db.add(Note(account_id=accounts[i % 2].id, title=f"golden {i}", content="x", created_at=stamp))
        db.commit()
        return [a.id for a in accounts], [n.created_at for n in db.query(Note).filter(Note.title.like("golden %")).all()]


def _old_notes_by_day(stamps):
    """The previous implementation: load every row, count weekday names in Python."""
    counts = defaultdict(int)
    for stamp in stamps:
        counts[stamp.strftime('%A')] += 1
    return [{"day": d, "count": counts.get(d, 0)} for d in DAYS]


def test_notes_by_day_of_week_matches_the_old_python_grouping_and_filters():
    ids, stamps = _seed()
    body = client.get("/api/statistics/advanced", params={"date_range": "all", "account_ids": ",".join(map(str, ids))}).json()
    # scoped to the golden accounts: in a full run other modules may share the database
    assert body["notes_by_day_of_week"] == _old_notes_by_day(stamps)

    with SessionLocal() as db:
        only_a = [n.created_at for n in db.query(Note).filter(Note.account_id == ids[0]).all()]
    filtered = client.get("/api/statistics/advanced", params={"date_range": "all", "account_ids": str(ids[0])}).json()
    assert filtered["notes_by_day_of_week"] == _old_notes_by_day(only_a)
    assert sum(r["count"] for r in filtered["notes_by_day_of_week"]) == len(only_a)


def test_account_ids_parameter_is_parsed_once_with_the_old_semantics():
    assert parse_account_ids(None) is None
    assert parse_account_ids("") is None
    assert parse_account_ids("1, 2,,3") == [1, 2, 3]
    assert parse_account_ids("1,abc") is None  # a malformed list means "no filter", as before


def test_every_statistics_endpoint_accepts_account_ids_and_a_bad_value_means_no_filter():
    ids, _ = _seed()
    for path in ("overview", "recent-activity", "notes", "activities", "performance", "accounts", "advanced", "weekly-breakdown"):
        good = client.get(f"/api/statistics/{path}", params={"account_ids": ",".join(map(str, ids)), "date_range": "all"})
        assert good.status_code == 200, (path, good.text)
        bad = client.get(f"/api/statistics/{path}", params={"account_ids": "x,1", "date_range": "all"})
        none = client.get(f"/api/statistics/{path}", params={"date_range": "all"})
        assert bad.status_code == 200, path
        strip = lambda body: {k: v for k, v in body.items() if k != "period"}  # noqa: E731 - "now" differs per call
        assert strip(bad.json()) == strip(none.json()), path


def test_recent_activity_lists_records_of_the_same_second_newest_first():
    ids, _ = _seed()
    with SessionLocal() as db:
        moment = datetime.now().replace(microsecond=0)
        db.add_all([ActionItem(account_id=ids[0], title=f"Same second {n}", created_at=moment) for n in range(4)])
        db.commit()
    body = client.get("/api/statistics/recent-activity", params={"account_ids": str(ids[0]), "date_range": "all"}).text
    assert re.findall(r"Same second (\d)", body) == ["3", "2", "1", "0"]
