"""Readers for personal sources (markdown wiki, PreSales Loop, Bob Shell). Made-up data only."""
import json
import os
import sqlite3
import tempfile
from types import SimpleNamespace

# Importing app.services loads the database settings: point them at a temp file first, never at the real database.
os.environ["DATABASE_URL"] = f"sqlite:///{os.path.join(tempfile.gettempdir(), 'bublex_personal_sources_readers.db')}"

from app.services.personal_sources import PresalesLoop, Wiki, bob_tasks, due_date, match_account  # noqa: E402


def _wiki(tmp_path):
    w = tmp_path / "wiki"
    (w / "accounts").mkdir(parents=True)
    (w / "people").mkdir()
    (w / "analyses").mkdir()
    (w / "accounts" / "acct-acme-group.md").write_text(
        "---\ntype: account\n---\n# Account: Acme Group (account group)\n\nKey contact [[person-jo-doe]].\n", encoding="utf-8")
    (w / "people" / "person-jo-doe.md").write_text(
        "---\ntype: person\n---\n# Person: Jo Doe (Acme IT)\n\nWorks at [[acct-acme-group]].\n", encoding="utf-8")
    (w / "analyses" / "next-actions.md").write_text(
        "# Next actions\n\n1. Call [[person-jo-doe]] about streaming. Then follow up.\n2. Nothing linked here.\n", encoding="utf-8")
    plays = tmp_path / "plays.json"
    plays.write_text(json.dumps({"plays": [{"name": "Demo play", "groups": [
        {"label": "Action: Demo webinar 20.10", "why": "Invite personally.", "people": ["Jo Doe"]}]}]}), encoding="utf-8")
    org = tmp_path / "org.yaml"
    org.write_text('people:\n  - id: jo\n    name: "Jo Doe"\n    title: "Data Lead"\n    unit: "X-1"\n', encoding="utf-8")
    return Wiki(w, plays, org)


def test_wiki_titles_links_and_people(tmp_path):
    wiki = _wiki(tmp_path)
    assert wiki.ok
    assert wiki.account_pages() == [{"slug": "acct-acme-group", "title": "Acme Group (account group)"}]
    assert wiki.people_of("acct-acme-group") == [{"slug": "person-jo-doe", "name": "Jo Doe", "org": "Acme IT"}]
    assert "Key contact Jo Doe (Acme IT)." in wiki.plain(wiki.text("acct-acme-group"))
    assert wiki.org_titles() == {"Jo Doe": "X-1 · Data Lead"}
    assert wiki.plays()[0]["name"] == "Demo play"


def test_wiki_next_actions(tmp_path):
    items = _wiki(tmp_path).next_actions()
    assert [i["number"] for i in items] == [1, 2]
    assert items[0]["title"] == "Call Jo Doe (Acme IT) about streaming."
    assert items[0]["links"] == ["person-jo-doe"]


def test_missing_wiki_folder_is_not_ok(tmp_path):
    assert not Wiki(tmp_path / "nope").ok


def test_match_account_words_and_alias():
    accounts = [SimpleNamespace(name="Acme Motors Group"), SimpleNamespace(name="Acme"), SimpleNamespace(name="Acme Logistics")]
    assert match_account("AM Group (account group)", accounts) is None                       # no alias configured
    assert match_account("AM Group (account group)", accounts, {"am": ["acme", "motors"]}).name == "Acme"
    assert match_account("Motors Group", accounts, {"motors": "acme"}).name == "Acme Motors Group"
    assert match_account("Acme GmbH", accounts).name == "Acme"
    assert match_account("Unknown Corp", accounts) is None


def test_due_date():
    assert due_date("Webinar 20.10 (series)", 2026) == "2026-10-20"
    assert due_date("meeting 3.6.2025", 2026) == "2025-06-03"
    assert due_date("pitch in Q4", 2026) is None


def test_presales_loop_summary(tmp_path):
    root = tmp_path / "loop"
    (root / "data").mkdir(parents=True)
    (root / "wiki" / "pages" / "goals").mkdir(parents=True)
    (root / "data" / "ledger.json").write_text(json.dumps({
        "seed": [
            {"id": "e1", "date": "2026-02-13", "account": "Acme", "type": "workshop", "outcome": "next_step", "role": "lead", "title": "Workshop"},
            {"id": "e2", "date": "2026-03-01", "account": "Acme", "type": "discovery", "outcome": "held", "role": "support", "title": "Call"},
        ],
        "todo": [{"key": "t1", "label": "Send recap", "preset": {"account": "Acme"}}],
        "planned": [["2026-11-17", "Acme", "Session 6"], ["2026-10-20", "Acme", "Session 5"]],
    }), encoding="utf-8")
    (root / "wiki" / "pages" / "goals" / "goal-skills.md").write_text("---\ntype: goal\n---\n# Skills\n\nSee [[type-workshop|workshops]].\n", encoding="utf-8")
    s = PresalesLoop(root).summary()
    assert s["found"] and s["entries"] == 2
    assert s["by_type"] == {"workshop": 1, "discovery": 1}
    assert s["by_month"] == {"2026-02": 1, "2026-03": 1}
    assert [p["title"] for p in s["planned"]] == ["Session 5", "Session 6"]
    assert s["todos"] == [{"key": "t1", "label": "Send recap", "account": "Acme"}]
    assert s["pages"][0]["title"] == "Skills" and "See workshops." in s["pages"][0]["markdown"]


def test_presales_loop_missing(tmp_path):
    assert PresalesLoop(tmp_path).summary()["found"] is False


def test_bob_tasks_read_only_and_filtered(tmp_path):
    db = tmp_path / "bob.db"
    con = sqlite3.connect(db)
    con.execute("create table tasks (id text, title text, status text, directory text, task_type text, time_archived integer, updated_at integer)")
    con.executemany("insert into tasks values (?,?,?,?,?,?,?)", [
        ("a", "Build the report", "active", "/w", "normal", None, 2),
        ("b", "Build the report", "error", "/w", "normal", None, 1),
        ("c", "", "active", "/w", "normal", None, 3),
        ("d", "Sub step", "active", "/w", "subtask", None, 4),
        ("e", "Old", "completed", "", "normal", 5, 5),
    ])
    con.commit(); con.close()
    assert bob_tasks(db) == [{"id": "a", "title": "Build the report", "status": "active", "directory": "/w"}]
    assert bob_tasks(tmp_path / "missing.db") == []


def test_wiki_browsing_links_backlinks_search(tmp_path):
    wiki = _wiki(tmp_path)
    types = {p["slug"]: p["type"] for p in wiki.pages()}
    assert types["acct-acme-group"] == "account" and types["person-jo-doe"] == "person" and types["next-actions"] == "analyses"
    md = wiki.linked(wiki.text("acct-acme-group"), lambda s: f"/wiki/{s}")
    assert "[Jo Doe (Acme IT)](/wiki/person-jo-doe)" in md and "type: account" not in md
    assert wiki.linked("See [[missing-page]] and [[person-jo-doe|Jo]].", lambda s: f"/wiki/{s}") == "See missing-page and [Jo](/wiki/person-jo-doe)."
    assert [b["slug"] for b in wiki.backlinks("person-jo-doe")] == ["acct-acme-group", "next-actions"]
    assert [p["slug"] for p in wiki.search("jo doe")][0] == "person-jo-doe"
    assert wiki.search("streaming") == [{"slug": "next-actions", "title": "Next actions", "type": "analyses"}]


def test_presales_loop_review_runs_the_tool_read_only(tmp_path):
    root = tmp_path / "loop"
    (root / "data").mkdir(parents=True)
    (root / "tools").mkdir()
    (root / "data" / "ledger.json").write_text(json.dumps({"seed": []}), encoding="utf-8")
    (root / "tools" / "loop.py").write_text(
        "import json, sys\nassert sys.argv[1:] == ['review', '--json']\n"
        "print(json.dumps({'ok': True, 'period': '2026', 'metrics': {'dn': {'n': 2, 'd': 3, 'pct': 67}},"
        " 'goals': [{'title': 'Skills', 'met': 1, 'n': 1, 'band': 'Strong', 'checks': []}], 'needs': [1, 2]}))\n", encoding="utf-8")
    assert "settings file" in PresalesLoop(root).review()["reason"]          # off unless the settings file says so
    r = PresalesLoop(root, run_review=True).review()
    assert r == {"ok": True, "period": "2026", "metrics": {"dn": {"n": 2, "d": 3, "pct": 67}},
                 "goals": [{"title": "Skills", "met": 1, "n": 1, "band": "Strong", "checks": []}], "needs": 2}
    assert PresalesLoop(tmp_path / "none", run_review=True).review()["ok"] is False
    if os.name == "posix":
        (root / "tools" / "loop.py").chmod(0o666)                          # others could change it: not run
        assert "other users" in PresalesLoop(root, run_review=True).review()["reason"]


def test_plays_apply_to_every_account_unless_limited(tmp_path):
    from app.services.personal_sources import Wiki, belongs_to

    (tmp_path / "w").mkdir()
    (tmp_path / "w" / "acct-acme.md").write_text("# Acme\n")
    plays = tmp_path / "plays.json"
    plays.write_text(json.dumps({"plays": [{"name": "Only Acme", "account": "Acme Motors"}, {"name": "General", "groups": []}]}))
    wiki = Wiki(tmp_path / "w", plays)
    assert [p["name"] for p in wiki.plays_for("Acme Motors", None)] == ["Only Acme", "General"]
    assert [p["name"] for p in wiki.plays_for("Globex Corp", None)] == ["General"]
    assert [p["name"] for p in wiki.plays_for("Anything", "acct-acme")] == ["General"]
    assert belongs_to("acct-acme", "Anything", "acct-acme") and not belongs_to("acct-acme", "Acme", None)
    assert not belongs_to("", "Acme", "acct-acme")
