"""Personal sources: flag, configuration, sync (dry run, write, idempotent), wiki card, PreSales Loop, MCP. Made-up data."""
import json
import os
import sqlite3
import sys
import tempfile

import pytest

_DB_PATH = os.path.join(tempfile.gettempdir(), "bublex_personal_sources.db")
if os.path.exists(_DB_PATH):
    os.remove(_DB_PATH)
os.environ["DATABASE_URL"] = f"sqlite:///{_DB_PATH}"
os.environ["PERSONAL_SOURCES_CONFIG"] = os.path.join(tempfile.gettempdir(), "bublex_personal_sources.json")
if os.path.exists(os.environ["PERSONAL_SOURCES_CONFIG"]):
    os.remove(os.environ["PERSONAL_SOURCES_CONFIG"])

sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..")))

from fastapi.testclient import TestClient  # noqa: E402

from datetime import date, timedelta  # noqa: E402

from app.database import SessionLocal, init_db  # noqa: E402
from app.models.action_item import ActionItem  # noqa: E402
from app.main import app  # noqa: E402

init_db()
client = TestClient(app)


def _mcp(name, arguments=None):
    r = client.post("/mcp", json={"jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": {"name": name, "arguments": arguments or {}}})
    assert r.status_code == 200, r.text
    return r.json()


@pytest.fixture(scope="module")
def sources(tmp_path_factory):
    root = tmp_path_factory.mktemp("sources")
    os.environ["BUBLEX_SOURCE_ROOTS"] = str(root)  # test folders live outside the home folder
    w = root / "wiki"
    for d in ("accounts", "people", "analyses"):
        (w / d).mkdir(parents=True)
    (w / "accounts" / "acct-acme-group.md").write_text("# Account: Acme Group (account group)\n\nKey contact [[person-jo-doe]].\n")
    (w / "accounts" / "acct-nowhere.md").write_text("# Account: Nowhere Ltd\n\nNo match in Bublex.\n")
    (w / "people" / "person-jo-doe.md").write_text("# Person: Jo Doe (Acme IT)\n\nAt [[acct-acme-group]].\n")
    (w / "analyses" / "next-actions.md").write_text("# Next actions\n\n1. Call [[person-jo-doe]] about streaming.\n")
    (root / "plays.json").write_text(json.dumps({"plays": [{"name": "Demo play", "groups": [
        {"label": "Action: Demo webinar 20.10", "why": "Invite personally.", "people": ["Jo Doe", "Sam Roe"]}]}]}))
    (root / "org.yaml").write_text('people:\n  - id: sam\n    name: "Sam Roe"\n    title: "Security Lead"\n    unit: "X-2"\n')
    loop = root / "loop"
    (loop / "data").mkdir(parents=True)
    (loop / "wiki" / "pages" / "signals").mkdir(parents=True)
    (loop / "data" / "ledger.json").write_text(json.dumps({
        "seed": [{"id": "e1", "date": "2026-02-13", "account": "Acme", "type": "workshop", "outcome": "next_step", "role": "lead",
                  "title": "Streaming workshop", "notes": "Agreed a follow-up."}],
        "todo": [{"key": "t1", "label": "Send the recap", "preset": {"account": "Acme"}}],
        "planned": [[(date.today() + timedelta(days=30)).isoformat(), "Acme", "Session 6"]],
    }))
    (loop / "wiki" / "pages" / "signals" / "signal-keep.md").write_text("# Keep: workshops lead somewhere\n\nMore of these.\n")
    bob = root / "bob.db"
    con = sqlite3.connect(bob)
    con.execute("create table tasks (id text, title text, status text, directory text, task_type text, time_archived integer, updated_at integer)")
    con.execute("insert into tasks values ('b1', 'Build the report', 'active', '/work', 'normal', null, 1)")
    con.commit(); con.close()
    return {"wiki": w, "plays": root / "plays.json", "org": root / "org.yaml", "loop": loop, "bob": bob}


def test_switched_off_by_default():
    r = client.get("/api/personal-sources")
    assert r.status_code == 200 and r.json()["enabled"] is False
    assert client.post("/api/personal-sources/sync", json={}).status_code == 403
    assert "error" in _mcp("bublex_get_presales_loop") or _mcp("bublex_get_presales_loop")["result"].get("isError")


def test_configure_sync_and_read(sources):
    assert client.put("/api/admin/features/personal_sources", json={"enabled": True}).status_code == 200
    client.post("/api/accounts", json={"name": "Acme"})
    # another test module may have created an "Acme" in the shared test database: the sync matches the first one
    acme = min((a for a in client.get("/api/accounts", params={"limit": 1000}).json() if a["name"] == "Acme"), key=lambda a: a["id"])
    r = client.put("/api/personal-sources", json={
        "wiki": {"path": str(sources["wiki"]), "plays_file": str(sources["plays"]), "org_chart_file": str(sources["org"]),
                 "plays_account": "acct-acme-group"},
        "presales_loop": {"path": str(sources["loop"])},
        "bob": {"enabled": True, "db_file": str(sources["bob"])},  # Bob is opt-in
    })
    assert r.status_code == 200, r.text
    st = r.json()["status"]
    assert st["wiki"]["account_pages"] == 2 and st["presales_loop"]["entries"] == 1 and st["bob"]["open_tasks"] == 1

    dry = client.post("/api/personal-sources/sync", json={"dry_run": True}).json()
    assert dry["dry_run"] is True and dry["created"]["notes"] >= 3
    assert "Nowhere Ltd" in dry["skipped"]
    assert client.get(f"/api/accounts/{acme['id']}/notes").json() == []          # dry run wrote nothing

    done = client.post("/api/personal-sources/sync", json={"dry_run": False}).json()
    assert done["matched"]["Acme Group (account group)"] == "Acme"
    assert done["created"]["customers"] == 2          # Jo Doe (wiki person) and Sam Roe (play)
    notes = client.get(f"/api/accounts/{acme['id']}/notes").json()
    titles = {n["title"] for n in notes}
    assert {"Wiki · Acme Group (account group)", "2026-02-13 · Streaming workshop"} <= titles
    assert "Play · Demo play" not in titles               # plays are general: noted on the default account
    from app.models.note import Note
    from app.services.default_account import find_default_account

    with SessionLocal() as db:
        play = db.query(Note).filter(Note.title == "Play · Demo play").one()
        assert play.account_id == find_default_account(db).id
        assert "Sam Roe (X-2 · Security Lead)" in play.content and "Invite personally." in play.content
    # read the synced activities straight from the database: other test modules share it, so list pages vary
    with SessionLocal() as db:
        rows = db.query(ActionItem).filter(ActionItem.description.like("%Source: %")).all()
        by_title = {i.title: i for i in rows}
        assert "Call Jo Doe (Acme IT) about streaming" in by_title  # the trailing period of the wiki item is dropped
        assert str(by_title["Demo webinar 20.10"].due_date) == f"{date.today().year}-10-20"
        assert {"Send the recap", "Session 6", "Bob: Build the report"} <= set(by_title)

    again = client.post("/api/personal-sources/sync", json={"dry_run": False}).json()
    assert again["created"] == {}                       # idempotent: nothing new on a second run

    wiki = client.get(f"/api/personal-sources/accounts/{acme['id']}/wiki").json()
    assert wiki["found"] and wiki["title"] == "Acme Group (account group)"
    assert [p["name"] for p in wiki["people"]] == ["Jo Doe"]
    assert wiki["plays"][0]["people"][1] == {"name": "Sam Roe", "org": None, "unit_title": "X-2 · Security Lead",
                                             "customer_id": wiki["plays"][0]["people"][1]["customer_id"]}

    loop = client.get("/api/personal-sources/presales-loop").json()
    assert loop["entries"] == 1 and loop["planned"][0]["title"] == "Session 6"

    pages = client.get("/api/personal-sources/wiki/pages").json()
    assert pages["found"] and {"acct-acme-group", "person-jo-doe", "next-actions"} <= {p["slug"] for p in pages["pages"]}
    assert [p["slug"] for p in client.get("/api/personal-sources/wiki/pages", params={"q": "streaming"}).json()["pages"]] == ["next-actions"]
    page = client.get("/api/personal-sources/wiki/pages/acct-acme-group").json()
    assert page["account_id"] == acme["id"] and "(/wiki/person-jo-doe)" in page["markdown"]
    assert client.get("/api/personal-sources/wiki/pages/person-jo-doe").json()["backlinks"][0]["slug"] == "acct-acme-group"
    assert client.get("/api/personal-sources/wiki/pages/..%2Fetc").status_code == 404
    assert "person-jo-doe" in json.dumps(_mcp("bublex_get_wiki_page", {"slug": "acct-acme-group"}))

    res = _mcp("bublex_get_account_wiki", {"account_id": acme["id"]})
    assert "Acme Group" in json.dumps(res)


def test_unknown_source_is_rejected():
    r = client.post("/api/personal-sources/sync", json={"sources": ["nope"]})
    assert r.status_code == 422
