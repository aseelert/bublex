"""Since your last visit: counts and items per kind, archived and old rows left out, sensitive title only, MCP tool."""
import os
import sys
import tempfile
from datetime import date, datetime, timedelta, timezone

_DB_PATH = os.path.join(tempfile.gettempdir(), "bublex_account_changes.db")
if os.path.exists(_DB_PATH):
    os.remove(_DB_PATH)
os.environ["DATABASE_URL"] = f"sqlite:///{_DB_PATH}"
sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..")))

import pytest  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

from app.api import mcp as mcp_api  # noqa: E402
from app.database import SessionLocal, init_db  # noqa: E402
from app.main import app  # noqa: E402
from app.models.action_item import ActionItem, ActionItemStatus  # noqa: E402
from app.models.note import Note  # noqa: E402
from app.models.note_image import NoteImage  # noqa: E402
from app.models.opportunity import Opportunity  # noqa: E402

init_db()
client = TestClient(app)

NOW = datetime.utcnow()
OLD = NOW - timedelta(days=30)
SINCE = NOW - timedelta(days=5)
RECENT = NOW - timedelta(days=1)


@pytest.fixture(scope="module")
def acc():
    account_id = client.post("/api/accounts", json={"name": "Changes GmbH"}).json()["id"]
    with SessionLocal() as db:
        def note(title, created, updated, **kw):
            n = Note(title=title, content="geheim" if kw.get("is_sensitive") else "x", account_id=account_id,
                     created_at=created, updated_at=updated, **kw)
            db.add(n)
            db.flush()
            return n
        note("Neue Notiz", RECENT, RECENT)
        note("Geheime Notiz", RECENT, RECENT, is_sensitive=True)
        note("Alte Notiz bearbeitet", OLD, RECENT)
        note("Alte Notiz", OLD, OLD)
        note("Archiviert", RECENT, RECENT, is_archived=True)
        with_file = note("Mit Datei", OLD, OLD)
        db.add(NoteImage(note_id=with_file.id, filename="abc", original_filename="angebot.pdf", mime_type="application/pdf",
                         data=b"x", kind="file", created_at=RECENT))
        db.add(ActionItem(account_id=account_id, title="Neu angelegt", status=ActionItemStatus.OPEN, created_at=RECENT, updated_at=RECENT))
        db.add(ActionItem(account_id=account_id, title="Erledigt", status=ActionItemStatus.COMPLETED, created_at=OLD,
                          updated_at=RECENT, completed_at=RECENT))
        db.add(ActionItem(account_id=account_id, title="Jetzt ueberfaellig", status=ActionItemStatus.OPEN, created_at=OLD,
                          updated_at=OLD, due_date=date.today() - timedelta(days=2)))
        db.add(ActionItem(account_id=account_id, title="Lange ueberfaellig", status=ActionItemStatus.OPEN, created_at=OLD,
                          updated_at=OLD, due_date=date.today() - timedelta(days=20)))
        db.add(Opportunity(account_id=account_id, title="Neue Chance", link="https://x/1", created_at=RECENT, updated_at=RECENT))
        db.add(Opportunity(account_id=account_id, title="Geaendert", link="https://x/2", stage="Negotiate", amount=50000,
                           currency="EUR", created_at=OLD, updated_at=RECENT))
        db.add(Opportunity(account_id=account_id, title="Unveraendert", link="https://x/3", created_at=OLD, updated_at=OLD))
        db.commit()
    return account_id


def _get(acc, **params):
    params.setdefault("since", SINCE.isoformat())
    return client.get(f"/api/accounts/{acc}/changes", params=params)


def test_counts_and_items(acc):
    body = _get(acc).json()
    assert body["counts"] == {"notes_new": 2, "notes_updated": 1, "activities_created": 1, "activities_completed": 1,
                              "activities_overdue": 1, "opportunities_new": 1, "opportunities_changed": 1, "files_new": 1}
    titles = {i["title"] for i in body["items"]}
    assert {"Neue Notiz", "Alte Notiz bearbeitet", "Jetzt ueberfaellig", "Geaendert", "angebot.pdf"} <= titles
    assert not titles & {"Archiviert", "Alte Notiz", "Lange ueberfaellig", "Unveraendert"}
    dates = [i["date"] for i in body["items"]]
    assert dates == sorted(dates, reverse=True)
    changed = next(i for i in body["items"] if i["title"] == "Geaendert")
    assert "Negotiate" in changed["detail"] and "50.000" in changed["detail"]


def test_limit_and_since_in_the_future(acc):
    body = _get(acc, limit=2).json()
    assert len(body["items"]) == 2 and body["total"] == 9
    empty = _get(acc, since=(NOW + timedelta(days=1)).isoformat()).json()
    assert empty["items"] == [] and sum(empty["counts"].values()) == 0


def test_sensitive_note_has_title_only(acc):
    item = next(i for i in _get(acc).json()["items"] if i["title"] == "Geheime Notiz")
    assert item["detail"] is None and "geheim" not in str(item)


def test_errors(acc):
    assert _get(acc, since="gestern").status_code == 422
    assert client.get("/api/accounts/99999/changes", params={"since": SINCE.isoformat()}).status_code == 404


def test_timezone_offset_is_converted(acc):
    aware = (SINCE.replace(tzinfo=timezone.utc)).isoformat().replace("+00:00", "Z")
    assert _get(acc, since=aware).json()["counts"]["notes_new"] == 2


def test_mcp_tool(acc):
    assert "bublex_get_account_changes" in {t["name"] for t in mcp_api.TOOLS}
    with SessionLocal() as db:
        out = mcp_api.TOOL_HANDLERS["bublex_get_account_changes"](db, {"account_id": acc, "days": 5})
        assert out["counts"]["notes_new"] == 2
        with pytest.raises(ValueError):
            mcp_api.TOOL_HANDLERS["bublex_get_account_changes"](db, {"account_id": 99999, "days": 5})
