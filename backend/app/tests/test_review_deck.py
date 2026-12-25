"""Review deck (#274): what is in the preview and the .pptx, what never is, the switch, and the MCP tool."""
import io
import os
import sys
import tempfile
from datetime import date, datetime, timedelta

os.environ.setdefault("DATABASE_URL", f"sqlite:///{os.path.join(tempfile.gettempdir(), 'bublex_review_deck.db')}")
sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..")))

import pytest  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

from app import features  # noqa: E402
from app.api import mcp as mcp_api  # noqa: E402
from app.database import SessionLocal, init_db  # noqa: E402
from app.main import app  # noqa: E402
from app.models.account import Account  # noqa: E402
from app.models.action_item import ActionItem, ActionItemNote, ActionItemStatus  # noqa: E402
from app.models.goal import Goal, GoalAchievement  # noqa: E402
from app.models.note import Note  # noqa: E402
from app.models.opportunity import Opportunity  # noqa: E402

init_db()
client = TestClient(app)
DAY = date(2022, 5, 10)
PERIOD = {"since": "2022-05-01", "until": "2022-05-31"}


@pytest.fixture()
def account_id():
    db = SessionLocal()
    a = Account(name="Acme Retail Übersicht")
    db.add(a)
    db.flush()
    rows = {
        "customer": Note(account_id=a.id, title="Sizing workshop", content="BODYTEXT", due_date=DAY, meeting_type="customer"),
        "internal": Note(account_id=a.id, title="Internal strategy", due_date=DAY, meeting_type="internal"),
        "secret": Note(account_id=a.id, title="Secret talk", due_date=DAY, meeting_type="customer", is_sensitive=True),
        "archived": Note(account_id=a.id, title="Archived talk", due_date=DAY, meeting_type="customer", is_archived=True),
        "old": Note(account_id=a.id, title="Old talk", due_date=DAY - timedelta(days=60), meeting_type="customer"),
    }
    db.add_all(rows.values())
    done = ActionItem(account_id=a.id, title="Proof of concept", status=ActionItemStatus.COMPLETED, completed_at=datetime(2022, 5, 12, 9))
    todo = ActionItem(account_id=a.id, title="Send the offer", description="DESCRIPTION", due_date=date(2022, 6, 3))
    hidden = ActionItem(account_id=a.id, title="From the secret note")
    db.add_all([done, todo, hidden, Opportunity(account_id=a.id, title="Data platform", link="https://example.com", stage="qualify", amount=50000, currency="EUR")])
    db.flush()
    db.add(ActionItemNote(action_item_id=hidden.id, note_id=rows["secret"].id))
    goal = Goal(title="Wins", year=2022)
    db.add(goal)
    db.flush()
    db.add_all([GoalAchievement(goal_id=goal.id, title="Workshop held", achieved_on=DAY, note_id=rows["customer"].id),
                GoalAchievement(goal_id=goal.id, title="Secret win", achieved_on=DAY, note_id=rows["secret"].id)])
    db.commit()
    yield a.id
    db.delete(db.get(Account, a.id))
    db.delete(db.get(Goal, goal.id))
    db.commit()
    db.close()


def _flag(on):
    db = SessionLocal()
    features.set_enabled(db, "review_deck", on)
    db.close()


def _texts(sections):
    return {s["key"]: [ln["text"] for ln in s["lines"]] for s in sections}


def _deck_text(data):
    from pptx import Presentation

    return [[sh.text_frame.text for sh in slide.shapes if sh.has_text_frame] for slide in Presentation(io.BytesIO(data)).slides]


def test_preview_has_customer_data_only(account_id):
    out = client.get(f"/api/accounts/{account_id}/review-deck", params=PERIOD).json()
    texts = _texts(out["sections"])
    assert texts["conversations"] == ["10.05.2022: Sizing workshop"]
    assert texts["done"] == ["Proof of concept"]
    assert texts["next"] == ["Send the offer (by 03.06.2022)"]
    assert texts["opportunities"] == ["Data platform"]
    assert "goals" not in texts


def test_include_adds_exactly_what_was_ticked_and_never_sensitive(account_id):
    out = client.get(f"/api/accounts/{account_id}/review-deck",
                     params={**PERIOD, "include": ["internal_notes", "goals", "stages", "amounts"]}).json()
    texts = _texts(out["sections"])
    assert texts["conversations"] == ["10.05.2022: Sizing workshop", "10.05.2022: Internal strategy"]
    assert texts["goals"] == ["10.05.2022: Workshop held"]
    assert texts["opportunities"] == ["Data platform (qualify, 50,000 EUR)"]
    assert "ecret" not in str(out)


def test_an_activity_stays_hidden_after_its_sensitive_note_was_deleted(account_id):
    db = SessionLocal()
    db.delete(db.query(Note).filter(Note.account_id == account_id, Note.is_sensitive.is_(True)).one())
    db.commit()
    db.close()
    out = client.get(f"/api/accounts/{account_id}/review-deck", params={**PERIOD, "include": ["goals"]}).json()
    assert "ecret" not in str(out)


def test_file_has_only_the_kept_lines(account_id):
    lines = [ln for s in client.get(f"/api/accounts/{account_id}/review-deck", params=PERIOD).json()["sections"] for ln in s["lines"]]
    keep = [ln["id"] for ln in lines if ln["text"] != "Proof of concept"]
    r = client.post(f"/api/accounts/{account_id}/review-deck", json={**PERIOD, "keep": keep, "title": "Acme review"})
    assert r.status_code == 200 and "acme-retail-%C3%BCbersicht-review-2022-05-31.pptx" in r.headers["content-disposition"]
    text = str(_deck_text(r.content))
    assert "Acme review" in text and "Sizing workshop" in text and "What is next" in text
    for absent in ("Proof of concept", "What we got done", "ecret", "BODYTEXT", "DESCRIPTION"):
        assert absent not in text


def test_long_lists_continue_on_more_slides(account_id):
    from app.services import review_deck as svc

    lines = [{"id": f"note:{i}", "text": "word " * 30 + str(i)} for i in range(20)]
    data = svc.render({"title": "T", "subtitle": "S", "sections": [{"title": "Talks", "lines": lines}]})
    slides = _deck_text(data)[1:]
    assert len(slides) == 4 and slides[0][0] == "Talks (1 of 4)"
    assert sum(s[1].count("word word") > 0 for s in slides) == 4


def test_bad_requests():
    assert client.get("/api/accounts/99999999/review-deck").status_code == 404
    db = SessionLocal()
    a = Account(name="Deck bad request")
    db.add(a)
    db.commit()
    for params in ({"since": "2022-06-01", "until": "2022-05-01"}, {"since": "2010-01-01", "until": "2022-05-01"}, {"include": ["secrets"]}):
        assert client.get(f"/api/accounts/{a.id}/review-deck", params=params).status_code == 422
    db.delete(a)
    db.commit()
    db.close()


def test_mcp_previews_first_then_writes(account_id, tmp_path, monkeypatch):
    from app.services import account_export_transport as files

    monkeypatch.setattr(files, "export_folder", lambda db: str(tmp_path))
    args = {"account": "Acme Retail Übersicht", **PERIOD}
    res = mcp_api._call_tool({"name": "bublex_create_review_deck", "arguments": args})
    assert not res.get("isError"), res
    assert "Sizing workshop" in res["content"][0]["text"] and not list(tmp_path.iterdir())
    for expected in ("review-2022-05-31.pptx", "review-2022-05-31-2.pptx"):
        res = mcp_api._call_tool({"name": "bublex_create_review_deck", "arguments": {**args, "dry_run": False}})
        assert not res.get("isError"), res
        assert any(p.name.endswith(expected) for p in tmp_path.iterdir())


def test_switched_off_nothing_is_reachable(account_id):
    _flag(False)
    try:
        assert client.get(f"/api/accounts/{account_id}/review-deck").status_code == 403
        assert client.post(f"/api/accounts/{account_id}/review-deck", json={}).status_code == 403
        assert "bublex_create_review_deck" not in {t["name"] for t in mcp_api._listed_tools()}
        res = mcp_api._call_tool({"name": "bublex_create_review_deck", "arguments": {"account_id": account_id}})
        assert res["isError"] and "switched off" in res["content"][0]["text"]
    finally:
        _flag(True)
    assert "bublex_create_review_deck" in {t["name"] for t in mcp_api._listed_tools()}
