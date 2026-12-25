"""Contacts import (#279): vCard reading, matching, applying only what was chosen, the Mac app's inbox, the switch."""
import os
import sys
import tempfile
import uuid

os.environ.setdefault("DATABASE_URL", f"sqlite:///{os.path.join(tempfile.gettempdir(), 'bublex_contacts_import.db')}")
sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..")))

import pytest  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

from app import features  # noqa: E402
from app.api import mcp as mcp_api  # noqa: E402
from app.database import SessionLocal, init_db  # noqa: E402
from app.main import app  # noqa: E402
from app.models.account import Account  # noqa: E402
from app.models.customer import Customer  # noqa: E402
from app.services import contacts_import as svc  # noqa: E402
from app.services.archive_filter import now_utc  # noqa: E402

init_db()
client = TestClient(app)


def _flag(on):
    db = SessionLocal()
    features.set_enabled(db, svc.FLAG, on)
    db.close()


@pytest.fixture(autouse=True)
def switched_on():
    _flag(True)
    svc.inbox.clear()
    yield
    _flag(False)


@pytest.fixture()
def tag():
    """A word that makes the names of one test unique in the shared test database."""
    word = "T" + "".join(chr(97 + int(c, 16)) for c in uuid.uuid4().hex[:8])
    yield word
    db = SessionLocal()
    for model in (Customer, Account):
        for row in db.query(model).filter(model.name.contains(word)).all():
            db.delete(row)
    db.commit()
    db.close()


def card(name, **props):
    extra = "".join(f"{k.replace('_', '-')}:{v}\r\n" for k, v in props.items())
    return f"BEGIN:VCARD\r\nVERSION:3.0\r\nFN:{name}\r\n{extra}END:VCARD\r\n"


def add(model, **values):
    db = SessionLocal()
    row = model(**values)
    db.add(row)
    db.commit()
    row_id = row.id
    db.close()
    return row_id


def get(customer_id):
    db = SessionLocal()
    c = db.get(Customer, customer_id)
    out = {f: getattr(c, f) for f in ("name", "title", "email", "phone", "address")} | {"accounts": [a.id for a in c.accounts]}
    db.close()
    return out


def preview(text):
    r = client.post("/api/contacts-import/preview", files={"file": ("c.vcf", text.encode("utf-8"))})
    assert r.status_code == 200, r.text
    return r.json()


def test_reads_the_formats_people_export():
    apple = ("BEGIN:VCARD\r\nVERSION:3.0\r\nN:Nair;Priya;;;\r\nFN:Priya Nair\r\nORG:Bluefield Energy;Data\r\nTITLE:Head of\r\n  Data\\, Analytics\r\n"
             "item1.EMAIL;type=INTERNET;type=HOME:priya@home.example\r\nEMAIL;type=INTERNET;type=WORK;type=pref:priya@bluefield.example\r\n"
             "TEL;type=WORK;type=FAX:+49 30 999\r\nTEL;type=CELL:+49 170 1234567\r\nADR;type=WORK:;;Main Street 1;Berlin;;10115;Germany\r\nEND:VCARD\r\n")
    old = "BEGIN:VCARD\nVERSION:2.1\nN;CHARSET=UTF-8;ENCODING=QUOTED-PRINTABLE:M=C3=BCller;J=C3=B6rg\nEND:VCARD\n"
    company = "BEGIN:VCARD\nVERSION:3.0\nFN:Acme Retail\nX-ABShowAs:COMPANY\nEND:VCARD\n"
    cards = svc.parse_vcards(apple + old + company)
    assert [c.name for c in cards] == ["Priya Nair", "Jörg Müller"]
    c = cards[0]
    assert (c.title, c.email, c.phone, c.company) == ("Head of Data, Analytics", "priya@bluefield.example", "+49 170 1234567", "Bluefield Energy")
    assert c.address == "Main Street 1, 10115 Berlin, Germany"
    assert svc.decode("BEGIN:VCARD".encode("utf-16")) == "BEGIN:VCARD"


def test_preview_says_what_would_happen_and_writes_nothing(tag):
    account = add(Account, name=f"{tag} Retail GmbH")
    known = add(Customer, name=f"Alex {tag}", email=f"alex@{tag}.example", phone="0170 1234567")
    other = add(Customer, name=f"Sam {tag}", email=f"sam@{tag}.example")
    gone = add(Customer, name=f"Old {tag}", archived_at=now_utc())
    for _ in range(2):
        add(Customer, name=f"Twin {tag}")
    text = (card(f"New {tag}", ORG=f"{tag} Retail") + card(f"Alexander {tag}", EMAIL=f"ALEX@{tag}.example", TITLE="CTO", TEL="+49 170 1234567")
            + card(f"Sam {tag}", EMAIL=f"sam@private-{tag}.example") + card(f"Old {tag}") + card(f"Twin {tag}"))
    out = preview(text)
    rows = {r["name"]: r for r in out["contacts"]}
    assert rows[f"New {tag}"]["status"] == "new" and rows[f"New {tag}"]["account"]["id"] == account
    alex = rows[f"Alexander {tag}"]
    assert alex["status"] == "update" and alex["customer"]["id"] == known and alex["fill"] == {"title": "CTO"} and not alex["differs"] and alex["sure"]
    sam = rows[f"Sam {tag}"]
    assert sam["customer"]["id"] == other and list(sam["differs"]) == ["email"] and sam["sure"] is False
    assert rows[f"Old {tag}"]["status"] == "archived" and rows[f"Old {tag}"]["customer"]["id"] == gone
    assert rows[f"Twin {tag}"]["status"] == "unclear"
    assert get(known)["title"] is None


def test_apply_fills_empty_fields_and_changes_only_what_was_ticked(tag):
    account = add(Account, name=f"{tag} Energy")
    cid = add(Customer, name=f"Alex {tag}", email="a@x.example", phone="1")
    choice = {"name": "ignored", "customer_id": cid, "email": "b@x.example", "phone": "2", "title": "CTO", "overwrite": ["phone"], "account_ids": [account]}
    out = client.post("/api/contacts-import/apply", json={"contacts": [choice]}).json()
    assert out["updated"][0]["fields"] == ["phone", "title"]
    assert get(cid) == {"name": f"Alex {tag}", "title": "CTO", "email": "a@x.example", "phone": "2", "address": None, "accounts": [account]}


def test_the_same_import_twice_creates_nothing_twice(tag):
    account = add(Account, name=f"{tag} Insurance")
    body = {"contacts": [{"name": f"New {tag}", "email": f"n@{tag}.example", "account_ids": [account]}, {"name": f"New {tag}"}]}
    first = client.post("/api/contacts-import/apply", json=body).json()
    assert len(first["created"]) == 1 and get(first["created"][0]["id"])["accounts"] == [account]
    second = client.post("/api/contacts-import/apply", json=body).json()
    assert not second["created"] and [s["reason"] for s in second["skipped"]] == ["already there"] * 2


def test_two_people_with_one_name(tag):
    body = {"contacts": [{"name": f"Sam {tag}", "email": f"sam@{tag}.example"}, {"name": f"Sam {tag}", "email": f"sam2@{tag}.example"}]}
    assert len(client.post("/api/contacts-import/apply", json=body).json()["created"]) == 2
    assert not client.post("/api/contacts-import/apply", json=body).json()["created"]


def test_an_unknown_account_writes_nothing(tag):
    body = {"contacts": [{"name": f"One {tag}"}, {"name": f"Two {tag}", "account_ids": [99999999]}]}
    assert client.post("/api/contacts-import/apply", json=body).status_code == 422
    db = SessionLocal()
    assert db.query(Customer).filter(Customer.name.contains(tag)).count() == 0
    db.close()


def test_inbox_of_the_mac_app(tag):
    assert client.get("/api/contacts-import/inbox").status_code == 404
    r = client.post("/api/contacts-import/inbox", files={"file": ("c.vcf", card(f"New {tag}").encode())})
    assert r.status_code == 201 and r.json()["counts"]["new"] == 1
    assert client.get("/api/contacts-import/inbox").json()["contacts"][0]["name"] == f"New {tag}"
    assert client.delete("/api/contacts-import/inbox").status_code == 204
    assert client.get("/api/contacts-import/inbox").status_code == 404
    short = svc.Inbox(ttl=-1)
    short.put("x")
    assert short.peek() is None


def test_unusable_files():
    for data in (b"", b"hello", b"BEGIN:VCARD\nEND:VCARD"):
        assert client.post("/api/contacts-import/preview", files={"file": ("c.vcf", data)}).status_code == 422
    with pytest.raises(svc.ContactsError):
        svc.decode(b"x" * (svc.MAX_BYTES + 1))


def test_mcp_dry_run_is_the_default(tag):
    cid = add(Customer, name=f"Alex {tag}", email=f"a@{tag}.example", phone="1")
    text = card(f"Alex {tag}", EMAIL=f"a@{tag}.example", TITLE="CTO", TEL="2") + card(f"New {tag}")
    res = mcp_api._call_tool({"name": "bublex_import_contacts", "arguments": {"vcard": text}})
    assert not res.get("isError") and '"would_write": 2' in res["content"][0]["text"].replace('":2', '": 2'), res
    assert get(cid)["title"] is None
    res = mcp_api._call_tool({"name": "bublex_import_contacts", "arguments": {"vcard": text, "dry_run": False}})
    assert not res.get("isError"), res
    assert get(cid)["title"] == "CTO" and get(cid)["phone"] == "1"


def test_switched_off_nothing_works_and_the_inbox_is_emptied(tag):
    client.post("/api/contacts-import/inbox", files={"file": ("c.vcf", card(f"New {tag}").encode())})
    _flag(False)
    f = {"file": ("c.vcf", card("X").encode())}
    assert client.get("/api/contacts-import/inbox").status_code == 403
    assert client.post("/api/contacts-import/inbox", files=f).status_code == 403
    assert client.post("/api/contacts-import/preview", files=f).status_code == 403
    assert client.post("/api/contacts-import/apply", json={"contacts": [{"name": "X"}]}).status_code == 403
    assert svc.inbox.peek() is None
    assert "bublex_import_contacts" not in {t["name"] for t in mcp_api._listed_tools()}
    res = mcp_api._call_tool({"name": "bublex_import_contacts", "arguments": {"vcard": card("X"), "dry_run": False}})
    assert res["isError"] and "switched off" in res["content"][0]["text"]
