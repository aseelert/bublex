"""Archive at scale: GET /api/archive?kind=... (paging, filters, counts, facets), the old cap of 500, the cluster
accounts shape, POST /api/archive/delete (bulk permanent delete like the single delete) and bublex_list_archive."""
import os
import sys
import tempfile
from datetime import datetime, timedelta

_DB_PATH = os.path.join(tempfile.gettempdir(), "bublex_archive_browse.db")
if os.path.exists(_DB_PATH):
    os.remove(_DB_PATH)
os.environ["DATABASE_URL"] = f"sqlite:///{_DB_PATH}"
sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..")))

from fastapi.testclient import TestClient  # noqa: E402
from sqlalchemy import text  # noqa: E402

from app.database import SessionLocal, init_db  # noqa: E402
from app.main import app  # noqa: E402

import pytest  # noqa: E402

init_db()
client = TestClient(app)
_counter = [0]
_created_accounts = []
_created_other = []


@pytest.fixture(autouse=True, scope="module")
def _clean_up_afterwards():
    """The test database is shared by the whole suite: remove what this module made (1,000+ notes, personal and
    archived accounts), so other modules that count rows or queries see the data they expect."""
    yield
    for path in _created_other:
        client.delete(path)
    for account_id in _created_accounts:
        client.delete(f"/api/accounts/{account_id}")


def _uniq():
    _counter[0] += 1
    return f"{os.getpid()}x{_counter[0]}"


def _account(name, **extra):
    r = client.post("/api/accounts", json={"name": name, **extra})
    assert r.status_code == 201, r.text
    _created_accounts.append(r.json()["id"])
    return r.json()["id"]


def _note(account_id, title, **extra):
    r = client.post(f"/api/accounts/{account_id}/notes", json={"account_id": account_id, "title": title, "content": "secret body", **extra})
    assert r.status_code in (200, 201), r.text
    return r.json()["id"]


def _activity(account_id, title, **extra):
    r = client.post("/api/action-items", json={"account_id": account_id, "title": title, **extra})
    assert r.status_code == 201, r.text
    return r.json()["id"]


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


def _page(**params):
    r = client.get("/api/archive", params=params)
    assert r.status_code == 200, r.text
    return r.json()


def _bulk_archived_notes(account_id, count, title):
    """Many archived notes through the ORM (the one path that sees the note limit), with spread-out dates."""
    from app.models.note import Note

    db = SessionLocal()
    try:
        base = datetime(2026, 11, 30, 12, 0)
        for i in range(count):
            db.add(Note(account_id=account_id, title=f"{title} {i:04d}", content="x", is_archived=True))
        db.commit()
        ids = [r[0] for r in db.execute(text("SELECT id FROM notes WHERE account_id = :a ORDER BY id"), {"a": account_id})]
        for i, nid in enumerate(ids):
            when = base - timedelta(days=i // 10)
            db.execute(text("UPDATE notes SET updated_at = :w WHERE id = :i"), {"w": when.strftime("%Y-%m-%d %H:%M:%S"), "i": nid})
        db.commit()
        return ids
    finally:
        db.close()


def test_notes_page_past_the_old_cap_of_500():
    tag = _uniq()
    acc = _account(f"Cap Account {tag}")
    ids = _bulk_archived_notes(acc, 520, f"Capnote {tag}")
    first = _page(kind="notes", account_id=acc, limit=200)
    assert first["total"] == 520 and len(first["items"]) == 200 and first["has_more"] is True
    seen, offset = [], 0
    while True:
        page = _page(kind="notes", account_id=acc, limit=200, offset=offset)
        seen += [n["id"] for n in page["items"]]
        if not page["has_more"]:
            break
        offset += page["limit"]
    assert sorted(seen) == sorted(ids) and len(set(seen)) == 520
    # newest change first
    dates = [n["date"] for n in first["items"]]
    assert dates == sorted(dates, reverse=True)
    # the old unpaged call returns every row too (no cap), and counts
    legacy = client.get("/api/archive").json()
    assert {n["id"] for n in legacy["notes"] if n["account_id"] == acc} == set(ids)
    assert legacy["counts"]["notes"] >= 520


def test_counts_ignore_filters_and_paging():
    tag = _uniq()
    acc = _account(f"Counts Account {tag}")
    before = client.get("/api/archive/counts").json()
    n1 = _note(acc, f"Counted {tag} one")
    n2 = _note(acc, f"Counted {tag} two")
    a1 = _activity(acc, f"Counted act {tag}")
    for nid in (n1, n2):
        assert client.put(f"/api/notes/{nid}/archive").status_code == 200
    assert client.post("/api/action-items/bulk", json={"ids": [a1], "action": "archive"}).status_code == 200
    after = client.get("/api/archive/counts").json()
    assert after["notes"] == before["notes"] + 2 and after["activities"] == before["activities"] + 1
    assert after["total"] == sum(after[k] for k in ("accounts", "people", "contacts", "clusters", "notes", "activities"))
    page = _page(kind="notes", q=f"Counted {tag} one", limit=1)
    assert page["total"] == 1 and page["counts"]["notes"] == after["notes"]


def test_filters_search_account_dates_and_sensitive_title_only():
    tag = _uniq()
    acc = _account(f"Filter Account {tag}")
    other = _account(f"Other Account {tag}")
    old = _note(acc, f"Budget {tag} old")
    new = _note(acc, f"Roadmap {tag} new")
    sens = _note(acc, f"Private {tag} talk")
    elsewhere = _note(other, f"Budget {tag} elsewhere")
    _sql("UPDATE notes SET is_sensitive = 1 WHERE id = :i", i=sens)
    for nid in (old, new, sens, elsewhere):
        assert client.put(f"/api/notes/{nid}/archive").status_code == 200
    _sql("UPDATE notes SET updated_at = '2025-03-10 09:00:00' WHERE id = :i", i=old)
    _sql("UPDATE notes SET updated_at = '2026-11-02 09:00:00' WHERE id IN (:a, :b, :c)", a=new, b=sens, c=elsewhere)

    # search on title and on account name
    assert {n["id"] for n in _page(kind="notes", q=f"budget {tag}")["items"]} == {old, elsewhere}
    assert {n["id"] for n in _page(kind="notes", q=f"Other Account {tag}")["items"]} == {elsewhere}
    # note content is never searched
    assert _page(kind="notes", q="secret body", account_id=acc)["total"] == 0
    # account filter, and its facet lists both accounts with counts (without the account filter)
    page = _page(kind="notes", q=tag, account_id=acc)
    assert {n["id"] for n in page["items"]} == {old, new, sens}
    facet = {a["id"]: a["count"] for a in page["facets"]["accounts"]}
    assert facet == {acc: 3, other: 1}
    # month facet ignores the date filter; the date filter is inclusive
    march = _page(kind="notes", q=tag, **{"from": "2025-03-01", "to": "2025-03-10"})
    assert [n["id"] for n in march["items"]] == [old]
    assert {m["month"]: m["count"] for m in march["facets"]["months"]} == {"2026-11": 3, "2025-03": 1}
    # sensitive notes: the title only, never content; filter only / hide
    row = next(n for n in _page(kind="notes", q=tag, sensitive="only")["items"])
    assert row["id"] == sens and row["is_sensitive"] is True and "content" not in row
    assert sens not in {n["id"] for n in _page(kind="notes", q=tag, sensitive="hide")["items"]}
    # honest date: notes carry their last change, not an archive time
    assert row["archived_at"] is None and row["date_kind"] == "changed" and row["changed_at"]
    # sort by name
    names = [n["title"] for n in _page(kind="notes", q=tag, sort="name")["items"]]
    assert names == sorted(names, key=str.lower)


def test_time_zone_moves_the_month_and_the_day_window():
    tag = _uniq()
    acc = _account(f"Tz Account {tag}")
    nid = _note(acc, f"Late {tag}")
    assert client.put(f"/api/notes/{nid}/archive").status_code == 200
    _sql("UPDATE notes SET updated_at = '2026-10-31 23:30:00' WHERE id = :i", i=nid)  # 00:30 on 1.11. in UTC+1
    utc = _page(kind="notes", q=tag)
    assert utc["facets"]["months"] == [{"month": "2026-10", "count": 1}]
    cet = _page(kind="notes", q=tag, tz_offset=60)
    assert cet["facets"]["months"] == [{"month": "2026-11", "count": 1}]
    assert _page(kind="notes", q=tag, tz_offset=60, **{"from": "2026-11-01", "to": "2026-11-01"})["total"] == 1
    assert _page(kind="notes", q=tag, tz_offset=0, **{"from": "2026-11-01", "to": "2026-11-01"})["total"] == 0


def test_activities_source_filter_and_facet():
    tag = _uniq()
    acc = _account(f"Source Account {tag}")
    mine = _activity(acc, f"Mine {tag}")
    auto = _activity(acc, f"Auto {tag}")
    assert client.post("/api/action-items/bulk", json={"ids": [mine, auto], "action": "archive"}).status_code == 200
    _sql("UPDATE action_items SET archived_by = 'auto' WHERE id = :i", i=auto)
    page = _page(kind="activities", account_id=acc)
    assert page["total"] == 2 and page["facets"]["sources"] == {"auto": 1, "manual": 1}
    row = next(a for a in page["items"] if a["id"] == mine)
    assert row["date_kind"] == "archived" and row["archived_at"] and row["archived_by"] == "user"
    assert [a["id"] for a in _page(kind="activities", account_id=acc, source="auto")["items"]] == [auto]
    assert [a["id"] for a in _page(kind="activities", account_id=acc, source="manual")["items"]] == [mine]
    # the source facet ignores the source filter
    assert _page(kind="activities", account_id=acc, source="auto")["facets"]["sources"] == {"auto": 1, "manual": 1}


def test_personal_accounts_need_include_private_unless_selected():
    tag = _uniq()
    acc = _account(f"Personal {tag}", is_personal=True)
    if not _scalar("SELECT is_personal FROM accounts WHERE id = :i", i=acc):
        _sql("UPDATE accounts SET is_personal = 1 WHERE id = :i", i=acc)
    nid = _note(acc, f"Diary {tag}")
    assert client.put(f"/api/notes/{nid}/archive").status_code == 200
    assert _page(kind="notes", q=tag)["total"] == 0
    assert _page(kind="notes", q=tag, include_private="true")["total"] == 1
    assert _page(kind="notes", account_id=acc)["total"] == 1  # an explicit account selection always works
    without = client.get("/api/archive/counts").json()["notes"]
    with_private = client.get("/api/archive/counts", params={"include_private": "true"}).json()["notes"]
    assert with_private >= without + 1
    # an archived personal account is hidden the same way
    assert client.post(f"/api/accounts/{acc}/archive").status_code == 200
    assert _page(kind="accounts", q=tag)["total"] == 0
    row = _page(kind="accounts", q=tag, include_private="true")["items"][0]
    assert row["id"] == acc and row["is_personal"] is True and row["counts"]["notes"] == 1


def test_people_contacts_and_clusters_filter_by_account_and_cluster_accounts_shape():
    tag = _uniq()
    acc = _account(f"Member {tag}")
    acc2 = _account(f"Member two {tag}")
    person = client.post("/api/persons", json={"name": f"Alex Morgan {tag}"}).json()["id"]
    _created_other.append(f"/api/persons/{person}")
    _sql("INSERT INTO person_accounts (person_id, account_id) VALUES (:p, :a)", p=person, a=acc)
    cluster = client.post("/api/clusters", json={"name": f"Group {tag}", "account_ids": [acc, acc2]}).json()["id"]
    _created_other.append(f"/api/clusters/{cluster}")
    for path in (f"/api/persons/{person}/archive", f"/api/clusters/{cluster}/archive"):
        assert client.post(path).status_code == 200
    # cluster: accounts is a list of {id, name} and account_count a number, in the paged and the old answer
    row = _page(kind="clusters", q=f"Group {tag}")["items"][0]
    assert row["account_count"] == 2 and {a["id"] for a in row["accounts"]} == {acc, acc2}
    legacy = next(c for c in client.get("/api/archive").json()["clusters"] if c["id"] == cluster)
    assert {a["id"] for a in legacy["accounts"]} == {acc, acc2}
    assert [c["id"] for c in _page(kind="clusters", account_id=acc2)["items"]] == [cluster]
    assert [p["id"] for p in _page(kind="people", account_id=acc)["items"]] == [person]
    assert person in {p["id"] for p in _page(kind="persons", q=tag)["items"]}  # old kind name still works


def test_bad_values_are_refused():
    assert client.get("/api/archive", params={"kind": "files"}).status_code == 422
    assert client.get("/api/archive", params={"kind": "notes", "from": "yesterday"}).status_code == 422
    assert client.get("/api/archive", params={"kind": "notes", "source": "robot"}).status_code == 422
    assert client.get("/api/archive", params={"kind": "notes", "limit": 500}).status_code == 422


def test_bulk_delete_cleans_up_like_the_single_delete():
    tag = _uniq()
    acc = _account(f"Delete Account {tag}")
    keep = _note(acc, f"Keep {tag}")
    gone = _note(acc, f"Gone {tag}")
    linked = _note(acc, f"Linked {tag}")
    active = _note(acc, f"Active {tag}")
    act = _activity(acc, f"Old act {tag}")
    deal = client.post("/api/opportunities", json={"title": f"Deal {tag}", "link": f"https://x.example/{tag}", "account_id": acc}).json()["id"]
    _created_other.append(f"/api/opportunities/{deal}")
    _sql("INSERT INTO opportunity_notes (opportunity_id, note_id) VALUES (:o, :n)", o=deal, n=gone)
    _sql("INSERT INTO opportunity_action_items (opportunity_id, action_item_id) VALUES (:o, :a)", o=deal, a=act)
    assert client.post(f"/api/notes/{linked}/links", json={"target_note_id": gone}).status_code in (200, 201)
    for nid in (keep, gone, linked):
        assert client.put(f"/api/notes/{nid}/archive").status_code == 200
    assert client.post("/api/action-items/bulk", json={"ids": [act], "action": "archive"}).status_code == 200

    r = client.post("/api/archive/delete", json={"kind": "notes", "ids": [gone, active, 99999999]})
    assert r.status_code == 200, r.text
    body = r.json()
    by = {x["id"]: x for x in body["results"]}
    assert body["ok"] == 1 and body["failed"] == 2
    assert by[gone]["status"] == "ok" and "not archived" in by[active]["reason"] and by[99999999]["reason"] == "not found"
    assert _scalar("SELECT COUNT(*) FROM notes WHERE id = :i", i=gone) == 0
    assert _scalar("SELECT COUNT(*) FROM notes WHERE id IN (:a, :b)", a=keep, b=active) == 2
    assert _scalar("SELECT COUNT(*) FROM opportunity_notes WHERE note_id = :i", i=gone) == 0
    assert _scalar("SELECT COUNT(*) FROM note_links WHERE source_note_id = :i OR target_note_id = :i", i=gone) == 0

    r = client.post("/api/archive/delete", json={"kind": "activities", "ids": [act]})
    assert r.status_code == 200 and r.json()["ok"] == 1
    assert _scalar("SELECT COUNT(*) FROM action_items WHERE id = :i", i=act) == 0
    assert _scalar("SELECT COUNT(*) FROM opportunity_action_items WHERE action_item_id = :i", i=act) == 0

    assert client.post("/api/archive/delete", json={"kind": "notes", "ids": list(range(1, 202))}).status_code == 422
    assert client.post("/api/archive/delete", json={"kind": "accounts", "ids": [acc]}).status_code == 422


def test_bulk_delete_keeps_the_import_audit_note():
    from app.services.audit_note import AUDIT_TAGS

    tag = _uniq()
    acc = _account(f"Audit Account {tag}")
    nid = _note(acc, f"Account import {tag}")
    _sql("INSERT INTO note_tags (note_id, tag_name) VALUES (:n, :t)", n=nid, t=sorted(AUDIT_TAGS)[0])
    _sql("UPDATE notes SET is_archived = 1 WHERE id = :i", i=nid)
    body = client.post("/api/archive/delete", json={"kind": "notes", "ids": [nid]}).json()
    assert body["failed"] == 1 and "audit" in body["results"][0]["reason"]
    assert _scalar("SELECT COUNT(*) FROM notes WHERE id = :i", i=nid) == 1


def test_single_note_delete_still_cleans_up_links():
    tag = _uniq()
    acc = _account(f"Single Account {tag}")
    a = _note(acc, f"A {tag}")
    b = _note(acc, f"B {tag}")
    assert client.post(f"/api/notes/{a}/links", json={"target_note_id": b}).status_code in (200, 201)
    assert client.delete(f"/api/notes/{b}").status_code == 204
    assert _scalar("SELECT COUNT(*) FROM note_links WHERE target_note_id = :i", i=b) == 0


def _mcp(name, arguments):
    r = client.post("/mcp", json={"jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": {"name": name, "arguments": arguments}})
    assert r.status_code == 200, r.text
    result = r.json()["result"]
    assert not result.get("isError"), result
    return result["structuredContent"]


def test_mcp_list_archive_has_the_same_filters_and_never_content():
    tag = _uniq()
    acc = _account(f"Mcp Archive {tag}")
    plain = _note(acc, f"Plain {tag}")
    sens = _note(acc, f"Hidden {tag}")
    _sql("UPDATE notes SET is_sensitive = 1 WHERE id = :i", i=sens)
    for nid in (plain, sens):
        assert client.put(f"/api/notes/{nid}/archive").status_code == 200
    out = _mcp("bublex_list_archive", {"kind": "notes", "account_id": acc, "limit": 1})
    assert out["total"] == 2 and len(out["items"]) == 1 and out["has_more"] is True and out["next_skip"] == 1
    assert out["counts"]["notes"] >= 2 and out["entity"] == "archive"
    rest = _mcp("bublex_list_archive", {"kind": "notes", "account_id": acc, "skip": 1, "limit": 1})
    assert {out["items"][0]["id"], rest["items"][0]["id"]} == {plain, sens}
    assert all("content" not in row for row in out["items"] + rest["items"])
    only = _mcp("bublex_list_archive", {"kind": "notes", "query": f"Hidden {tag}"})
    assert [n["id"] for n in only["items"]] == [sens]
    summary = _mcp("bublex_list_archive", {})
    assert set(summary["counts"]) >= {"accounts", "people", "contacts", "clusters", "notes", "activities", "total"}
