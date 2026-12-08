"""Merge duplicates, CSV mapping wizard and data export (G7/G8). No schema change."""
import csv
import io
import os
import sys
import tempfile

_DB_PATH = os.path.join(tempfile.gettempdir(), "bublex_merge_export.db")
if os.path.exists(_DB_PATH):
    os.remove(_DB_PATH)
os.environ["DATABASE_URL"] = f"sqlite:///{_DB_PATH}"
sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..")))

from fastapi.testclient import TestClient  # noqa: E402

from app.database import SessionLocal, init_db  # noqa: E402
from app.main import app  # noqa: E402
from app.models import (  # noqa: E402
    Account, ActionItem, ActionItemPerson, Customer, Note, NoteAssignment, NoteTag, Opportunity, Person,
)
import app.services.embedding_queue as eq  # noqa: E402

init_db()
queued = []
client = TestClient(app)


def _uid():
    return os.urandom(3).hex()


def _people():
    db = SessionLocal()
    try:
        u = _uid()
        acc1, acc2 = Account(name=f"PA {u}"), Account(name=f"PB {u}")
        a, b = Person(name=f"Alex Morgan {u}"), Person(name=f"morgan, alex {u}", email="alex@example.com")
        db.add_all([acc1, acc2, a, b]); db.flush()
        acc1.assigned_persons = [a, b]; acc2.assigned_persons = [b]
        n = Note(account_id=acc2.id, title="n", content="c"); db.add(n); db.flush()
        db.add(NoteAssignment(note_id=n.id, person_id=b.id))
        act = ActionItem(account_id=acc2.id, title="t"); db.add(act); db.flush()
        db.add(ActionItemPerson(action_item_id=act.id, person_id=b.id))
        db.commit()
        return a.id, b.id, acc1.id, acc2.id, n.id
    finally:
        db.close()


def test_candidates_find_same_name_in_other_word_order():
    a, b, *_ = _people()
    groups = client.get("/api/merge/candidates", params={"kind": "person"}).json()["groups"]
    assert any({a, b} <= {r["id"] for r in g["records"]} for g in groups)


def test_person_merge_dry_run_writes_nothing_then_merge_moves_and_archives(monkeypatch):
    monkeypatch.setattr(eq, "schedule_note_embedding", lambda nid, db=None: queued.append(nid) or True)
    a, b, acc1, acc2, note_id = _people()
    dry = client.post("/api/merge/person", json={"target_id": a, "source_ids": [b], "dry_run": True}).json()
    assert dry["moved"]["notes"] == 1 and dry["moved"]["activities"] == 1 and dry["moved"]["accounts"] == 1  # acc1 already has a
    db = SessionLocal()
    assert db.query(Person).get(b).archived_at is None
    assert db.query(NoteAssignment).filter_by(person_id=a).count() == 0
    db.close()
    res = client.post("/api/merge/person", json={"target_id": a, "source_ids": [b]})
    assert res.status_code == 200, res.text
    db = SessionLocal()
    try:
        assert db.query(NoteAssignment).filter_by(person_id=a, note_id=note_id).count() == 1
        assert db.query(NoteAssignment).filter_by(person_id=b).count() == 0
        assert db.query(Person).get(b).archived_at is not None  # restorable
        assert db.query(Person).get(a).email == "alex@example.com"  # empty field filled
        assert {x.id for x in db.query(Account).get(acc2).assigned_persons} == {a}
        assert {x.id for x in db.query(Account).get(acc1).assigned_persons} == {a}
    finally:
        db.close()
    assert note_id in queued


def test_merge_rules():
    a, b, *_ = _people()
    assert client.post("/api/merge/person", json={"target_id": a, "source_ids": [a]}).status_code == 422
    assert client.post("/api/merge/person", json={"target_id": a, "source_ids": [999999]}).status_code == 404
    assert client.post("/api/merge/person", json={"target_id": a, "source_ids": [b], "originals": "x"}).status_code == 422


def test_account_merge_moves_everything_and_blocks_personal_mix():
    db = SessionLocal()
    u = _uid()
    t, s, p = Account(name=f"T {u}"), Account(name=f"S {u}", regional_zuordnung="EMEA"), Account(name=f"P {u}", is_personal=True)
    db.add_all([t, s, p]); db.flush()
    db.add_all([Note(account_id=t.id, title="a", content="x", position=3), Note(account_id=s.id, title="b", content="y"),
                ActionItem(account_id=s.id, title="act"), Opportunity(account_id=s.id, title="d", link="https://x.example/d")])
    cust = Customer(name=f"Cu {u}"); db.add(cust); db.flush(); s.assigned_customers = [cust]
    db.commit(); tid, sid, pid, cid = t.id, s.id, p.id, cust.id; db.close()
    assert client.post("/api/merge/account", json={"target_id": tid, "source_ids": [pid]}).status_code == 422
    res = client.post("/api/merge/account", json={"target_id": tid, "source_ids": [sid]}).json()
    assert res["moved"]["notes"] == 1 and res["moved"]["opportunities"] == 1 and res["moved"]["customers"] == 1
    db = SessionLocal()
    try:
        assert db.query(Note).filter_by(account_id=tid).count() == 2
        assert db.query(Note).filter_by(account_id=sid).count() == 0
        assert db.query(Opportunity).filter_by(account_id=tid).count() == 1
        assert db.query(Account).get(tid).regional_zuordnung == "EMEA"
        assert db.query(Account).get(sid).archived_at is not None
        assert [c.id for c in db.query(Account).get(tid).assigned_customers] == [cid]
    finally:
        db.close()


def test_customer_merge_delete_original():
    db = SessionLocal()
    u = _uid()
    c1, c2 = Customer(name=f"Priya Nair {u}"), Customer(name=f"Nair Priya {u}", phone="1")
    db.add_all([c1, c2]); db.commit(); i1, i2 = c1.id, c2.id; db.close()
    assert client.post("/api/merge/customer", json={"target_id": i1, "source_ids": [i2], "originals": "delete"}).status_code == 200
    db = SessionLocal()
    assert db.query(Customer).get(i2) is None and db.query(Customer).get(i1).phone == "1"
    db.close()


CSV = "Kunde;Region;Stadt;Lead;Tech\nMap Acme;DACH;Berlin;Mia Lee;N.N.\nMap Bluefield;EMEA;Wien;Mia Lee;Sam Roe\n"


def _up(path, data, **form):
    return client.post(path, files={"file": ("a.csv", data, "text/csv")}, data=form)


def test_csv_preview_detects_delimiter_and_suggests_mapping():
    r = _up("/api/import/csv/preview", CSV.encode("cp1252")).json()
    assert r["delimiter"] == ";" and r["row_count"] == 2 and r["headers"][0] == "Kunde"
    assert r["suggested"]["account"] == "Kunde" and r["suggested"]["region"] == "Region" and r["suggested"]["city"] == "Stadt"


def test_csv_mapped_import_dry_run_then_real_and_errors():
    import json
    mapping = json.dumps({"account": "Kunde", "region": "Region", "city": "Stadt", "people": {"Lead": "Seller", "Tech": "Engineer"}})
    dry = _up("/api/import/csv/mapped", CSV.encode(), mapping=mapping, dry_run="true").json()["statistics"]
    assert dry["accounts_created"] == 2 and dry["persons_created"] == 2 and dry["dry_run"] is True
    assert client.get("/api/accounts", params={"limit": 500}).json() == [] or "Map Acme" not in {a["name"] for a in client.get("/api/accounts", params={"limit": 500}).json()}
    real = _up("/api/import/csv/mapped", CSV.encode(), mapping=mapping).json()["statistics"]
    assert real["accounts_created"] == 2
    again = _up("/api/import/csv/mapped", CSV.encode(), mapping=mapping).json()["statistics"]
    assert again["accounts_created"] == 0 and again["accounts_updated"] == 2
    acc = next(a for a in client.get("/api/accounts", params={"limit": 500}).json() if a["name"] == "Map Bluefield")
    assert acc["location_city"] == "Wien"
    assert _up("/api/import/csv/mapped", CSV.encode(), mapping=json.dumps({"account": "Nope"})).status_code == 400
    assert _up("/api/import/csv/mapped", CSV.encode(), mapping="[1]").status_code == 400


def test_export_notes_never_contains_sensitive_content_and_neutralises_formulas():
    db = SessionLocal()
    u = _uid()
    acc = Account(name=f"Ex {u}"); db.add(acc); db.flush()
    db.add_all([Note(account_id=acc.id, title="Public one", content="=SUM(1)\nhello"), Note(account_id=acc.id, title="Secret title", content="TOPSECRET", is_sensitive=True)])
    db.flush(); db.add(NoteTag(note_id=db.query(Note).filter_by(account_id=acc.id, title="Public one").one().id, tag_name="t1"))
    db.commit(); aid = acc.id; db.close()
    for fmt in ("csv", "json", "md"):
        r = client.get("/api/export/notes", params={"format": fmt, "account_id": aid})
        assert r.status_code == 200 and "attachment" in r.headers["content-disposition"]
        assert "TOPSECRET" not in r.text and "Secret title" not in r.text
        assert "[sensitive note]" in r.text and "Public one" in r.text
    rows = list(csv.DictReader(io.StringIO(client.get("/api/export/notes", params={"account_id": aid}).text.lstrip("﻿"))))
    assert len(rows) == 2 and rows[0]["content"].startswith("'=") or rows[1]["content"].startswith("'=")
    assert client.get("/api/export/notes", params={"account_id": 999999}).status_code == 404
    assert client.get("/api/export/bogus").status_code == 422


def test_export_accounts_hides_personal_by_default():
    db = SessionLocal()
    u = _uid()
    db.add_all([Account(name=f"Open {u}"), Account(name=f"Private {u}", is_personal=True)]); db.commit(); db.close()
    names = {r["name"] for r in client.get("/api/export/accounts", params={"format": "json"}).json()["items"]}
    assert f"Open {u}" in names and f"Private {u}" not in names
    with_private = {r["name"] for r in client.get("/api/export/accounts", params={"format": "json", "include_private": True}).json()["items"]}
    assert f"Private {u}" in with_private


def test_mcp_tools():
    def call(name, args):
        r = client.post("/mcp", json={"jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": {"name": name, "arguments": args}})
        assert r.status_code == 200, r.text
        return r.json()
    a, b, *_ = _people()
    out = call("bublex_merge_records", {"kind": "person", "target_id": a, "source_ids": [b], "dry_run": True})["result"]["structuredContent"]
    assert out["dry_run"] is True and out["moved"]["notes"] == 1
    assert "groups" in call("bublex_find_merge_candidates", {"kind": "customer"})["result"]["structuredContent"]
    assert call("bublex_export_data", {"kind": "accounts", "format": "md"})["result"]["structuredContent"]["format"] == "md"
    prev = call("bublex_preview_csv_import", {"csv_text": CSV})["result"]["structuredContent"]
    assert prev["row_count"] == 2
    bad = call("bublex_import_csv", {"csv_text": CSV, "mapping": {"account": "zzz"}})
    assert "error" in bad or bad["result"].get("isError")
