import os
import sys
import tempfile
from datetime import date, timedelta

_DB_PATH = os.path.join(tempfile.gettempdir(), "bublex_promises.db")
if os.path.exists(_DB_PATH):
    os.remove(_DB_PATH)
os.environ["DATABASE_URL"] = f"sqlite:///{_DB_PATH}"
sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..")))

from fastapi.testclient import TestClient  # noqa: E402

import app.api.notes as notes_api  # noqa: E402
from app.database import init_db  # noqa: E402
from app.main import app  # noqa: E402
from app.services import promises  # noqa: E402

init_db()
notes_api._upsert_note_embedding = lambda *args, **kwargs: None
client = TestClient(app)

NOTE_DATE = "2026-12-01"  # a Tuesday
CONTENT = """# Kickoff

Wir haben das Projekt besprochen.

## Nächste Schritte
- Angebot an die Geschäftsleitung schicken bis Freitag
- Termin für Workshop finden

- [ ] **Pat Owner**: Architektur-Entwurf senden bis 15.12.
- [ ] **Chris Customer**: Zugang zum Testsystem einrichten
- [x] **Pat Owner**: Erledigtes Ding
"""


class Fake:
    reply = "[]"


def _fake_model(monkeypatch, reply):
    monkeypatch.setattr(promises, "complete", lambda prompt, feature: reply if not isinstance(reply, Exception) else (_ for _ in ()).throw(reply))


def _setup(content=CONTENT, sensitive=False):
    account = client.post("/api/accounts", json={"name": "Acme"}).json()
    person = client.post("/api/persons", json={"name": "Pat Owner", "account_ids": [account["id"]]}).json()
    customer = client.post("/api/customers", json={"name": "Chris Customer", "account_ids": [account["id"]]}).json()
    client.put(f"/api/persons/{person['id']}/accounts", json=[account["id"]])
    client.put(f"/api/customers/{customer['id']}/accounts", json=[account["id"]])
    note = client.post(
        f"/api/accounts/{account['id']}/notes",
        json={"title": "Kickoff", "content": content, "due_date": NOTE_DATE, "tags": [], "is_sensitive": sensitive},
    ).json()
    return account, person, customer, note


def test_resolve_due_date_german_and_english():
    base = date(2026, 12, 1)  # Tuesday
    assert promises.resolve_due_date("bis Freitag", base) == date(2026, 12, 4)
    assert promises.resolve_due_date("by Monday", base) == date(2026, 12, 7)
    assert promises.resolve_due_date("bis 15.12.", base) == date(2026, 12, 15)
    assert promises.resolve_due_date("am 3.1.", base) == date(2027, 1, 3)
    assert promises.resolve_due_date("morgen", base) == date(2026, 12, 2)
    assert promises.resolve_due_date("2026-12-24", base) == date(2026, 12, 24)
    assert promises.resolve_due_date("nichts", base) is None


def test_deterministic_parsing_without_model(monkeypatch):
    account, person, customer, note = _setup()
    data = client.post(f"/api/ai/notes/{note['id']}/promises", json={"use_model": False}).json()
    by_text = {p["text"]: p for p in data["promises"]}
    assert data["ai_used"] is False
    assert len(data["promises"]) == 4  # the ticked box is skipped
    pat = by_text["Architektur-Entwurf senden bis 15.12."]
    assert pat["owner_side"] == "ours" and pat["person_id"] == person["id"] and pat["due_date"] == "2026-12-15"
    chris = by_text["Zugang zum Testsystem einrichten"]
    assert chris["owner_side"] == "customer" and chris["customer_id"] == customer["id"]
    assert by_text["Angebot an die Geschäftsleitung schicken bis Freitag"]["due_date"] == "2026-12-04"
    assert client.get("/api/action-items", params={"account_id": account["id"]}).json() == []


def test_model_merge_dedupe_and_existing_activity(monkeypatch):
    account, person, customer, note = _setup()
    # due dates in the future: a date in the past is dropped (the test used fixed December dates that are now past)
    later, soon = (date.today() + timedelta(days=20)).isoformat(), (date.today() + timedelta(days=10)).isoformat()
    reply = (
        'Hier:\n[{"text": "Architektur-Entwurf senden", "owner_side": "ours", "owner_name": "Pat Owner", "due_date": "' + later + '", "source_quote": "x"},'
        '{"text": "Preisliste nachreichen", "owner_side": "customer", "owner_name": "Chris", "due_date": "' + soon + '", "source_quote": "schickt Preise"},'
        '{"text": "Termin fuer Workshop finden", "owner_side": "ours", "owner_name": null, "due_date": null, "source_quote": "y"}]'
    )
    _fake_model(monkeypatch, reply)
    client.post("/api/action-items", json={
        "account_id": account["id"], "title": "Zugang zum Testsystem einrichten", "note_ids": [note["id"]],
    })
    data = client.post(f"/api/ai/notes/{note['id']}/promises", json={}).json()
    texts = [p["text"] for p in data["promises"]]
    assert data["ai_used"] is True
    assert data["already_tracked"] == 1
    assert "Zugang zum Testsystem einrichten" not in texts
    assert sum("Architektur" in t for t in texts) == 1  # deduped against the checkbox
    assert sum("Workshop" in t for t in texts) == 1
    price = next(p for p in data["promises"] if p["text"] == "Preisliste nachreichen")
    assert price["owner_side"] == "customer" and price["customer_id"] == customer["id"] and price["due_date"] == soon


def test_model_failure_keeps_deterministic_result(monkeypatch):
    _, _, _, note = _setup()
    _fake_model(monkeypatch, RuntimeError("down"))
    data = client.post(f"/api/ai/notes/{note['id']}/promises", json={}).json()
    assert data["ai_used"] is False and data["ai_error"] and len(data["promises"]) == 4


def test_sensitive_and_missing_and_flag(monkeypatch):
    _, _, _, note = _setup(sensitive=True)
    assert client.post(f"/api/ai/notes/{note['id']}/promises", json={}).status_code == 403
    assert client.post("/api/ai/notes/99999/promises", json={}).status_code == 404

    _, _, _, ok = _setup()
    from app.database import SessionLocal
    from app.features import set_enabled

    db = SessionLocal()
    try:
        set_enabled(db, "promises_tracker", False)
        db.commit()
        assert client.post(f"/api/ai/notes/{ok['id']}/promises", json={}).status_code == 403
        set_enabled(db, "promises_tracker", True)
        db.commit()
    finally:
        db.close()


def test_mcp_tool_returns_suggestions_and_refuses_sensitive(monkeypatch):
    _, _, _, note = _setup()
    _fake_model(monkeypatch, "[]")

    def call(args):
        return client.post("/mcp", json={"jsonrpc": "2.0", "id": 1, "method": "tools/call",
                                         "params": {"name": "bublex_find_note_promises", "arguments": args}}).json()

    result = call({"note_id": note["id"], "use_model": False})["result"]["structuredContent"]
    assert result["count"] == 4 and result["promises"][0]["owner_side"] in ("ours", "customer")
    _, _, _, sensitive = _setup(sensitive=True)
    assert call({"note_id": sensitive["id"]})["result"]["isError"] is True
