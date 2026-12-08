"""Timeline: union order, sensitive redaction, filters, keyset pagination, customer/person views, MCP tool."""
import os
import sys
import tempfile
from datetime import date, datetime, timedelta

_DB_PATH = os.path.join(tempfile.gettempdir(), "bublex_account_timeline.db")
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
from app.models.customer import note_customers  # noqa: E402
from app.models.linkedin import LinkedInOutreach  # noqa: E402
from app.models.note import Note, NoteAssignment  # noqa: E402
from app.models.note_image import NoteImage  # noqa: E402
from app.models.opportunity import Opportunity  # noqa: E402

init_db()
client = TestClient(app)
NOW = datetime.utcnow()
MARKER = "TOPSECRETMARKER"


def d(days):
    return NOW - timedelta(days=days)


@pytest.fixture(scope="module")
def ids():
    account_id = client.post("/api/accounts", json={"name": "Timeline GmbH"}).json()["id"]
    customer_id = client.post("/api/customers", json={"name": "Kim Customer"}).json()["id"]
    person_id = client.post("/api/persons", json={"name": "Pat Person"}).json()["id"]
    with SessionLocal() as db:
        def note(title, days, **kw):
            n = Note(title=title, content=MARKER if kw.get("is_sensitive") else "x", account_id=account_id,
                     created_at=d(days), updated_at=d(days), **kw)
            db.add(n)
            db.flush()
            return n
        n1 = note("Kickoff", 10, meeting_type="customer")
        n2 = note("Geheim", 9, is_sensitive=True)
        note("Mail", 8, meeting_type="email")
        note("Archiviert", 7, is_archived=True)
        db.add(NoteImage(note_id=n2.id, filename="g1", original_filename=f"{MARKER}.pdf", mime_type="application/pdf",
                         data=b"x", kind="file", created_at=d(6)))
        db.add(NoteImage(note_id=n1.id, filename="f1", original_filename="angebot.pdf", mime_type="application/pdf",
                         data=b"x", kind="file", created_at=d(5)))
        db.add(ActionItem(account_id=account_id, title="Aufgabe", status=ActionItemStatus.COMPLETED, created_at=d(4),
                          updated_at=d(2), completed_at=d(2), due_date=date.today() - timedelta(days=3)))
        db.add(Opportunity(account_id=account_id, title="Deal", link="https://x/1", stage="Negotiate", amount=50000,
                           currency="EUR", created_at=d(3), updated_at=d(1), last_checked=date.today()))
        db.add(LinkedInOutreach(account_id=account_id, recipient_name="Kim", message="Hallo Kim", created_at=d(0.5)))
        db.execute(note_customers.insert().values(note_id=n1.id, customer_id=customer_id))
        db.add(NoteAssignment(note_id=n1.id, person_id=person_id))
        db.commit()
    return account_id, customer_id, person_id


def _get(kind, subject, **params):
    return client.get(f"/api/{kind}/{subject}/timeline", params=params)


def test_union_is_newest_first_and_complete(ids):
    body = _get("accounts", ids[0], limit=200).json()
    dates = [i["date"] for i in body["items"]]
    assert dates == sorted(dates, reverse=True)
    assert body["total"] == len(body["items"]) and not body["has_more"] and body["next_cursor"] is None
    kinds = {i["type"] for i in body["items"]}
    assert kinds == {"note", "email", "activity", "opportunity", "file", "linkedin"}
    titles = {i["title"] for i in body["items"]}
    assert "Archiviert" not in titles and "Kickoff" in titles
    events = {(i["type"], i["event"]) for i in body["items"]}
    assert {("activity", "created"), ("activity", "due"), ("activity", "completed"), ("opportunity", "changed"),
            ("opportunity", "checked")} <= events
    changed = next(i for i in body["items"] if i["event"] == "changed")
    assert "Negotiate" in changed["detail"] and "50.000" in changed["detail"]


def test_sensitive_content_never_appears(ids):
    text = _get("accounts", ids[0], limit=200).text
    assert MARKER not in text
    item = next(i for i in _get("accounts", ids[0], limit=200).json()["items"] if i["title"] == "Geheim")
    assert item["detail"] is None
    with SessionLocal() as db:
        out = mcp_api.TOOL_HANDLERS["bublex_get_account_timeline"](db, {"account_id": ids[0], "limit": 200})
    assert MARKER not in str(out)


def test_filters(ids):
    only = _get("accounts", ids[0], types="note,file", limit=200).json()
    assert {i["type"] for i in only["items"]} == {"note", "file"}
    since = _get("accounts", ids[0], since=d(4.5).isoformat(), limit=200).json()
    assert all(i["date"] >= d(4.5).replace(tzinfo=None).isoformat()[:10] for i in since["items"])
    assert "Kickoff" not in {i["title"] for i in since["items"]}
    assert _get("accounts", ids[0], types="bogus").status_code == 422
    assert _get("accounts", ids[0], since="gestern").status_code == 422
    assert _get("accounts", 99999).status_code == 404


def test_keyset_pagination_walks_everything_once(ids):
    everything = _get("accounts", ids[0], limit=200).json()["items"]
    seen, cursor = [], None
    for _ in range(50):
        params = {"limit": 3}
        if cursor:
            params["cursor"] = cursor
        page = _get("accounts", ids[0], **params).json()
        seen += page["items"]
        assert page["total"] == len(everything)
        cursor = page["next_cursor"]
        if not page["has_more"]:
            assert cursor is None
            break
    assert [i["key"] for i in seen] == [i["key"] for i in everything]
    assert _get("accounts", ids[0], cursor="kaputt").status_code == 422


def test_customer_and_person_views(ids):
    cust = _get("customers", ids[1]).json()
    assert [i["title"] for i in cust["items"]] == ["angebot.pdf", "Kickoff"] and cust["subject"] == {"kind": "customer", "id": ids[1]}
    pers = _get("persons", ids[2]).json()
    assert [i["title"] for i in pers["items"]] == ["angebot.pdf", "Kickoff"]
    assert _get("customers", 99999).status_code == 404 and _get("persons", 99999).status_code == 404


def test_mcp_tool(ids):
    assert "bublex_get_account_timeline" in {t["name"] for t in mcp_api.TOOLS}
    with SessionLocal() as db:
        out = mcp_api.TOOL_HANDLERS["bublex_get_account_timeline"](db, {"account_id": ids[0], "limit": 2, "types": ["note", "email"]})
        assert len(out["items"]) == 2 and out["has_more"] and out["next_cursor"]
        with pytest.raises(ValueError):
            mcp_api.TOOL_HANDLERS["bublex_get_account_timeline"](db, {})
        with pytest.raises(ValueError):
            mcp_api.TOOL_HANDLERS["bublex_get_account_timeline"](db, {"account_id": 99999})
