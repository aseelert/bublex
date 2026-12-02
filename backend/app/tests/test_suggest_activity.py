import os
import sys
import tempfile
from datetime import date, timedelta

_DB_PATH = os.path.join(tempfile.gettempdir(), "suggest_activity.db")
if os.path.exists(_DB_PATH):
    os.remove(_DB_PATH)
os.environ["DATABASE_URL"] = f"sqlite:///{_DB_PATH}"
sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..")))

from fastapi.testclient import TestClient  # noqa: E402

import app.api.ai as ai_api  # noqa: E402
import app.api.notes as notes_api  # noqa: E402
from app.database import init_db  # noqa: E402
from app.main import app  # noqa: E402

init_db()
notes_api._upsert_note_embedding = lambda *args, **kwargs: None
client = TestClient(app)


class FakeOllama:
    model = "fake-model"
    reply = ""

    def chat(self, prompt, context=None):
        if isinstance(self.reply, Exception):
            raise self.reply
        return self.reply


def _setup_note(due=None):
    account = client.post("/api/accounts", json={"name": "Acme"}).json()
    person = client.post("/api/persons", json={"name": "Pat Owner"}).json()
    customer = client.post("/api/customers", json={"name": "Chris Customer"}).json()
    body = {
        "title": "Kickoff call",
        "content": "Agreed to send the architecture draft to Chris.",
        "assigned_person_ids": [person["id"]],
        "customer_ids": [customer["id"]],
        "tags": [],
    }
    if due:
        body["due_date"] = due
    note = client.post(f"/api/accounts/{account['id']}/notes", json=body).json()
    return account, person, customer, note


def test_ai_draft_is_prefilled_and_not_saved(monkeypatch):
    account, person, customer, note = _setup_note()
    future = (date.today() + timedelta(days=5)).isoformat()
    fake = FakeOllama()
    fake.reply = f'Sure!\n```json\n{{"title": "Send architecture draft", "description": "Share the draft with Chris.", "due_date": "{future}"}}\n```'
    monkeypatch.setattr(ai_api, "OllamaService", lambda: fake)
    monkeypatch.setattr("app.services.text_generation.OllamaService", lambda: fake)

    draft = client.post("/api/ai/suggest-activity", json={"note_id": note["id"]}).json()

    assert draft["title"] == "Send architecture draft"
    assert draft["due_date"] == future
    assert draft["account_id"] == account["id"]
    assert draft["assigned_person_ids"] == [person["id"]]
    assert draft["customer_ids"] == [customer["id"]]
    assert draft["note_ids"] == [note["id"]]
    assert draft["ai_generated"] is True
    assert client.get("/api/action-items", params={"account_id": account["id"]}).json() == []


def test_past_or_malformed_due_dates_are_dropped(monkeypatch):
    _, _, _, note = _setup_note()
    fake = FakeOllama()
    fake.reply = '{"title": "Do it", "description": "x", "due_date": "2001-01-01"}'
    monkeypatch.setattr(ai_api, "OllamaService", lambda: fake)
    monkeypatch.setattr("app.services.text_generation.OllamaService", lambda: fake)
    assert client.post("/api/ai/suggest-activity", json={"note_id": note["id"]}).json()["due_date"] is None

    fake.reply = '{"title": "Do it", "due_date": "next friday"}'
    assert client.post("/api/ai/suggest-activity", json={"note_id": note["id"]}).json()["due_date"] is None


def test_falls_back_to_plain_draft_when_model_fails(monkeypatch):
    future = (date.today() + timedelta(days=3)).isoformat()
    _, _, _, note = _setup_note(due=future)
    fake = FakeOllama()
    fake.reply = RuntimeError("ollama down")
    monkeypatch.setattr(ai_api, "OllamaService", lambda: fake)
    monkeypatch.setattr("app.services.text_generation.OllamaService", lambda: fake)

    draft = client.post("/api/ai/suggest-activity", json={"note_id": note["id"]}).json()

    assert draft["title"] == "Follow up: Kickoff call"
    assert draft["ai_generated"] is False
    assert draft["due_date"] == future  # inferred from the note's own date
    assert draft["description"].startswith("Agreed to send")

    fake.reply = "not json at all"
    assert client.post("/api/ai/suggest-activity", json={"note_id": note["id"]}).json()["ai_generated"] is False


def test_unknown_note_is_404():
    assert client.post("/api/ai/suggest-activity", json={"note_id": 9999}).status_code == 404
