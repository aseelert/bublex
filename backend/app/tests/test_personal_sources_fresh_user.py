"""A new user with none of the reference sources: every endpoint answers "not set up" instead of failing, and a
plain markdown wiki (Customers/<account>/, People/, frontmatter type: and account:) plus a document folder work
end to end: configure, preview, sync, ask. Made-up accounts; a fake model and a fake vector store, never Ollama."""
import os
import sys
import tempfile

import pytest

_DB_PATH = os.path.join(tempfile.gettempdir(), "bublex_personal_sources_fresh_user.db")
if os.path.exists(_DB_PATH):
    os.remove(_DB_PATH)
os.environ["DATABASE_URL"] = f"sqlite:///{_DB_PATH}"  # only used when this file runs on its own
sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..")))

from fastapi.testclient import TestClient  # noqa: E402

from app.database import SessionLocal, init_db  # noqa: E402
from app.main import app  # noqa: E402
from app.services import document_vectors, playbooks  # noqa: E402

init_db()
client = TestClient(app)


class FakeVectors:
    """Stands in for DocumentVectors: remembers what was stored, finds nothing by meaning."""
    stored = {}

    def __init__(self, *a, **k):
        pass

    def replace(self, key, account_id, title, modified, text, source="documents"):
        FakeVectors.stored[(source, title)] = account_id
        return 1

    def keep_only(self, keys, source="documents"):
        return 0

    def search(self, *a, **k):
        return []


@pytest.fixture
def fresh(tmp_path, monkeypatch):
    """A home folder of its own (so nothing of the real user is found, e.g. ~/.bob), its own settings file, and
    neither Ollama (notes are not embedded, the answer comes from a fake) nor the vector store."""
    home = tmp_path / "home"
    home.mkdir()
    monkeypatch.setenv("HOME", str(home))
    monkeypatch.setenv("USERPROFILE", str(home))  # Windows
    monkeypatch.setenv("PERSONAL_SOURCES_CONFIG", str(home / "bublex" / "personal_sources.json"))
    monkeypatch.delenv("BUBLEX_SOURCE_ROOTS", raising=False)
    monkeypatch.setattr(document_vectors, "DocumentVectors", FakeVectors)
    FakeVectors.stored = {}
    seen = {}

    def fake_generate(prompt, max_tokens=0, **kwargs):
        seen["prompt"] = prompt
        return "- Kim Buyer"

    monkeypatch.setattr(playbooks, "generate", fake_generate)
    from app.services.ollama_service import OllamaService

    def no_ollama(*a, **k):
        raise RuntimeError("no Ollama in tests")

    monkeypatch.setattr(OllamaService, "generate_embedding", lambda self, text: [])  # notes stay unembedded
    monkeypatch.setattr(OllamaService, "_get_client", no_ollama)
    from app.services.embedding_queue import embedding_queue

    monkeypatch.setattr(embedding_queue, "enqueue", lambda ids: None)  # synced notes are not embedded either
    from app.api import personal_sources as api

    api._wiki_cache.clear()
    for flag in ("personal_sources", "personal_sources_monday", "personal_sources_news"):
        client.put(f"/api/admin/features/{flag}", json={"enabled": False})
    yield {"home": home, "seen": seen}
    api._wiki_cache.clear()
    for flag in ("personal_sources", "personal_sources_monday", "personal_sources_news"):
        client.put(f"/api/admin/features/{flag}", json={"enabled": False})


def _account(name):
    hit = next((a for a in client.get("/api/accounts").json() if a["name"] == name), None)
    return hit or client.post("/api/accounts", json={"name": name}).json()


def _mcp(name, arguments=None):
    r = client.post("/mcp", json={"jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": {"name": name, "arguments": arguments or {}}})
    assert r.status_code == 200, r.text
    return r.json()


def _calls(account_id):
    """Every personal sources endpoint as (method, path, body)."""
    a = f"/api/personal-sources/accounts/{account_id}"
    return [
        ("get", "/api/personal-sources", None),
        ("put", "/api/personal-sources", {}),
        ("post", "/api/personal-sources/sync", {"dry_run": True}),
        ("post", "/api/personal-sources/sync", {"dry_run": False}),
        ("get", "/api/personal-sources/presales-loop", None),
        ("get", "/api/personal-sources/account-matches", None),
        ("get", f"{a}/wiki", None),
        ("get", f"{a}/overview", None),
        ("post", f"{a}/ask", {"question": "Who owns the data platform?"}),
        ("get", "/api/personal-sources/playbooks", None),
        ("get", "/api/personal-sources/playbooks?all=true", None),
        ("post", f"{a}/playbook", {"skill": "nothing-here", "request": ""}),
        ("get", f"{a}/news", None),
        ("get", "/api/personal-sources/schedule", None),
        ("post", "/api/personal-sources/activities/import", {"text": "[]", "dry_run": True}),
        ("get", "/api/personal-sources/wiki/pages", None),
        ("get", "/api/personal-sources/wiki/pages?q=kafka", None),
        ("get", "/api/personal-sources/wiki/pages/no-such-page", None),
        ("post", "/api/personal-sources/monday/test", None),
    ]


def _send(method, path, body):
    return getattr(client, method)(path, json=body) if body is not None else getattr(client, method)(path)


def test_switched_off_everything_but_the_settings_is_403(fresh):
    acc = _account("Fresh User Offco")
    for method, path, body in _calls(acc["id"]):
        r = _send(method, path, body)
        if path == "/api/personal-sources" and method == "get":
            assert r.status_code == 200 and r.json()["enabled"] is False and r.json()["status"] is None
        else:
            assert r.status_code == 403, (method, path, r.status_code, r.text)


def test_switched_on_with_nothing_set_up_nothing_fails(fresh):
    assert client.put("/api/admin/features/personal_sources", json={"enabled": True}).status_code == 200
    acc = _account("Fresh User Emptyco")
    for method, path, body in _calls(acc["id"]):
        r = _send(method, path, body)
        assert r.status_code < 500, (method, path, r.status_code, r.text)
        if path.endswith("/no-such-page") or path.endswith("/playbook"):
            assert r.status_code == 404, (path, r.text)
        else:
            assert r.status_code == 200, (method, path, r.status_code, r.text)

    st = client.get("/api/personal-sources").json()["status"]
    assert st["wiki"]["found"] is False and st["presales_loop"]["found"] is False and st["bob"]["found"] is False
    assert st["documents"]["folders"] == 0 and st["monday"]["token_set"] is False
    assert client.get(f"/api/personal-sources/accounts/{acc['id']}/wiki").json()["found"] is False
    assert client.get("/api/personal-sources/presales-loop").json()["found"] is False
    assert client.get("/api/personal-sources/wiki/pages").json() == {"found": False, "pages": []}
    assert client.get(f"/api/personal-sources/accounts/{acc['id']}/news").json()["enabled"] is False
    assert client.post("/api/personal-sources/monday/test").json()["ok"] is False
    report = client.post("/api/personal-sources/sync", json={"dry_run": False}).json()
    assert report["errors"] == [] and report["created"] == {} and report["skipped"] == []
    ov = client.get(f"/api/personal-sources/accounts/{acc['id']}/overview").json()
    assert ov["wiki_slug"] is None and ov["organisation"] is None
    assert ov["plays"] and all(p["default"] and not p["raised"] for p in ov["plays"])  # the shipped plays, as gaps
    answer = client.post(f"/api/personal-sources/accounts/{acc['id']}/ask", json={"question": "Who owns the data platform?"}).json()
    # no notes, wiki or org chart: only the shipped plays reach the prompt, and none is called raised
    assert answer["answer"] == "- Kim Buyer" and "PLAYS (general approaches" in fresh["seen"]["prompt"]
    assert "Never raised with this account yet" in fresh["seen"]["prompt"]

    # news switched on but no feeds: says so, downloads nothing
    client.put("/api/admin/features/personal_sources_news", json={"enabled": True})
    assert "No feeds set" in client.get(f"/api/personal-sources/accounts/{acc['id']}/news").json()["reason"]

    for tool, args in [("bublex_get_personal_sources", {}), ("bublex_get_presales_loop", {}),
                       ("bublex_get_account_wiki", {"account_id": acc["id"]}), ("bublex_search_wiki", {"query": "kafka"}),
                       ("bublex_import_personal_sources", {"dry_run": True})]:
        res = _mcp(tool, args)
        assert "error" not in res and not (res.get("result") or {}).get("isError"), (tool, res)


def _vault(home):
    """A plain markdown wiki as any editor writes it: no acct-/person- names, no plays, no org chart."""
    v = home / "Notes"
    for d in ("Customers/Quillon Corp", "Customers/Brightwater Ltd", "People", ".trash"):
        (v / d).mkdir(parents=True)
    (v / "Customers" / "Quillon Corp" / "Quillon Corp.md").write_text(
        "---\ntype: account\n---\n# Quillon Corp\n\nInsurer. Moving claims to event streaming with Kafka. Contact [[Kim Buyer]].\n")
    # saved on Windows: CRLF and a byte-order mark
    (v / "Customers" / "Quillon Corp" / "2026-09-30 Kafka workshop.md").write_bytes(
        "\ufeff---\r\ntype: meeting\r\n---\r\n# Kafka workshop\r\n\r\nThe platform team wants a Kafka sizing.\r\n".encode("utf-8"))
    (v / "Customers" / "Brightwater Ltd" / "Brightwater Ltd.md").write_text("---\ntype: account\n---\n# Brightwater Ltd\n\nUtility.\n")
    (v / "Customers" / "Brightwater Ltd" / "Roadmap.md").write_text("---\ntype: meeting\n---\n# Roadmap\n\nConfidential Kafka migration budget.\n")
    (v / "People" / "Kim Buyer.md").write_text("---\ntype: person\naccount: Quillon Corp\n---\n# Kim Buyer\n\nOwns the Kafka platform.\n")
    (v / "People" / "Lee Grant.md").write_text("---\ntype: person\naccount: Brightwater Ltd\n---\n# Lee Grant\n\nKafka architect.\n")
    (v / ".trash" / "Old Kafka note.md").write_text("Deleted Kafka note.\n")
    docs = home / "Documents" / "Accounts"
    (docs / "Quillon Corp").mkdir(parents=True)
    (docs / "Quillon Corp" / "Discovery notes.md").write_text("# Discovery\n\nKafka cluster of 6 brokers, claims topic.\n")
    (docs / "Quillon Corp" / "Call summary.txt").write_text("Kim asked for a Kafka retention proposal.\n")
    return v, docs


def test_a_plain_wiki_and_documents_end_to_end(fresh):
    client.put("/api/admin/features/personal_sources", json={"enabled": True})
    quillon, brightwater = _account("Quillon Corp"), _account("Brightwater Ltd")
    v, docs = _vault(fresh["home"])

    r = client.put("/api/personal-sources", json={"wiki": {"path": str(v)}, "documents": {"folders": [{"path": str(docs)}]}})
    assert r.status_code == 200, r.text
    st = r.json()["status"]
    assert st["wiki"]["found"] and st["wiki"]["account_pages"] == 2 and st["wiki"]["people_pages"] == 2 and st["wiki"]["plays"] == 5

    dry = client.post("/api/personal-sources/sync", json={"dry_run": True}).json()
    assert dry["errors"] == [] and dry["skipped"] == []
    assert dry["matched"] == {"Quillon Corp": "Quillon Corp", "Brightwater Ltd": "Brightwater Ltd"}
    assert dry["created"]["notes"] == 2 and dry["created"]["customers"] == 2
    assert dry["documents"]["files"] == 2 and dry["wiki_index"]["pages"] == 6          # .trash is left out
    assert client.get(f"/api/accounts/{quillon['id']}/notes").json() == []

    done = client.post("/api/personal-sources/sync", json={"dry_run": False}).json()
    assert done["errors"] == [] and done["documents"]["read"] == 2 and done["wiki_index"]["embedded"] == 6
    titles = {n["title"] for n in client.get(f"/api/accounts/{quillon['id']}/notes").json()}
    assert "Wiki · Quillon Corp" in titles
    assert FakeVectors.stored[("wiki", "Kafka workshop")] == quillon["id"]                # its folder names the account
    assert FakeVectors.stored[("wiki", "Roadmap")] == brightwater["id"]
    assert FakeVectors.stored[("documents", "Call summary")] == quillon["id"]
    with SessionLocal() as db:
        from app.models.customer import Customer

        kim = db.query(Customer).filter(Customer.name == "Kim Buyer").one()
        assert [a.name for a in kim.accounts] == ["Quillon Corp"]

    wiki = client.get(f"/api/personal-sources/accounts/{quillon['id']}/wiki").json()
    assert wiki["found"] and wiki["title"] == "Quillon Corp" and [p["name"] for p in wiki["people"]] == ["Kim Buyer"]
    assert client.get("/api/personal-sources/wiki/pages/2026-09-30 Kafka workshop").json()["type"] == "meeting"   # CRLF + BOM read

    res = client.post(f"/api/personal-sources/accounts/{quillon['id']}/ask", json={"question": "Who owns the Kafka platform?"})
    assert res.status_code == 200, res.text
    prompt = fresh["seen"]["prompt"]
    assert "Kim Buyer" in prompt and "Kafka sizing" in prompt and "Quillon Corp" in prompt
    assert "Kafka retention proposal" in prompt or "6 brokers" in prompt                  # from the documents
    assert "Lee Grant" not in prompt and "Confidential" not in prompt and "Deleted Kafka" not in prompt
    assert {w["slug"] for w in res.json()["sources"]["wiki_pages"]} >= {"Kim Buyer", "2026-09-30 Kafka workshop"}

    ov = client.get(f"/api/personal-sources/accounts/{quillon['id']}/overview").json()
    assert ov["wiki_slug"] == "Quillon Corp" and ov["documents"]["count"] == 2


def test_exact_account_name_beats_a_shorter_one():
    from types import SimpleNamespace

    from app.services.personal_sources import match_account

    accounts = [SimpleNamespace(name="Siemens"), SimpleNamespace(name="Siemens Healthineers")]
    assert match_account("Siemens Healthineers", accounts).name == "Siemens Healthineers"
    assert match_account("Siemens AG", accounts).name == "Siemens"


def test_names_in_other_scripts_still_match():
    from types import SimpleNamespace

    from app.services.personal_sources import fold, match_account

    assert fold("Ростех Corp") == ["ростех", "corp"] and fold("København_A/S") == ["kobenhavn", "a", "s"]
    assert match_account("Ростех", [SimpleNamespace(name="Acme"), SimpleNamespace(name="Ростех")]).name == "Ростех"


def test_bob_database_in_a_folder_with_spaces_and_a_hash(tmp_path):
    import sqlite3

    from app.services.personal_sources import bob_tasks

    db = tmp_path / "my #1 folder" / "bob.db"
    db.parent.mkdir()
    con = sqlite3.connect(db)
    con.execute("create table tasks (id text, title text, status text, directory text, task_type text, time_archived integer, updated_at integer)")
    con.execute("insert into tasks values ('b1', 'Write the recap', 'active', '', 'normal', null, 1)")
    con.commit()
    con.close()
    assert [t["title"] for t in bob_tasks(db)] == ["Write the recap"]
    assert bob_tasks(tmp_path / "missing.db") == []


def test_accounts_are_matched_in_the_ui_not_in_a_file(fresh, tmp_path):
    """A user connects the source accounts to Bublex accounts through the API: automatic, chosen, never."""
    wiki = fresh["home"] / "w"  # sources must be inside the home folder
    (wiki / "Customers").mkdir(parents=True)
    for name in ("Hooli", "Pied Piper", "Raviga Capital"):
        (wiki / "Customers" / f"{name}.md").write_text(f"---\ntype: customer\n---\n# {name}\n\nNotes.\n")
    hooli, piper = _account("Hooli"), _account("PP Holdings")
    client.put("/api/admin/features/personal_sources", json={"enabled": True})
    r = client.put("/api/personal-sources", json={"wiki": {"path": str(wiki)}, "account_aliases": {"PP": ["Pied", "Piper"]}})
    assert r.status_code == 200 and r.json()["config"]["account_aliases"] == {"pp": ["pied", "piper"]}
    rows = {row["title"]: row for row in client.get("/api/personal-sources/account-matches").json()["sources"]}
    assert rows["Hooli"]["state"] == "auto" and rows["Hooli"]["auto"]["id"] == hooli["id"]
    assert rows["Pied Piper"]["auto"]["id"] == piper["id"]  # through the alias
    assert rows["Raviga Capital"]["state"] == "unmatched"
    amap = {rows["Raviga Capital"]["key"]: hooli["id"], rows["Hooli"]["key"]: -1}
    assert client.put("/api/personal-sources", json={"account_map": amap}).status_code == 200
    rows = {row["title"]: row for row in client.get("/api/personal-sources/account-matches").json()["sources"]}
    assert rows["Raviga Capital"]["state"] == "mapped" and rows["Hooli"]["state"] == "skipped"
    report = client.post("/api/personal-sources/sync", json={"dry_run": True}).json()
    assert "Hooli" in report["skipped"] and report["matched"].get("Raviga Capital") == "Hooli"
    assert _mcp("bublex_get_account_matches")["result"]
    assert client.put("/api/personal-sources", json={"account_map": {"x": -2}}).status_code == 422
    assert client.put("/api/personal-sources", json={"account_aliases": {"x": ["y" * 61]}}).status_code == 422


def test_team_and_role_shape_the_prompts(fresh, tmp_path):
    from app.services.monday_source import Columns, item_markdown
    from app.services.playbooks import reader

    assert reader({})["reader"] == "a seller at your company"
    assert reader({"ask": {"team": "Initech", "role": "account manager"}})["reader"] == "an account manager at Initech"
    item = {"name": "PoC", "board": "Team", "group": "", "subitems": [], "updates": [], "columns": {"Owner": "Bo Lin"}}
    assert "Initech owner" in item_markdown(item, Columns(team="Initech")) and "(Initech team board)" in item_markdown(item, Columns(team="Initech"))
    acc = _account("Hooli")
    client.put("/api/admin/features/personal_sources", json={"enabled": True})
    client.put("/api/personal-sources", json={"ask": {"team": "Initech", "role": "account manager"}})
    client.post(f"/api/personal-sources/accounts/{acc['id']}/ask", json={"question": "What is open?"})
    prompt = fresh["seen"]["prompt"]
    assert "an account manager at Initech" in prompt and "your company" not in prompt and "seller" not in prompt
    from datetime import date

    assert f"Today is {date.today().isoformat()}" in prompt


def test_questions_and_dates_in_other_languages():
    from app.services.account_brief import words
    from app.services.personal_sources import due_date

    for q, kept in (("Chi sono i contatti per il data lake?", "contatti"), ("Qui sont les contacts pour le data lake ?", "contacts"),
                    ("¿Quiénes son los contactos para el data lake?", "contactos")):
        found = words(q)
        assert {kept, "data", "lake"} <= set(found)
        assert not set(found) & {"chi", "sono", "per", "il", "qui", "sont", "les", "pour", "le", "son", "los", "para", "el"}
    assert due_date("Workshop 2026-11-03 in Rome", 2026) == "2026-11-03"
    assert due_date("Workshop am 3.11.", 2026) == "2026-11-03"


def test_next_is_never_in_the_past():
    from datetime import date, timedelta

    from app.services.monday_source import summarize_for_account

    past, future = (date.today() - timedelta(days=30)).isoformat(), (date.today() + timedelta(days=3)).isoformat()
    cache = {"boards": [{"id": "1", "name": "B", "items": [
        {"name": "Old", "group": "G", "account": "Hooli", "columns": {"Status": "Working on it", "Due date": past}},
        {"name": "Soon", "group": "G", "account": "Hooli", "columns": {"Status": "Working on it", "Due date": future}}]}]}
    assert [n["name"] for n in summarize_for_account(cache, "Hooli", {})[0]["next"]] == ["Soon"]


def test_bob_off_means_its_database_is_not_opened(fresh, monkeypatch, tmp_path):
    from app.api import personal_sources as api

    opened = []
    monkeypatch.setattr(api, "bob_tasks", lambda path: opened.append(path) or [{"id": 1}])
    db_file = tmp_path / "bob.db"
    db_file.write_bytes(b"")
    base = api.load_config()  # the runtime keys status() needs
    assert api.status({**base, "bob": {"enabled": False, "db_file": str(db_file)}})["bob"] == {"found": False, "open_tasks": 0} and not opened
    assert api.status({**base, "bob": {"enabled": True, "db_file": str(db_file)}})["bob"]["open_tasks"] == 1 and opened


def test_wiki_links_to_pages_with_spaces_stay_links(fresh):
    wiki = fresh["home"] / "notes"
    wiki.mkdir()
    (wiki / "Acme Corp.md").write_text("---\ntype: account\n---\n# Acme Corp\n\nSee [[Kim Lee]] and [[Q&A 2|the Q&A]].\n")
    (wiki / "Kim Lee.md").write_text("# Kim Lee\n")
    (wiki / "Q&A 2.md").write_text("# Q&A\n")
    client.put("/api/admin/features/personal_sources", json={"enabled": True})
    client.put("/api/personal-sources", json={"wiki": {"path": str(wiki)}})
    md = client.get("/api/personal-sources/wiki/pages/Acme%20Corp").json()["markdown"]
    assert "[Kim Lee](/wiki/Kim%20Lee)" in md and "[the Q&A](/wiki/Q%26A%202)" in md


def test_ask_accepts_a_conversation(fresh):
    acc = _account("Hooli")
    client.put("/api/admin/features/personal_sources", json={"enabled": True})
    turns = [{"question": "Prepare me to present CDC", "answer": "Start with the pain."}]
    r = client.post(f"/api/personal-sources/accounts/{acc['id']}/ask", json={"question": "Make it 5 slides", "history": turns})
    assert r.status_code == 200 and "Q: Prepare me to present CDC" in fresh["seen"]["prompt"]
    too_long = [{"question": "q", "answer": "a" * 4001}]
    assert client.post(f"/api/personal-sources/accounts/{acc['id']}/ask", json={"question": "Make it 5 slides", "history": too_long}).status_code == 422
    assert "result" in _mcp("bublex_ask_account", {"account_id": acc["id"], "question": "Make it 5 slides", "history": turns})
