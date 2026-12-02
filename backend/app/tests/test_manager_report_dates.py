"""Manager report: a note counts on its meeting date, overdue items are not future activities, and the chat uses
the period a question names. Made-up accounts on a temporary database."""
import os
import sys
import tempfile
from datetime import date, timedelta

_DB_PATH = os.path.join(tempfile.gettempdir(), "bublex_manager_report_dates.db")
if os.path.exists(_DB_PATH):
    os.remove(_DB_PATH)
os.environ["DATABASE_URL"] = f"sqlite:///{_DB_PATH}"
sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..")))

from app.database import SessionLocal, init_db  # noqa: E402
from app.models.account import Account  # noqa: E402
from app.models.action_item import ActionItem  # noqa: E402
from app.models.note import Note  # noqa: E402
from app.services.manager_report_service import ManagerReportService  # noqa: E402
from app.services.report_formatter import format_for_ai_prompt  # noqa: E402

init_db()


def test_note_dates_and_overdue_items():
    db = SessionLocal()
    try:
        acc = Account(name="Dunder Report Co")
        db.add(acc); db.flush()
        today = date.today()
        db.add(Note(account_id=acc.id, title="May workshop (imported today)", content="x", position=0, due_date=date(today.year, 5, 12)))
        db.add(Note(account_id=acc.id, title="Written today", content="y", position=1))
        db.add(ActionItem(account_id=acc.id, title="Late call", status="open", due_date=today - timedelta(days=10)))
        db.add(ActionItem(account_id=acc.id, title="Next call", status="open", due_date=today + timedelta(days=3)))
        db.commit()
        svc = ManagerReportService(db)
        two_weeks = svc.generate_report((today - timedelta(days=14)).isoformat(), today.isoformat(), account_ids=[acc.id])
        titles = [n["title"] for n in two_weeks["accounts"][0]["past_activities"]["notes"]]
        assert titles == ["Written today"]  # the May note is not "past two weeks" because it was imported today
        may = svc.generate_report(date(today.year, 5, 1).isoformat(), date(today.year, 5, 31).isoformat(), account_ids=[acc.id])
        assert [n["title"] for n in may["accounts"][0]["past_activities"]["notes"]] == ["May workshop (imported today)"]
        items = {i["title"]: i["overdue"] for i in two_weeks["accounts"][0]["future_activities"]["open_action_items"]}
        assert items == {"Late call": True, "Next call": False}
        text = format_for_ai_prompt(two_weeks)
        assert text.index("Overdue Action Items (1") < text.index("Late call") < text.index("Open Action Items (1")
    finally:
        db.close()


def test_chat_note_list_carries_the_meeting_date(monkeypatch):
    from fastapi.testclient import TestClient

    from app.api import ai
    from app.main import app

    class Embedded:  # every note counts as embedded; the real vector store is not used
        def list_note_ids(self, account_id=None):
            return [n.id for n in SessionLocal().query(Note).filter(Note.account_id == account_id)]

    monkeypatch.setattr(ai, "MilvusService", Embedded)

    db = SessionLocal()
    try:
        acc = Account(name="Dunder Chat Co")
        db.add(acc); db.flush()
        db.add(Note(account_id=acc.id, title="May workshop", content="x", position=0, due_date=date(2026, 5, 12)))
        db.commit()
        notes = TestClient(app).get("/api/ai/notes/list", params={"account_id": acc.id}).json()["notes"]
        assert notes[0]["due_date"] == "2026-05-12" and notes[0]["time_group"] == "older"  # imported today, about May
    finally:
        db.close()
