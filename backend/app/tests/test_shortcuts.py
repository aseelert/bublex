"""Shortcuts and Siri (#277): spoken account names, the two create actions, what is due today, the switch."""
import os
import sys
import tempfile
import uuid
from datetime import date, timedelta

os.environ.setdefault("DATABASE_URL", f"sqlite:///{os.path.join(tempfile.gettempdir(), 'bublex_shortcuts.db')}")
sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..")))

import pytest  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

from app import features  # noqa: E402
from app.database import SessionLocal, init_db  # noqa: E402
from app.main import app  # noqa: E402
from app.models.account import Account  # noqa: E402
from app.models.action_item import ActionItem  # noqa: E402
from app.models.note import Note  # noqa: E402

init_db()
client = TestClient(app)
BASE = "/api/shortcuts"


def _flag(on):
    db = SessionLocal()
    features.set_enabled(db, "shortcuts", on)
    db.close()


@pytest.fixture()
def made():
    """Two accounts with a shared, unique word in their names, and a personal one."""
    _flag(True)
    word = "Q" + "".join(chr(97 + int(c, 16)) for c in uuid.uuid4().hex[:8])
    db = SessionLocal()
    rows = [Account(name=f"{word} Retail"), Account(name=f"{word} Energy"), Account(name=f"{word} Family", is_personal=True)]
    db.add_all(rows)
    db.commit()
    ids = [r.id for r in rows]
    db.close()
    yield word, ids
    db = SessionLocal()
    for i in ids:
        for model in (Note, ActionItem):
            db.query(model).filter(model.account_id == i).delete()
        db.delete(db.get(Account, i))
    db.commit()
    db.close()
    _flag(False)


def _count(model):
    db = SessionLocal()
    n = db.query(model).count()
    db.close()
    return n


def test_note_for_a_spoken_name(made):
    word, ids = made
    r = client.post(f"{BASE}/note", json={"text": "Call back about the <b>renewal</b>\nand the price", "account": f"{word.lower()} retail"})
    assert r.status_code == 201, r.text
    assert r.json()["account"] == f"{word} Retail" and r.json()["spoken"] == f"Note saved for {word} Retail."
    note = client.get(f"/api/notes/{r.json()['id']}").json()
    assert note["account_id"] == ids[0] and note["title"] == "Call back about the <b>renewal</b>"
    assert "<b>" not in note["content"] and "and the price" in note["content"]


@pytest.mark.parametrize("name,status", [("{w}", 409), ("Nobody Known Ltd {w}x", 404)])
def test_an_unclear_name_creates_nothing(made, name, status):
    word, _ = made
    before = _count(Note), _count(ActionItem)
    name = name.format(w=word)
    r = client.post(f"{BASE}/note", json={"text": "x", "account": name})
    assert r.status_code == status
    if status == 409:
        assert {c["name"] for c in r.json()["detail"]["candidates"]} >= {f"{word} Retail", f"{word} Energy"}
    assert client.post(f"{BASE}/activity", json={"title": "x", "account": name}).status_code == status
    assert (_count(Note), _count(ActionItem)) == before


def test_activity_and_what_is_due_today(made):
    word, ids = made
    today = date.today()
    for title, due, account in (("Send offer", today, ids[0]), ("Old one", today - timedelta(days=2), ids[1]),
                                ("Later", today + timedelta(days=1), ids[0]), ("Dentist", today, ids[2])):
        r = client.post(f"{BASE}/activity", json={"title": f"{title} {word}", "due_date": due.isoformat(), "account_id": account})
        assert r.status_code == 201, r.text
    body = client.get(f"{BASE}/today").json()
    mine = {i["title"]: i["overdue"] for i in body["items"] if word in i["title"]}
    assert mine == {f"Send offer {word}": False, f"Old one {word}": True}
    assert "due today" in body["spoken"] and "overdue" in body["spoken"] and "Dentist" not in body["spoken"]


def test_accounts_to_choose_from(made):
    word, ids = made
    assert [a["id"] for a in client.get(f"{BASE}/accounts", params={"q": f"{word} Energy"}).json()] == [ids[1]]
    assert {a["id"] for a in client.get(f"{BASE}/accounts").json()} >= set(ids)


def test_the_note_limit_is_passed_on(made, monkeypatch):
    from app import sponsor

    monkeypatch.delenv("BUBLEX_SPONSOR_TOKEN", raising=False)
    monkeypatch.setattr(sponsor, "FREE_NOTE_LIMIT", 0)
    before = _count(Note)
    r = client.post(f"{BASE}/note", json={"text": "x", "account_id": made[1][0]})
    assert r.status_code == 402 and r.json()["error"] == "note_limit" and _count(Note) == before


def test_switched_off_nothing_is_created(made):
    _flag(False)
    before = _count(Note), _count(ActionItem)
    assert client.get(f"{BASE}/accounts").status_code == 403
    assert client.get(f"{BASE}/today").status_code == 403
    assert client.post(f"{BASE}/note", json={"text": "x"}).status_code == 403
    assert client.post(f"{BASE}/activity", json={"title": "x"}).status_code == 403
    assert (_count(Note), _count(ActionItem)) == before
