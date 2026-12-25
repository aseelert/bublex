"""Opportunity pipeline fields: optional keys inside the existing account JSON (no schema change)."""
import json
import os
import sys
import tempfile
from datetime import date, timedelta

_DB_PATH = os.path.join(tempfile.gettempdir(), "opportunity_pipeline.db")
if os.path.exists(_DB_PATH):
    os.remove(_DB_PATH)
os.environ["DATABASE_URL"] = f"sqlite:///{_DB_PATH}"
sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..")))

from fastapi.testclient import TestClient  # noqa: E402

from app.database import SessionLocal, init_db  # noqa: E402
from app.main import app  # noqa: E402
from app.models.account import Account, extract_sf_id  # noqa: E402

init_db()
client = TestClient(app)

LINK = "https://acme.lightning.force.com/lightning/r/Opportunity/006gR000006VfcvQAC/view"


def _account(name):
    return client.post("/api/accounts", json={"name": name}).json()["id"]


def _opp(account_id, title="Deal", **extra):
    body = {"title": title, "link": LINK, "account_id": account_id, **extra}
    response = client.post("/api/opportunities", json=body)
    assert response.status_code == 200, response.text
    return response.json()


def test_extract_sf_id_from_lightning_link():
    assert extract_sf_id(LINK) == "006gR000006VfcvQAC"
    assert extract_sf_id("https://example.com/x") is None
    assert extract_sf_id(None) is None


def test_legacy_entry_without_pipeline_keys_reads_with_defaults():
    from app.migrations.scripts import m0011_opportunities_table

    account_id = _account("Legacy")
    note_id = client.post(f"/api/accounts/{account_id}/notes", json={"title": "Legacy note", "content": "x"}).json()["id"]
    with SessionLocal() as db:
        account = db.query(Account).get(account_id)
        account._salesforce_opportunities = json.dumps([{"title": "Old", "link": LINK, "note_ids": [note_id]}])
        db.commit()
    from app.database import engine
    with engine.begin() as conn:  # the JSON entry is copied into the table by migration 0011
        m0011_opportunities_table.up(conn)
    data = client.get("/api/opportunities", params={"account_id": account_id}).json()
    assert len(data) == 1
    assert data[0]["stage"] is None and data[0]["amount"] is None and data[0]["last_checked"] is None
    assert data[0]["sf_id"] == "006gR000006VfcvQAC"
    assert data[0]["note_ids"] == [note_id]


def test_create_update_and_clear_pipeline_fields():
    account_id = _account("Pipeline")
    opp = _opp(account_id, amount=120000, currency="eur", stage="Qualify", last_checked="2026-10-01")
    assert (opp["amount"], opp["currency"], opp["stage"], opp["last_checked"]) == (120000, "EUR", "qualify", "2026-10-01")

    updated = client.put(f"/api/opportunities/{opp['id']}", json={"stage": "closed", "outcome": "won"}).json()
    assert updated["stage"] == "closed" and updated["outcome"] == "won" and updated["amount"] == 120000

    # explicit null clears; omitted keeps
    cleared = client.put(f"/api/opportunities/{opp['id']}", json={"amount": None, "outcome": None}).json()
    assert cleared["amount"] is None and cleared["outcome"] is None and cleared["stage"] == "closed"

    # pipeline data survives an account round trip via the account API
    account = client.get(f"/api/accounts/{account_id}").json()
    assert account["salesforce_opportunities"][0]["stage"] == "closed"


def test_validation_rules():
    account_id = _account("Validation")
    bad_stage = client.post("/api/opportunities", json={"title": "x", "link": LINK, "account_id": account_id, "stage": "bogus"})
    assert bad_stage.status_code == 422
    outcome_open = client.post("/api/opportunities", json={"title": "x", "link": LINK, "account_id": account_id, "stage": "engage", "outcome": "won"})
    assert outcome_open.status_code == 422
    negative = client.post("/api/opportunities", json={"title": "x", "link": LINK, "account_id": account_id, "amount": -5})
    assert negative.status_code == 422
    opp = _opp(account_id, stage="engage")
    assert client.put(f"/api/opportunities/{opp['id']}", json={"outcome": "lost"}).status_code == 422


def test_checked_endpoint_and_get_single():
    account_id = _account("Checked")
    opp = _opp(account_id, stage="design")
    checked = client.post(f"/api/opportunities/{opp['id']}/checked").json()
    assert checked["last_checked"] == date.today().isoformat()
    assert client.get(f"/api/opportunities/{opp['id']}").json()["title"] == "Deal"
    assert client.get(f"/api/opportunities/{account_id}:99").status_code == 404


def test_filters_and_summary():
    account_id = _account("Summary")
    old = (date.today() - timedelta(days=30)).isoformat()
    _opp(account_id, "A", amount=100, currency="EUR", stage="engage", last_checked=old)
    _opp(account_id, "B", amount=300, currency="EUR", stage="propose", last_checked=date.today().isoformat())
    _opp(account_id, "C", amount=50, currency="USD", stage="negotiate")
    _opp(account_id, "D", amount=1000, currency="EUR", stage="closed", outcome="won")
    _opp(account_id, "E", amount=700, currency="EUR", stage="closed", outcome="lost")
    _opp(account_id, "F")  # plain link, no pipeline data

    listed = client.get("/api/opportunities", params={"account_id": account_id, "stage": "closed", "outcome": "won"}).json()
    assert [o["title"] for o in listed] == ["D"]

    stale = client.get("/api/opportunities", params={"account_id": account_id, "stale_days": 14}).json()
    assert sorted(o["title"] for o in stale) == ["A", "C", "F"]  # closed excluded, never-checked counts

    summary = client.get("/api/opportunities/summary", params={"account_id": account_id}).json()
    assert summary["by_stage"]["engage"] == {"count": 1, "amount": {"EUR": 100}}
    assert summary["open"] == {"count": 3, "amount": {"EUR": 400, "USD": 50}}
    assert summary["outcomes"]["won"]["amount"] == {"EUR": 1000}
    assert summary["outcomes"]["lost"]["count"] == 1
    assert summary["untracked"] == 1
    assert summary["stale"] == 2  # A (old) and C (never checked)

    sorted_amount = client.get("/api/opportunities", params={"account_id": account_id, "sort_by": "amount", "sort_direction": "desc"}).json()
    assert sorted_amount[0]["title"] == "D"


def test_a_long_link_is_kept():
    """#270: links to shared documents carry tokens of more than 2,000 characters."""
    link = "https://example.com/doc?token=" + "a" * 5000
    made = _opp(_account("Long Link Retail"), title="Shared plan", link=link)
    assert made["link"] == link
    assert client.post("/api/opportunities", json={"title": "x", "account_id": made["account_id"], "link": "a" * 20_001}).status_code == 422
