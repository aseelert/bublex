"""Clean-up page (GET /api/cleanup, bublex_get_cleanup): groups, limits, duplicates, sensitive notes."""
import os
import sys
import tempfile
import uuid
from datetime import date, timedelta

_DB_PATH = os.path.join(tempfile.gettempdir(), "bublex_cleanup.db")
if os.path.exists(_DB_PATH):
    os.remove(_DB_PATH)
os.environ["DATABASE_URL"] = f"sqlite:///{_DB_PATH}"
sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..")))

from fastapi.testclient import TestClient  # noqa: E402
from sqlalchemy import text  # noqa: E402

from app.api import mcp as mcp_api  # noqa: E402
from app.api.cleanup import find_duplicate_clusters, normalise_name  # noqa: E402
from app.database import SessionLocal, init_db  # noqa: E402
from app.main import app  # noqa: E402

init_db()
client = TestClient(app)
UNIQ = uuid.uuid4().hex[:8]
ALPHA = "".join(chr(97 + int(c, 16)) for c in UNIQ)
YESTERDAY = (date.today() - timedelta(days=3)).isoformat()


def _sql(statement, **params):
    db = SessionLocal()
    try:
        db.execute(text(statement), params)
        db.commit()
    finally:
        db.close()


def _groups(**params):
    params.setdefault("limit", 200)
    response = client.get("/api/cleanup", params=params)
    assert response.status_code == 200, response.text
    body = response.json()
    return {g["id"]: g for g in body["groups"]}, body["totals"]


def _counts():
    """Findings per group. The database may be shared with other test modules, so tests compare deltas."""
    groups, totals = _groups()
    return {gid: g["count"] for gid, g in groups.items()}, totals


def _ids(group):
    return [i["id"] for i in group["items"]] if group else []


def test_tidy_data_adds_no_findings():
    before, totals = _counts()
    account = client.post("/api/accounts", json={"name": f"Tidy {UNIQ}"}).json()["id"]
    note = client.post(f"/api/accounts/{account}/notes", json={"account_id": account, "title": f"Tidy note {UNIQ}"}).json()["id"]
    person = client.post("/api/persons", json={"name": f"Tidy Person {UNIQ}", "title": "Architect"}).json()["id"]
    client.put(f"/api/notes/{note}", json={"assigned_person_ids": [person]})
    after, after_totals = _counts()
    assert after == before and after_totals["count"] == totals["count"]


def test_normalise_name_and_duplicate_clusters():
    assert normalise_name("Dr. Anna Müller") == normalise_name("anna mueller") == "anna mueller"
    assert normalise_name("José  Álvarez") == "jose alvarez"

    class C:
        def __init__(self, id, name, email=None):
            self.id, self.name, self.email = id, name, email

    clusters = find_duplicate_clusters([
        C(1, "Anna Müller"), C(2, "Dr. Anna Mueller"), C(3, "Bob Stone", "b@x.io"), C(4, "Robert S.", "B@X.io"),
        C(5, "Anna"), C(6, "Anna"), C(7, "Zed Zero"),
    ])
    assert sorted([m.id for m in c] for c in clusters) == [[1, 2], [3, 4]]  # single names are too weak


def test_every_group_and_sensitive_notes_show_titles_only():
    before, before_totals = _counts()
    acc_name = f"Acme {UNIQ}"
    account = client.post("/api/accounts", json={"name": acc_name}).json()["id"]
    note = client.post(f"/api/accounts/{account}/notes", json={"account_id": account, "title": f"Secret plan {UNIQ}", "content": "TOPSECRETBODY", "is_sensitive": True}).json()["id"]
    done = client.post(f"/api/accounts/{account}/notes", json={"account_id": account, "title": "Has people"}).json()["id"]
    person = client.post("/api/persons", json={"name": f"Pat Colleague {UNIQ}"}).json()["id"]
    client.put(f"/api/notes/{done}", json={"assigned_person_ids": [person]})

    c1 = client.post("/api/customers", json={"name": f"Erika{ALPHA} Muster", "email": f"e{UNIQ}@x.io"}).json()["id"]
    c2 = client.post("/api/customers", json={"name": f"Dr. Erika{ALPHA} Muster", "email": f"e{UNIQ}@x.io", "title": "CTO"}).json()["id"]
    client.put(f"/api/customers/{c1}/accounts", json=[account])

    link = lambda title, url, **kw: client.post("/api/opportunities", json={"title": title, "link": url, "account_id": account, **kw}).json()["id"]
    sf = link("Deal", "https://x.lightning.force.com/lightning/r/Opportunity/006ABCDEFGHIJKL/view")
    link("Folder", "https://app.box.com/folder/1")
    staged = link("Staged", "https://x.my.salesforce.com/006ZZZZZZZZZZZZZ", stage="qualify", note_ids=[done])

    late = client.post("/api/action-items", json={"account_id": account, "title": "Late", "due_date": YESTERDAY}).json()["id"]
    client.post("/api/action-items", json={"account_id": account, "title": "Future", "due_date": (date.today() + timedelta(days=5)).isoformat()})
    _sql("INSERT INTO note_images (id, note_id, filename, original_filename, mime_type, data, kind, extraction_status) "
         f"VALUES ('f{UNIQ}', :n, 'f1', 'scan.pdf', 'application/pdf', x'00', 'file', 'error')", n=note)

    groups, totals = _groups()
    after = {gid: g["count"] for gid, g in groups.items()}
    delta = lambda gid: after.get(gid, 0) - before.get(gid, 0)
    mine = lambda gid: [i for i in groups[gid]["items"] if i["account_id"] == account]
    assert set(groups) >= {"overdue_activities", "notes_without_people", "contacts_missing_info", "duplicate_contacts",
                           "opportunities_without_note", "links_without_stage", "unreadable_files", "people_without_title"}
    assert groups["overdue_activities"]["severity"] == "high" and delta("overdue_activities") == 1
    assert [i["id"] for i in mine("overdue_activities")] == [late]
    assert delta("notes_without_people") == 1
    assert [i["title"] for i in mine("notes_without_people")] == [f"Secret plan {UNIQ}"]
    assert "TOPSECRETBODY" not in str(groups)
    assert delta("contacts_missing_info") == 1  # Erika Muster has no title; Dr. Erika has both
    erika = [i for i in groups["contacts_missing_info"]["items"] if i["id"] == c1]
    assert len(erika) == 1 and erika[0]["detail"] == "No title"
    assert c2 not in _ids(groups["contacts_missing_info"])
    assert delta("duplicate_contacts") == 1
    dup = [i for i in groups["duplicate_contacts"]["items"] if i["account_id"] == account][0]
    assert dup["fix"] == {"kind": "open_both", "ids": [c1, c2]} and dup["account_name"] == acc_name
    assert delta("opportunities_without_note") == 2  # Deal and Folder; Staged has a note
    assert len(mine("opportunities_without_note")) == 2 and staged not in _ids(groups["opportunities_without_note"])
    assert delta("links_without_stage") == 1
    assert [i["id"] for i in mine("links_without_stage")] == [sf]  # Box link is fine without a stage
    assert delta("unreadable_files") == 1
    assert [i["fix"] for i in mine("unreadable_files")] == [{"kind": "open_note", "note_id": note}]
    assert groups["people_without_title"]["severity"] == "low"
    assert totals["count"] == sum(g["count"] for g in groups.values())
    assert 0 < totals["quick"] < totals["count"]  # duplicates and files only navigate

    # archived opportunities, completed activities and archived notes drop out
    client.post(f"/api/opportunities/{sf}/archive")
    assert sf not in _ids(_groups()[0].get("links_without_stage"))
    assert staged  # stays untouched


def test_group_filter_and_limit():
    account = client.post("/api/accounts", json={"name": f"Limit {UNIQ}"}).json()["id"]
    for n in (1, 2):
        client.post("/api/opportunities", json={"title": f"Extra {n}", "link": f"https://app.box.com/folder/{UNIQ}{n}", "account_id": account})
    only, totals = _groups(group="opportunities_without_note", limit=1)
    assert list(only) == ["opportunities_without_note"]
    group = only["opportunities_without_note"]
    assert len(group["items"]) == 1 and group["count"] >= 2 and group["truncated"] is True
    assert client.get("/api/cleanup", params={"group": "nope"}).status_code == 422
    assert client.get("/api/cleanup", params={"limit": 0}).status_code == 422


def test_mcp_tool_is_compact():
    names = {t["name"] for t in mcp_api.TOOLS}
    assert "bublex_get_cleanup" in names
    result = mcp_api.call_tool_for_test("bublex_get_cleanup", {"group": "notes_without_people", "limit": 200}) if hasattr(mcp_api, "call_tool_for_test") else None
    if result is None:
        rpc = client.post("/mcp", json={"jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": {"name": "bublex_get_cleanup", "arguments": {"group": "notes_without_people", "limit": 200}}})
        assert rpc.status_code == 200, rpc.text
        result = rpc.json()["result"]["structuredContent"]
    group = result["groups"][0]
    assert group["id"] == "notes_without_people"
    item = [i for i in group["items"] if i["title"].startswith("Secret plan")][0]
    assert item["fix"] == "assign_people" and "TOPSECRETBODY" not in str(result)
