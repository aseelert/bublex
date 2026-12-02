"""Account brief: facts without the model, sensitive notes stay out, we owe / they owe, stale pipeline, failure, cache, MCP."""
import os
import sys
import tempfile
from datetime import date, timedelta

_DB_PATH = os.path.join(tempfile.gettempdir(), "bublex_account_brief.db")
if os.path.exists(_DB_PATH):
    os.remove(_DB_PATH)
os.environ["DATABASE_URL"] = f"sqlite:///{_DB_PATH}"
sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..")))

import pytest  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

from app.api import account_brief as brief_api  # noqa: E402
from app.api import mcp as mcp_api  # noqa: E402
from app.database import SessionLocal, init_db  # noqa: E402
from app.main import app  # noqa: E402
from app.models.account import Account  # noqa: E402
from app.services import text_generation  # noqa: E402

init_db()
client = TestClient(app)

GOOD = '```json\n{"situation": "Eins. Zwei. Drei.", "questions": ["a?", "b?", "c?", "d?"], "risks": ["r1", "r2", "r3"]}\n```'


@pytest.fixture(autouse=True)
def _clear():
    brief_api._cache.clear()
    yield


def _setup():
    acc = client.post("/api/accounts", json={"name": "Brief GmbH"}).json()["id"]
    person = client.post("/api/persons", json={"name": "Pat Team"}).json()["id"]
    cust = client.post("/api/customers", json={"name": "Kim Kunde", "title": "CIO"}).json()["id"]
    client.put(f"/api/accounts/{acc}", json={"assigned_person_ids": [person], "assigned_customer_ids": [cust]})
    from app.models.note import Note  # notes go straight into the DB: the API would queue embedding jobs
    db = SessionLocal()
    try:
        for t, c, sens in (("Sichtbar", "Wir haben mit dem Kunden und die Lösung besprochen, nicht ist das", False), ("Geheim", "TOPSECRETBODY", True)):
            db.add(Note(account_id=acc, title=t, content=c, is_sensitive=sens))
        db.commit()
    finally:
        db.close()
    ours = client.post("/api/action-items", json={"account_id": acc, "title": "Angebot senden", "person_ids": [person]}).json()["id"]
    theirs = client.post("/api/action-items", json={"account_id": acc, "title": "Zugang liefern", "customer_ids": [cust],
                                                    "due_date": (date.today() - timedelta(days=2)).isoformat()}).json()["id"]
    opp = client.post("/api/opportunities", json={"account_id": acc, "title": "Deal", "link": "https://x.example/1", "stage": "propose",
                                                  "amount": 1000, "currency": "EUR"})
    assert opp.status_code in (200, 201), opp.text
    return acc, ours, theirs


def _account(acc):
    db = SessionLocal()
    return db, db.query(Account).filter(Account.id == acc).first()


def test_facts_split_and_sensitive_excluded():
    acc, ours, theirs = _setup()
    db, account = _account(acc)
    try:
        out = brief_api.build_brief(db, account, generate=lambda p: GOOD)
    finally:
        db.close()
    f = out["facts"]
    assert [n["title"] for n in f["last_notes"]] == ["Sichtbar"]
    assert "TOPSECRETBODY" not in str(out)
    assert [r["id"] for r in f["activities"]["we_owe"]] == [ours]
    assert [r["id"] for r in f["activities"]["they_owe"]] == [theirs] and f["activities"]["overdue"] == 1
    assert f["pipeline"]["open"][0]["stale"] is True and len(f["pipeline"]["stale"]) == 1
    assert f["people"]["customers"] == [{"name": "Kim Kunde", "title": "CIO"}]
    assert f["language"] == "German"
    assert out["text"]["situation"].startswith("Eins") and len(out["text"]["questions"]) == 3 and out["error"] is None


def test_model_failure_keeps_facts_and_is_not_cached():
    acc, *_ = _setup()
    db, account = _account(acc)
    try:
        def boom(prompt):
            raise RuntimeError("ollama down")
        out = brief_api.build_brief(db, account, generate=boom)
        assert out["text"] is None and "ollama down" in out["error"] and out["facts"]["last_notes"]
        again = brief_api.build_brief(db, account, generate=lambda p: GOOD)
        assert again["text"] is not None and again["cached"] is False
    finally:
        db.close()


def test_prompt_has_no_sensitive_text_and_cache_and_refresh():
    acc, *_ = _setup()
    db, account = _account(acc)
    calls = []
    try:
        def gen(prompt):
            calls.append(prompt)
            return GOOD
        brief_api.build_brief(db, account, generate=gen, now=1000.0)
        hit = brief_api.build_brief(db, account, generate=gen, now=1000.0 + 60)
        assert hit["cached"] is True and len(calls) == 1 and "TOPSECRETBODY" not in calls[0] and "German" in calls[0]
        brief_api.build_brief(db, account, refresh=True, generate=gen, now=1100.0)
        assert len(calls) == 2
        brief_api.build_brief(db, account, generate=gen, now=1100.0 + 31 * 60)
        assert len(calls) == 3
    finally:
        db.close()


def test_endpoint_404_and_unparsable_answer(monkeypatch):
    assert client.post("/api/accounts/99999/brief").status_code == 404
    acc, *_ = _setup()
    monkeypatch.setattr(brief_api, "_default_generate", lambda p: "no json here")
    body = client.post(f"/api/accounts/{acc}/brief?refresh=1").json()
    assert body["text"] is None and body["error"] and body["facts"]["activities"]


def test_feature_registered_and_mcp_tool(monkeypatch):
    assert text_generation.FEATURES["account_brief"]["label"] == "Account brief"
    assert any(f["id"] == "account_brief" for f in client.get("/api/ai-settings/feature-models").json()["features"])
    assert "bublex_get_meeting_brief" in {t["name"] for t in mcp_api.TOOLS}
    acc, *_ = _setup()
    monkeypatch.setattr(brief_api, "_default_generate", lambda p: GOOD)
    db = SessionLocal()
    try:
        out = mcp_api.TOOL_HANDLERS["bublex_get_meeting_brief"](db, {"account_id": acc, "refresh": True})
        assert out["text"]["risks"] == ["r1", "r2", "r3"]
        with pytest.raises(ValueError):
            mcp_api.TOOL_HANDLERS["bublex_get_meeting_brief"](db, {"account_id": 99999})
    finally:
        db.close()
