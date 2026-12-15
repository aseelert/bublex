"""Archive and restore of accounts, people, customers and clusters (migration 0028): hidden from default views,
restore is exact, impact counts, purge-content (archived + typed name + backup first), MCP tools."""
import os
import sys
import tempfile
from datetime import date, timedelta

_DB_PATH = os.path.join(tempfile.gettempdir(), "bublex_archive_restore.db")
if os.path.exists(_DB_PATH):
    os.remove(_DB_PATH)
os.environ["DATABASE_URL"] = f"sqlite:///{_DB_PATH}"
sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..")))

import pytest  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402
from sqlalchemy import text  # noqa: E402

from app.database import SessionLocal, init_db  # noqa: E402
from app.main import app  # noqa: E402
from app.services import archive_service  # noqa: E402

init_db()
client = TestClient(app)
YESTERDAY = (date.today() - timedelta(days=1)).isoformat()
_counter = [0]


def _uniq():
    _counter[0] += 1
    return f"{os.getpid()}-{_counter[0]}"


def _sql(statement, **params):
    db = SessionLocal()
    try:
        db.execute(text(statement), params)
        db.commit()
    finally:
        db.close()


def _scalar(statement, **params):
    db = SessionLocal()
    try:
        return db.execute(text(statement), params).scalar()
    finally:
        db.close()


def _account(name, **extra):
    r = client.post("/api/accounts", json={"name": name, **extra})
    assert r.status_code == 201, r.text
    return r.json()["id"]


def _note(account_id, title, **extra):
    r = client.post(f"/api/accounts/{account_id}/notes", json={"account_id": account_id, "title": title, "content": "body", **extra})
    assert r.status_code in (200, 201), r.text
    return r.json()["id"]


def _activity(account_id, title, due=YESTERDAY, **extra):
    r = client.post("/api/action-items", json={"account_id": account_id, "title": title, "due_date": due, **extra})
    assert r.status_code == 201, r.text
    return r.json()["id"]


def _deal(account_id, title, **extra):
    r = client.post("/api/opportunities", json={"title": title, "link": f"https://x.example/{title}", "account_id": account_id, **extra})
    assert r.status_code in (200, 201), r.text
    return r.json()["id"]


def _visible_deal_ids():
    from app.models.opportunity import Opportunity
    from app.services.archive_filter import exclude_archived_accounts

    db = SessionLocal()
    try:
        return {o.id for o in exclude_archived_accounts(db.query(Opportunity), Opportunity.account_id)}
    finally:
        db.close()


def _ids(path, **params):
    # the test database is shared with other test files: ask for more than the default page of 100
    if path == "/api/accounts":
        params.setdefault("limit", 1000)
    r = client.get(path, params=params)
    assert r.status_code == 200, r.text
    return {row["id"] for row in r.json()}


@pytest.fixture()
def backups(tmp_path, monkeypatch):
    monkeypatch.setattr(archive_service, "_backup_directory", lambda db: str(tmp_path / "backups"))
    return tmp_path / "backups"


def test_archive_hides_an_account_everywhere_and_restore_brings_it_back_exactly():
    tag = _uniq()
    keep = _account(f"Keep {tag}")
    acc = _account(f"Archive me {tag}")
    note = _note(acc, f"Quiet note {tag}")
    act = _activity(acc, f"Overdue {tag}")
    deal = _deal(acc, f"Deal{tag}", stage="qualify")
    keep_act = _activity(keep, f"Keep overdue {tag}")
    before_stats = client.get("/api/statistics/overview").json()
    note_before = client.get(f"/api/notes/{note}").json()

    pipeline = lambda: _visible_deal_ids()  # the shared test DB may hold rows the list schema rejects, so ask the filter directly
    assert acc in _ids("/api/accounts") and act in _ids("/api/action-items") and deal in pipeline()
    titles = {n["title"] for n in client.get("/api/notifications").json()["notifications"]}
    assert f"Overdue {tag}" in titles

    first = client.post(f"/api/accounts/{acc}/archive")
    assert first.status_code == 200 and first.json()["archived_at"]
    stamp = first.json()["archived_at"]
    assert client.post(f"/api/accounts/{acc}/archive").json()["archived_at"] == stamp  # idempotent, keeps the first time

    # hidden from lists, cross-account views, counts and the Today digest
    assert acc not in _ids("/api/accounts") and keep in _ids("/api/accounts")
    assert acc in _ids("/api/accounts", include_archived="true") and acc in _ids("/api/accounts", archived_only="true")
    assert keep not in _ids("/api/accounts", archived_only="true")
    assert act not in _ids("/api/action-items") and keep_act in _ids("/api/action-items")
    assert act in _ids("/api/action-items", include_archived_accounts="true")
    assert act in _ids("/api/action-items", account_id=acc)  # explicit account: still readable
    assert deal not in pipeline()  # the deal left the cross-account pipeline
    assert deal in _ids("/api/opportunities", account_id=acc)
    assert client.get("/api/statistics/overview").json()["total_accounts"] == before_stats["total_accounts"] - 1
    titles = {n["title"] for n in client.get("/api/notifications").json()["notifications"]}
    assert f"Overdue {tag}" not in titles and f"Keep overdue {tag}" in titles
    assert str(acc) not in client.get("/api/accounts/health").json()
    cleanup_items = [i["id"] for g in client.get("/api/cleanup").json()["groups"] for i in g["items"] if i["type"] == "activity"]
    assert act not in cleanup_items and keep_act in cleanup_items
    assert note not in {n["id"] for n in client.get("/api/search", params={"tags": "no-such-tag-xyz"}).json()}
    # direct GET by id keeps working
    got = client.get(f"/api/accounts/{acc}")
    assert got.status_code == 200 and got.json()["archived_at"] == stamp
    assert client.get(f"/api/notes/{note}").status_code == 200
    assert note in _ids(f"/api/accounts/{acc}/notes")

    restored = client.post(f"/api/accounts/{acc}/restore")
    assert restored.status_code == 200 and restored.json()["archived_at"] is None
    assert client.post(f"/api/accounts/{acc}/restore").json()["archived_at"] is None
    assert acc in _ids("/api/accounts") and act in _ids("/api/action-items") and deal in pipeline()
    assert client.get("/api/statistics/overview").json()["total_accounts"] == before_stats["total_accounts"]
    assert client.get(f"/api/notes/{note}").json() == note_before  # nothing was touched while archived
    titles = {n["title"] for n in client.get("/api/notifications").json()["notifications"]}
    assert f"Overdue {tag}" in titles
    assert client.post("/api/accounts/999999/archive").status_code == 404


def test_archived_people_and_customers_leave_the_pickers_but_stay_on_their_notes():
    tag = _uniq()
    acc = _account(f"People {tag}")
    person = client.post("/api/persons", json={"name": f"Pat {tag}", "role_type": "Architect"}).json()["id"]
    customer = client.post("/api/customers", json={"name": f"Cora {tag}"}).json()["id"]
    note = _note(acc, f"Meeting {tag}", assigned_person_ids=[person], customer_ids=[customer])
    client.put(f"/api/accounts/{acc}", json={"assigned_person_ids": [person], "assigned_customer_ids": [customer]})
    assert person in _ids("/api/persons") and customer in _ids("/api/customers")

    p = client.post(f"/api/persons/{person}/archive")
    c = client.post(f"/api/customers/{customer}/archive")
    assert p.status_code == 200 and p.json()["archived_at"] and c.json()["archived_at"]
    assert person not in _ids("/api/persons") and customer not in _ids("/api/customers")
    assert person in _ids("/api/persons", include_archived="true") and person in _ids("/api/persons", archived_only="true")
    assert customer in _ids("/api/customers", archived_only="true")
    assert person not in {x["id"] for x in client.get("/api/persons/main-filter").json()}
    # still attached to the note and to the account team
    shown = client.get(f"/api/notes/{note}").json()
    assert person in [a["id"] for a in shown["assigned_persons"]] and customer in [c["id"] for c in shown["assigned_customers"]]
    team = client.get(f"/api/accounts/{acc}").json()
    assert person in [x["id"] for x in team["assigned_persons"]] and team["assigned_persons"][0]["archived_at"]
    # editing the team with the picker's list (archived hidden) keeps the archived link
    client.put(f"/api/accounts/{acc}", json={"assigned_person_ids": []})
    assert person in [x["id"] for x in client.get(f"/api/accounts/{acc}").json()["assigned_persons"]]
    assert person in {r["id"] for r in client.get("/api/archive").json()["persons"]}

    assert client.post(f"/api/persons/{person}/restore").json()["archived_at"] is None
    assert client.post(f"/api/customers/{customer}/restore").json()["archived_at"] is None
    assert person in _ids("/api/persons") and customer in _ids("/api/customers")


def test_archived_cluster_leaves_lists_and_grouping_until_restored():
    tag = _uniq()
    cluster = client.post("/api/clusters", json={"name": f"Group {tag}"}).json()["id"]
    acc = _account(f"Grouped {tag}", cluster_ids=[cluster])
    assert [c["id"] for c in client.get(f"/api/accounts/{acc}").json()["clusters"]] == [cluster]

    assert client.post(f"/api/clusters/{cluster}/archive").json()["archived_at"]
    assert cluster not in _ids("/api/clusters") and cluster in _ids("/api/clusters", archived_only="true")
    assert client.get(f"/api/accounts/{acc}").json()["clusters"] == []  # ungrouped
    # limit: the shared test database holds more than one page of accounts when the whole suite runs
    listed = next(a for a in client.get("/api/accounts", params={"limit": 1000}).json() if a["id"] == acc)
    assert listed["clusters"] == []
    archived_cluster = next(c for c in client.get("/api/archive").json()["clusters"] if c["id"] == cluster)
    assert acc in {a["id"] for a in archived_cluster["accounts"]}  # membership kept for restore
    client.put(f"/api/accounts/{acc}", json={"name": f"Grouped {tag}", "cluster_ids": []})  # picker sends nothing
    assert client.post(f"/api/clusters/{cluster}/restore").json()["archived_at"] is None
    assert [c["id"] for c in client.get(f"/api/accounts/{acc}").json()["clusters"]] == [cluster]
    assert cluster in _ids("/api/clusters")


def test_impact_counts_what_archive_purge_and_delete_touch():
    tag = _uniq()
    acc = _account(f"Impact {tag}")
    other = _account(f"Other {tag}")
    n1 = _note(acc, f"n1 {tag}")
    _note(acc, f"secret {tag}", is_sensitive=True)
    _activity(acc, f"open {tag}")
    done = _activity(acc, f"done {tag}")
    client.put(f"/api/action-items/{done}", json={"status": "completed"})
    deal = _deal(acc, f"D{tag}")
    foreign = _deal(other, f"F{tag}", note_ids=[n1])
    person = client.post("/api/persons", json={"name": f"P {tag}", "role_type": "Architect"}).json()["id"]
    cust = client.post("/api/customers", json={"name": f"C {tag}"}).json()["id"]
    client.put(f"/api/accounts/{acc}", json={"assigned_person_ids": [person], "assigned_customer_ids": [cust]})
    _sql("INSERT INTO note_images (id, note_id, filename, original_filename, mime_type, data, kind) "
         "VALUES (:i, :n, 'f', 'f.pdf', 'application/pdf', x'00', 'file')", i=f"img{tag}", n=n1)

    impact = client.get(f"/api/accounts/{acc}/impact").json()
    assert impact["account"] == {"id": acc, "name": f"Impact {tag}", "archived_at": None}
    counts = impact["counts"]
    assert counts["notes"] == 2 and counts["notes_sensitive"] == 1
    assert counts["activities"] == 2 and counts["activities_open"] == 1
    assert counts["opportunities"] == 1 and counts["files"] == 1 and counts["team"] == 1 and counts["customers"] == 1
    assert {"note_versions", "linkedin_contacts", "recurring_activities"} <= set(counts)
    assert impact["other_accounts_links"]["notes_linked_to_other_accounts"] == 1
    assert client.get("/api/accounts/999999/impact").status_code == 404
    assert deal and foreign


def test_purge_content_needs_archived_exact_name_and_a_backup_and_only_touches_that_account(backups):
    tag = _uniq()
    name = f"Purge {tag}"
    acc = _account(name)
    other = _account(f"Untouched {tag}")
    person = client.post("/api/persons", json={"name": f"Q {tag}", "role_type": "Architect"}).json()["id"]
    cust = client.post("/api/customers", json={"name": f"K {tag}"}).json()["id"]
    client.put(f"/api/accounts/{acc}", json={"assigned_person_ids": [person], "assigned_customer_ids": [cust]})
    n1 = _note(acc, f"p1 {tag}")
    _note(acc, f"p2 {tag}")
    _activity(acc, f"pa {tag}")
    _deal(acc, f"PD{tag}", note_ids=[n1])
    o_note = _note(other, f"o1 {tag}")
    o_act = _activity(other, f"oa {tag}")
    o_deal = _deal(other, f"OD{tag}", note_ids=[o_note])
    _sql("INSERT INTO note_images (id, note_id, filename, original_filename, mime_type, data, kind) "
         "VALUES (:i, :n, 'f', 'f.pdf', 'application/pdf', x'00', 'file')", i=f"pimg{tag}", n=n1)
    body = {"confirm_name": name}

    r = client.post(f"/api/accounts/{acc}/purge-content", json=body)
    assert r.status_code == 409  # not archived
    client.post(f"/api/accounts/{acc}/archive")
    assert client.post(f"/api/accounts/{acc}/purge-content", json={"confirm_name": name.lower()}).status_code == 422
    assert client.post(f"/api/accounts/{acc}/purge-content", json={"confirm_name": name, "include": ["bogus"]}).status_code == 422
    assert not backups.exists() or not list(backups.iterdir())  # nothing happened yet
    assert client.get(f"/api/accounts/{acc}/impact").json()["counts"]["notes"] == 2

    done = client.post(f"/api/accounts/{acc}/purge-content", json=body)
    assert done.status_code == 200, done.text
    result = done.json()
    assert result["deleted"] == {"notes": 2, "activities": 1, "opportunities": 1, "files": 1}
    assert os.path.isfile(result["backup_path"]) and result["backup_path"].startswith(str(backups))
    assert os.path.getsize(result["backup_path"]) > 0
    counts = client.get(f"/api/accounts/{acc}/impact").json()["counts"]
    assert counts["notes"] == counts["activities"] == counts["opportunities"] == counts["files"] == 0
    assert counts["team"] == 1 and counts["customers"] == 1  # kept
    assert client.get(f"/api/accounts/{acc}").json()["archived_at"]  # still archived
    # another account is untouched
    assert client.get(f"/api/notes/{o_note}").status_code == 200
    assert client.get(f"/api/action-items/{o_act}").status_code == 200
    assert o_deal in _ids("/api/opportunities", account_id=other)
    assert client.get(f"/api/accounts/{other}/impact").json()["counts"]["notes"] == 1
    assert _scalar("SELECT count(*) FROM opportunity_notes WHERE opportunity_id = :d", d=o_deal) == 1


def test_purge_can_be_limited_and_aborts_when_the_backup_fails(backups, monkeypatch):
    tag = _uniq()
    name = f"Partial {tag}"
    acc = _account(name)
    _note(acc, f"x {tag}")
    _activity(acc, f"y {tag}")
    client.post(f"/api/accounts/{acc}/archive")

    def broken(*_a, **_k):
        raise RuntimeError("disk full")

    from app import db_backup
    monkeypatch.setattr(db_backup, "backup_sqlite", broken)
    failed = client.post(f"/api/accounts/{acc}/purge-content", json={"confirm_name": name})
    assert failed.status_code == 500 and "nothing was deleted" in failed.text
    assert client.get(f"/api/accounts/{acc}/impact").json()["counts"]["notes"] == 1
    monkeypatch.undo()

    monkeypatch.setattr(archive_service, "_backup_directory", lambda db: str(backups))
    ok = client.post(f"/api/accounts/{acc}/purge-content", json={"confirm_name": name, "include": ["activities"]})
    assert ok.status_code == 200 and ok.json()["deleted"]["activities"] == 1 and ok.json()["deleted"]["notes"] == 0
    counts = client.get(f"/api/accounts/{acc}/impact").json()["counts"]
    assert counts["notes"] == 1 and counts["activities"] == 0


def test_archive_overview_lists_everything_archived():
    tag = _uniq()
    acc = _account(f"Shelf {tag}")
    _note(acc, f"s {tag}")
    _activity(acc, f"s {tag}")
    client.post(f"/api/accounts/{acc}/archive")
    row = next(a for a in client.get("/api/archive").json()["accounts"] if a["id"] == acc)
    assert row["counts"] == {"notes": 1, "activities": 1, "opportunities": 0} and row["archived_at"]
    client.post(f"/api/accounts/{acc}/restore")
    assert acc not in {a["id"] for a in client.get("/api/archive").json()["accounts"]}

    # an archived note of an active account is listed too (titles only), and not while its account is archived
    note_id = _note(acc, f"archived note {tag}")
    assert client.put(f"/api/notes/{note_id}/archive").status_code == 200
    listed = {n["id"]: n for n in client.get("/api/archive").json()["notes"]}
    assert note_id in listed and listed[note_id]["title"] == f"archived note {tag}" and "content" not in listed[note_id]
    client.post(f"/api/accounts/{acc}/archive")
    assert note_id not in {n["id"] for n in client.get("/api/archive").json()["notes"]}


def _mcp(name, arguments=None):
    r = client.post("/mcp", json={"jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": {"name": name, "arguments": arguments or {}}})
    assert r.status_code == 200, r.text
    body = r.json()
    assert "error" not in body, body
    return body["result"]["structuredContent"]


def test_mcp_archive_restore_impact_and_include_archived():
    tag = _uniq()
    acc = _account(f"Mcp {tag}")
    person = client.post("/api/persons", json={"name": f"M {tag}", "role_type": "Architect"}).json()["id"]
    cluster = client.post("/api/clusters", json={"name": f"MC {tag}"}).json()["id"]
    note = _note(acc, f"m {tag}")

    assert _mcp("bublex_get_account_impact", {"account_id": acc})["counts"]["notes"] == 1
    out = _mcp("bublex_archive", {"kind": "account", "id": acc})
    assert out["archived"] is True and out["archived_at"]
    assert acc not in {a["id"] for a in _mcp("bublex_list_accounts", {"limit": 100})["items"]}
    assert acc in {a["id"] for a in _mcp("bublex_list_accounts", {"include_archived": True, "limit": 100})["items"]}
    assert note not in {n["id"] for n in _mcp("bublex_list_notes", {"limit": 100})["items"]}
    assert note in {n["id"] for n in _mcp("bublex_list_notes", {"account_id": acc})["items"]}
    assert not any(a["id"] == acc for a in _mcp("bublex_find", {"query": f"Mcp {tag}"})["accounts"])
    assert _mcp("bublex_restore", {"kind": "account", "id": acc})["restored"] is True
    assert acc in {a["id"] for a in _mcp("bublex_list_accounts", {"limit": 100})["items"]}

    _mcp("bublex_archive", {"kind": "person", "id": person})
    assert person not in {p["id"] for p in _mcp("bublex_list_people")["items"]}
    assert person in {p["id"] for p in _mcp("bublex_list_people", {"include_archived": True})["items"]}
    _mcp("bublex_archive", {"kind": "cluster", "id": cluster})
    assert cluster not in {c["id"] for c in _mcp("bublex_list_clusters")["items"]}
    _mcp("bublex_restore", {"kind": "cluster", "id": cluster})
    assert cluster in {c["id"] for c in _mcp("bublex_list_clusters")["items"]}

    bad = client.post("/mcp", json={"jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": {"name": "bublex_archive", "arguments": {"kind": "note", "id": 1}}})
    assert "error" in bad.json() or bad.json()["result"].get("isError")


def test_exclude_archived_accounts_helper_filters_deals_without_the_http_schema():
    from app.models.opportunity import Opportunity
    from app.services.archive_filter import exclude_archived_accounts

    tag = _uniq()
    acc = _account(f"Helper {tag}")
    deal = _deal(acc, f"H{tag}")
    client.post(f"/api/accounts/{acc}/archive")
    db = SessionLocal()
    try:
        visible = {o.id for o in exclude_archived_accounts(db.query(Opportunity), Opportunity.account_id)}
        everything = {o.id for o in exclude_archived_accounts(db.query(Opportunity), Opportunity.account_id, include_archived=True)}
    finally:
        db.close()
    assert deal not in visible and deal in everything
    client.post(f"/api/accounts/{acc}/restore")
