"""Week in review (GET /api/review/week, bublex_get_week_review): totals, accounts, deltas, sensitive notes, fake model."""
import os
import sys
import tempfile
import uuid
from datetime import date, datetime, timedelta

_DB_PATH = os.path.join(tempfile.gettempdir(), "bublex_week_review.db")
if os.path.exists(_DB_PATH):
    os.remove(_DB_PATH)
os.environ["DATABASE_URL"] = f"sqlite:///{_DB_PATH}"
sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..")))

from fastapi.testclient import TestClient  # noqa: E402

from app.api import week_review  # noqa: E402
from app.database import SessionLocal, init_db  # noqa: E402
from app.main import app  # noqa: E402
from app.models.account import Account  # noqa: E402
from app.models.action_item import ActionItem, ActionItemStatus  # noqa: E402
from app.models.note import Note, NoteTag  # noqa: E402
from app.models.opportunity import Opportunity  # noqa: E402
from app.models.product_highlight import ProductHighlight  # noqa: E402

init_db()
client = TestClient(app)
# A fixed week in the past: the database is shared with other test modules in the full suite, whose notes
# (dated or created "now") must not land in the week under test.
MON = date(2021, 3, 1)
assert MON.weekday() == 0
LAST_MON = MON - timedelta(days=7)
WX = "Nimbus" + "".join(chr(97 + int(c, 16)) for c in uuid.uuid4().hex[:6])  # unique product name
SECRET = "geheimer Inhalt Nimbus"


def _seed():
    db = SessionLocal()
    try:
        a, b = Account(name="Alpha AG"), Account(name="Beta GmbH")
        db.add_all([a, b])
        db.flush()
        db.add_all([
            Note(account_id=a.id, title="Kickoff Alpha", content=f"Wir sprechen über {WX} und Beacon", due_date=MON, meeting_type="customer"),
            Note(account_id=a.id, title="Workshop", content=f"{WX.lower()} again", due_date=MON + timedelta(days=1), meeting_type="onsite"),
            Note(account_id=b.id, title="Partner Sync", content="x", due_date=MON + timedelta(days=2), meeting_type="partner"),
            Note(account_id=b.id, title="Geheim", content=SECRET, due_date=MON, meeting_type="customer", is_sensitive=True),
            Note(account_id=b.id, title="Archiviert", content="x", due_date=MON, meeting_type="internal", is_archived=True),
            Note(account_id=b.id, title="Letzte Woche", content="x", due_date=LAST_MON, meeting_type="internal"),
        ])
        db.flush()
        n = db.query(Note).filter(Note.title == "Kickoff Alpha", Note.account_id == a.id).one()
        db.add(NoteTag(note_id=n.id, tag_name="roadmap"))
        db.add(ProductHighlight(product_name=WX, is_competitor=False))
        now = datetime.now()
        db.add_all([
            ActionItem(account_id=a.id, title="done", status=ActionItemStatus.COMPLETED, completed_at=datetime.combine(MON, datetime.min.time()) + timedelta(hours=10)),
            ActionItem(account_id=a.id, title="open late", status=ActionItemStatus.OPEN, due_date=date.today() - timedelta(days=30)),
        ])
        db.add(Opportunity(account_id=b.id, title="Deal", link="https://x", last_checked=MON))
        db.commit()
    finally:
        db.close()


_seed()


def _overdue_now():
    db = SessionLocal()
    try:
        # same scope as the week review: archived and personal accounts are left out (other modules create them)
        from app.models.account import Account as _Account
        return db.query(ActionItem).outerjoin(_Account, _Account.id == ActionItem.account_id).filter(
            ActionItem.status.in_([ActionItemStatus.OPEN, ActionItemStatus.IN_PROGRESS]), ActionItem.is_archived.is_(False),
            ActionItem.due_date.isnot(None), ActionItem.due_date < date.today(),
            (_Account.id.is_(None)) | ((_Account.archived_at.is_(None)) & (_Account.is_personal.is_(False)))).count()
    finally:
        db.close()


def _get(**params):
    r = client.get("/api/review/week", params=params)
    assert r.status_code == 200, r.text
    return r.json()


def test_period_defaults_and_snapping():
    assert week_review.resolve_period(None, 1, date(2026, 12, 2)) == (date(2026, 11, 30), date(2026, 12, 6))
    assert week_review.resolve_period(date(2026, 12, 3), 2) == (date(2026, 11, 30), date(2026, 12, 13))
    assert week_review.resolve_period(None, 2, date(2026, 12, 2))[0] == date(2026, 11, 23)
    assert client.get("/api/review/week", params={"weeks": 5}).status_code == 422


def test_totals_accounts_topics_and_deltas():
    body = _get(start=MON.isoformat())
    assert body["period"] == {"start": MON.isoformat(), "end": (MON + timedelta(days=6)).isoformat(), "weeks": 1}
    t = body["totals"]
    assert (t["notes"], t["customer_meetings"], t["onsite_meetings"], t["partner_meetings"], t["internal_meetings"]) == (4, 2, 1, 1, 0)  # archived left out
    assert t["activities_completed"] == 1 and t["overdue_now"] == _overdue_now() and t["opportunities_checked"] == 1
    assert body["previous_totals"]["notes"] == 1 and body["deltas"]["notes"] == 3
    shares = {a["account_name"]: a for a in body["accounts"]}
    assert shares["Alpha AG"]["notes"] == 2 and shares["Alpha AG"]["activities_done"] == 1 and shares["Alpha AG"]["activities_open"] == 1
    assert abs(sum(a["share_pct"] for a in body["accounts"]) - 100) < 0.5
    assert body["accounts"][0]["account_name"] == "Alpha AG"
    topics = {(x["kind"], x["name"]): x["count"] for x in body["topics"]}
    assert topics[("product", WX)] == 2 and topics[("tag", "roadmap")] == 1


def test_sensitive_notes_show_title_only_and_stay_out_of_the_prompt():
    body = _get(start=MON.isoformat())
    assert SECRET not in str(body)
    assert any(h["title"] == "Geheim" and h["is_sensitive"] for h in body["highlights"])
    seen = []
    db = SessionLocal()
    try:
        week_review.build_week_review(db, start=MON, summary=True, generate=lambda p: seen.append(p) or "Meine Woche.")
    finally:
        db.close()
    assert seen and SECRET not in seen[0] and "Geheim" not in seen[0] and "Kickoff Alpha" in seen[0]


def test_summary_with_fake_model_and_failure(monkeypatch):
    monkeypatch.setattr(week_review, "_default_generate", lambda p: "  Meine Woche war voll.  ")
    assert _get(start=MON.isoformat(), summary=1)["summary"] == "Meine Woche war voll."
    assert "summary" not in _get(start=MON.isoformat())

    def boom(prompt):
        raise RuntimeError("ollama down")

    monkeypatch.setattr(week_review, "_default_generate", boom)
    body = _get(start=MON.isoformat(), summary=1)
    assert body["summary"] is None and "ollama down" in body["summary_error"] and body["totals"]["notes"] == 4


def test_empty_week_and_mcp_tool():
    far = date(2020, 1, 6)
    body = _get(start=far.isoformat(), summary=1)
    assert body["totals"]["notes"] == 0 and body["accounts"] == [] and body["summary"] is None and body["summary_error"]
    r = client.post("/mcp", json={"jsonrpc": "2.0", "id": 1, "method": "tools/call",
                                  "params": {"name": "bublex_get_week_review", "arguments": {"start": MON.isoformat(), "weeks": 2}}})
    result = r.json()["result"]
    assert not result.get("isError"), r.text
    assert result["structuredContent"]["period"]["weeks"] == 2
    bad = client.post("/mcp", json={"jsonrpc": "2.0", "id": 2, "method": "tools/call",
                                    "params": {"name": "bublex_get_week_review", "arguments": {"weeks": 9}}}).json()
    assert "error" in bad or bad["result"].get("isError")
