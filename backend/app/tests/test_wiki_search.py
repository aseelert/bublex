"""The wiki in the Search page and My AI Bubbler: pages by words and by meaning, the pages of a personal account
stay hidden, and for one account only pages that may be used for it are found or read. Made-up data only."""
import json
import os
import sys
import tempfile

_DB_PATH = os.path.join(tempfile.gettempdir(), "bublex_wiki_search.db")
if os.path.exists(_DB_PATH):
    os.remove(_DB_PATH)
os.environ["DATABASE_URL"] = f"sqlite:///{_DB_PATH}"
os.environ["PERSONAL_SOURCES_CONFIG"] = os.path.join(tempfile.gettempdir(), "bublex_wiki_search.json")
if os.path.exists(os.environ["PERSONAL_SOURCES_CONFIG"]):
    os.remove(os.environ["PERSONAL_SOURCES_CONFIG"])
sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..")))

import pytest  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

from app.api import personal_sources as personal_sources_api  # noqa: E402
from app.api.personal_sources import obsidian_url, obsidian_vault, obsidian_vault_known  # noqa: E402
from app.database import SessionLocal, init_db  # noqa: E402
from app.main import app  # noqa: E402
from app.models.account import Account  # noqa: E402
from app.services import agent_service, wiki_search  # noqa: E402
from app.services.document_vectors import doc_key  # noqa: E402
from app.services.personal_sources import Wiki  # noqa: E402

init_db()
client = TestClient(app)

TALLGRASS, PINECREST, PRIVATE = "Tallgrass Robotics", "Pinecrest Dairy", "Morgan Family Office"


def notes_folder(root):
    """A customer wiki: account pages with their meeting notes, one page about no single account."""
    v = root / "notes"
    for name, text in ((TALLGRASS, "Builds field robots."), (PINECREST, "Runs forty dairies."), (PRIVATE, "Private matters.")):
        (v / "Customers" / name).mkdir(parents=True)
        (v / "Customers" / name / f"{name}.md").write_text(f"---\ntype: account\n---\n{text}\n")
    (v / "Customers" / TALLGRASS / "Workshop.md").write_text("We agreed a replication pilot for the robot fleet.\n")
    (v / "Customers" / PINECREST / "Review.md").write_text("Replication stays on hold until the audit is done.\n")
    (v / "Customers" / PRIVATE / "Plan.md").write_text("Replication of the family archive.\n")
    (v / "Themes").mkdir()
    (v / "Themes" / "Replication theme.md").write_text(
        f"---\ntype: theme\n---\nReplication is asked for often.\n{PINECREST} wants it after the audit.\n{TALLGRASS} wants a pilot.\n")
    return v


def knowledge_folder(root):
    """A knowledge wiki inside an Obsidian vault: no account pages."""
    k = root / "vault" / "wiki"
    (k / "features").mkdir(parents=True)
    (root / "vault" / ".obsidian").mkdir()
    (k / "features" / "Replication.md").write_text("---\ntype: feature\n---\n# Replication\n\nKeeps two sites in step. Needs a second site and a fast link.\n")
    (k / "features" / "Lineage.md").write_text("---\ntype: feature\n---\n# Lineage\n\nShows where a figure comes from, table by table.\n")
    (k / "Reference story.md").write_text(f"How replication was rolled out at {PINECREST}.\n")
    (k / "index.md").write_text("# Index\n\n- [[Replication]]\n- [[Lineage]]\n")
    return k


class Vectors:
    """Stands in for the vector store: ``hits`` are (page file, score, passage)."""
    def __init__(self, hits=()):
        self.hits = [{"key": doc_key(str(p)), "title": p.stem, "score": s, "text": t, "account_id": 0} for p, s, t in hits]

    def search_all(self, question, limit=8, per_file=1, source="wiki"):
        return self.hits[:limit]

    def search(self, question, account_id, limit=5, per_file=2, source="documents"):
        return self.hits[:limit] if source == "wiki" else []


@pytest.fixture()
def world(tmp_path):
    db = SessionLocal()
    made = [Account(name=TALLGRASS), Account(name=PINECREST), Account(name=PRIVATE, is_personal=True)]
    db.add_all(made)
    db.commit()
    wiki = Wiki(notes_folder(tmp_path), extra_folders=[knowledge_folder(tmp_path)])
    try:
        yield db, wiki, made
    finally:
        for a in made:
            db.delete(a)
        db.commit()
        db.close()


def found(db, wiki, query, vectors=None, **kw):
    return wiki_search.search(db, {"_document_vectors": vectors or Vectors()}, wiki, query, **kw)


def titles(result):
    return [p["title"] for p in result["pages"]]


def test_words_title_first_then_text_with_a_passage(world):
    db, wiki, _ = world
    res = found(db, wiki, "replication", limit=20)
    assert titles(res)[:2] == ["Replication", "Replication theme"] and res["pages"][0]["match"] == "title"
    assert {"Workshop", "Review", "Reference story"} <= set(titles(res)) and "Plan" not in titles(res)  # personal account: hidden
    hit = next(p for p in res["pages"] if p["title"] == "Workshop")
    assert hit["match"] == "words" and "replication pilot" in hit["snippet"] and hit["account"] == TALLGRASS and not hit["every_account"]
    top = res["pages"][0]
    assert top["path"] == "features/Replication.md" and top["url"] == "/wiki/Replication" and top["every_account"] and "type:" not in top["snippet"]
    assert titles(found(db, wiki, "second site link")) == ["Replication"]              # every word
    assert titles(found(db, wiki, "lineage zebra")) == ["Lineage", "Index"]            # no page has both: at least half; an index page last
    assert found(db, wiki, "zebra")["pages"] == [] and found(db, wiki, "zebra")["found"] is True


def test_personal_accounts_and_the_account_filter(world):
    db, wiki, (tall, pine, private) = world
    assert "Plan" in titles(found(db, wiki, "replication", include_private=True, limit=20))
    only = found(db, wiki, "replication", account_ids=[tall.id], limit=20)
    assert "Workshop" in titles(only) and "Review" not in titles(only) and "Replication" in titles(only)   # its pages and the general ones
    assert "Plan" in titles(found(db, wiki, "replication", account_ids=[private.id], limit=20))            # named: shown
    listed = found(db, wiki, "")
    assert listed["total"] == len(listed["pages"]) and "Plan" not in titles(listed) and PRIVATE not in titles(listed)


def test_meaning_adds_pages_the_words_do_not_find(world, tmp_path):
    db, wiki, _ = world
    lineage, replication = wiki.page("Lineage"), wiki.page("Replication")
    res = found(db, wiki, "where does a number originate", Vectors([(lineage, 0.71, "Shows where a figure comes from, table by table."),
                                                                    (replication, 0.52, "Keeps two sites in step.")]))
    assert titles(res) == ["Lineage"] and res["pages"][0]["match"] == "meaning" and res["pages"][0]["score"] == 0.71 and res["meaning"]
    assert "figure comes from" in res["pages"][0]["snippet"]
    # nothing contains the words and nothing is clearly similar: no result rather than a guess
    assert found(db, wiki, "where does a number originate", Vectors([(lineage, 0.48, "Shows where a figure comes from.")]))["pages"] == []
    # a word hit is never repeated as a meaning hit, and a meaning hit of a personal account's page stays hidden
    res = found(db, wiki, "lineage", Vectors([(lineage, 0.8, "Shows where"), (wiki.page("Plan"), 0.79, "Replication of the family archive.")]))
    assert titles(res) == ["Lineage", "Index"] and res["pages"][0]["match"] == "title"

    class Broken:
        def search_all(self, *a, **k):
            raise RuntimeError("no model")

    assert titles(found(db, wiki, "lineage", Broken())) == ["Lineage", "Index"]  # words still work


def test_one_account_only_sees_what_may_be_used_for_it(world):
    db, wiki, (tall, pine, _) = world
    res = found(db, wiki, "replication", account_id=tall.id, limit=20)
    assert {"Replication", "Workshop", "Replication theme"} <= set(titles(res))
    assert not {"Review", "Reference story", "Plan"} & set(titles(res))        # another customer's page, or a page naming one
    theme = next(p for p in res["pages"] if p["title"] == "Replication theme")
    assert PINECREST not in theme["snippet"] and "pilot" in theme["snippet"]   # without the other customer's line
    assert not {"Review", "Reference story", PINECREST} & set(titles(found(db, wiki, "", account_id=tall.id)))
    # by meaning too: a passage of another customer's page never comes through
    vec = Vectors([(wiki.page("Reference story"), 0.9, f"How replication was rolled out at {PINECREST}."),
                   (wiki.page("Lineage"), 0.8, "Shows where a figure comes from.")])
    assert titles(found(db, wiki, "origin of a number", vec, account_id=tall.id)) == ["Lineage"]
    with pytest.raises(ValueError):
        found(db, wiki, "replication", account_id=987654)


def test_open_in_obsidian_only_inside_a_vault(tmp_path):
    k, v = knowledge_folder(tmp_path), notes_folder(tmp_path)
    url = obsidian_url(k / "features" / "Replication.md")
    assert url.startswith("obsidian://open?path=") and url.endswith("features%2FReplication.md") and " " not in url
    assert obsidian_url(v / "Themes" / "Replication theme.md") is None
    assert obsidian_vault(k / "features" / "Replication.md") == str((tmp_path / "vault").resolve())  # not the wiki folder in it
    assert obsidian_vault(v / "Themes" / "Replication theme.md") is None


def test_open_in_obsidian_says_whether_obsidian_knows_the_vault(tmp_path, monkeypatch):
    """obsidian://open?path= only works for a vault Obsidian has opened before; otherwise Obsidian says "Vault not
    found" (#102, tried by hand with a page name with spaces and umlauts). Bublex reads Obsidian's vault list."""
    vault = tmp_path / "Kunden Wissen"
    (vault / ".obsidian").mkdir(parents=True)
    (vault / "wiki").mkdir()
    page = vault / "wiki" / "Übersicht Lieferkette Nord.md"
    page.write_text("# Übersicht Lieferkette Nord\n")
    url = obsidian_url(page)
    assert url.endswith("%C3%9Cbersicht%20Lieferkette%20Nord.md") and " " not in url and "Ü" not in url

    config = tmp_path / "obsidian" / "obsidian.json"
    monkeypatch.setattr(personal_sources_api, "obsidian_config_files", lambda: [config])
    assert obsidian_vault_known(page) is None                       # Obsidian not installed: nothing to say
    config.parent.mkdir()
    config.write_text('{"vaults": {"a1": {"path": "%s", "ts": 1, "open": true}}}' % (tmp_path / "Other vault"))
    assert obsidian_vault_known(page) is False                      # known vaults, but not this one
    config.write_text('{"vaults": {"a1": {"path": "%s", "ts": 1}}}' % vault)
    assert obsidian_vault_known(page) is True
    config.write_text("not json")
    assert obsidian_vault_known(page) is None


def _mcp(name, arguments=None):
    r = client.post("/mcp", json={"jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": {"name": name, "arguments": arguments or {}}})
    assert r.status_code == 200, r.text
    return r.json()["result"]


def test_rest_mcp_and_the_bubbler(world, tmp_path, monkeypatch):
    db, _, (tall, pine, _) = world
    monkeypatch.setattr(personal_sources_api, "obsidian_config_files", lambda: [tmp_path / "no-obsidian.json"])  # never the real one
    os.environ["BUBLEX_SOURCE_ROOTS"] = str(tmp_path)  # test folders live outside the home folder
    before = client.get("/api/personal-sources").json()  # other test files share this process and its settings file
    client.put("/api/admin/features/personal_sources", json={"enabled": False})
    assert client.get("/api/personal-sources/wiki/search?q=replication").status_code == 403
    assert "bublex_search_wiki" not in agent_service.active_tool_names("local") and "WIKI:" not in agent_service.system_prompt("local")
    assert len(agent_service.active_tool_names("local")) == 25
    try:
        assert client.put("/api/admin/features/personal_sources", json={"enabled": True}).status_code == 200
        cfg = {"wiki": {"path": str(tmp_path / "notes"), "extra_paths": [str(tmp_path / "vault" / "wiki")]}}
        assert client.put("/api/personal-sources", json=cfg).status_code == 200
        res = client.get("/api/personal-sources/wiki/search", params={"q": "replication", "limit": 20}).json()
        assert titles(res)[0] == "Replication" and "Plan" not in titles(res) and res["total"] == len(res["pages"])
        res = client.get("/api/personal-sources/wiki/search", params={"q": "replication", "account_ids": str(pine.id), "limit": 20}).json()
        assert "Review" in titles(res) and "Workshop" not in titles(res)
        assert client.get("/api/personal-sources/wiki/search", params={"q": "x", "account_ids": "a,b"}).status_code == 422
        assert client.get("/api/personal-sources/wiki/search", params={"q": "x", "account_id": 987654}).status_code == 404

        page = client.get("/api/personal-sources/wiki/pages/Replication").json()
        assert page["obsidian_url"].startswith("obsidian://open?path=") and page["url"] == "/wiki/Replication"
        assert page["obsidian_vault_known"] is None                     # no Obsidian vault list on this test machine
        workshop = client.get("/api/personal-sources/wiki/pages/Workshop").json()
        assert page["obsidian_vault"] == str((tmp_path / "vault").resolve()) and workshop["obsidian_vault"] is None
        assert workshop["obsidian_url"] is None and workshop["obsidian_vault_known"] is None
        assert client.get("/api/personal-sources/wiki/pages/Review", params={"account_id": tall.id}).status_code == 404
        theme = client.get("/api/personal-sources/wiki/pages/Replication%20theme", params={"account_id": tall.id}).json()
        assert PINECREST not in theme["markdown"] and "pilot" in theme["markdown"]

        hits = _mcp("bublex_search_wiki", {"query": "replication", "account_id": tall.id, "limit": 20})["structuredContent"]
        assert "Workshop" in titles(hits) and "Review" not in titles(hits) and all(p["snippet"] for p in hits["pages"])
        mcp_page = _mcp("bublex_get_wiki_page", {"slug": "Replication"})["structuredContent"]
        assert not [key for key in mcp_page if key.startswith("obsidian")]
        assert _mcp("bublex_get_wiki_page", {"slug": "Review", "account_id": tall.id}).get("isError") is True

        # My AI Bubbler: the wiki tools are part of the local default while Personal sources is on
        names = agent_service.active_tool_names("local")
        assert {"bublex_search_wiki", "bublex_get_wiki_page"} <= set(names) and len(names) == 27 == agent_service.MAX_TOOLS  # the small preset fills the recommended most
        assert "WIKI:" in agent_service.system_prompt("local")
        text, ok = agent_service.run_tool(db, "bublex_search_wiki", {"query": "replication", "limit": 20})
        assert ok and "Workshop" in text and "Review" in text and "Plan" not in text
        # the Account Bubbler: pinned to its account, whatever the model writes
        token = agent_service.ACCOUNT_SCOPE.set(tall.id)
        try:
            spec = next(s for s in agent_service.tool_specs("local") if s["name"] == "bublex_search_wiki")
            assert "account_id" not in spec["schema"]["properties"]
            text, ok = agent_service.run_tool(db, "bublex_search_wiki", {"query": "replication", "account_id": pine.id, "limit": 20})
            assert ok and "Workshop" in text and "Review" not in text and "Reference story" not in text
            text, ok = agent_service.run_tool(db, "bublex_get_wiki_page", {"slug": "Review"})
            assert not ok or "not available for this account" in text
            assert "robot fleet" in agent_service.run_tool(db, "bublex_get_wiki_page", {"slug": "Workshop"})[0]
        finally:
            agent_service.ACCOUNT_SCOPE.reset(token)
    finally:  # leave the switch and the wiki folders as they were
        wiki = (before.get("config") or {}).get("wiki") or {}
        client.put("/api/personal-sources", json={"wiki": {"path": wiki.get("path", ""), "extra_paths": wiki.get("extra_paths", [])}})
        client.put("/api/admin/features/personal_sources", json={"enabled": bool(before.get("enabled"))})


def test_ranking_word_starts_and_clean_passages(world):
    db, wiki, _ = world
    (wiki.folder / "Costs.md").write_text("| Need | Answer |\n| --- | --- |\n| Foresee the cost | See the table |\n\n- First point\n")
    wiki = Wiki(wiki.folder, extra_folders=[wiki.page("Lineage").parents[1]])
    assert titles(found(db, wiki, "replic"))[0] == "Replication"                       # the start of a word is enough
    hit = found(db, wiki, "see")["pages"]
    assert [p["title"] for p in hit] == ["Costs"] and "|" not in hit[0]["snippet"] and "---" not in hit[0]["snippet"]
    assert "Foresee the cost See the table First point" in hit[0]["snippet"]
    # a page found by meaning comes before pages with only some of the words; an index page never counts by meaning
    vec = Vectors([(wiki.page("index"), 0.9, "Replication Lineage"), (wiki.page("Lineage"), 0.6, "Shows where a figure comes from.")])
    res = found(db, wiki, "second zebra", vec)
    assert [(p["title"], p["match"]) for p in res["pages"]] == [("Lineage", "meaning"), ("Replication", "some_words")]
    # pages hold all the words: an extra page by meaning must be clearly similar
    weak = Vectors([(wiki.page("Lineage"), 0.48, "Shows where a figure comes from.")])
    assert "Lineage" not in titles(found(db, wiki, "replication", weak, limit=20))


# ── My AI Bubbler opens the page when the passage does not hold the full answer (issue #99) ─────────────────

from contextlib import contextmanager  # noqa: E402


@contextmanager
def wiki_configured(tmp_path):
    """Personal sources on, the test folders as the wiki; afterwards the switch and folders as they were. The server
    keeps a wiki for a minute per configuration: it is dropped here, so a page written between two uses is read."""
    from app.api import personal_sources as api

    os.environ["BUBLEX_SOURCE_ROOTS"] = str(tmp_path)
    before = client.get("/api/personal-sources").json()
    api._wiki_cache.clear()
    try:
        assert client.put("/api/admin/features/personal_sources", json={"enabled": True}).status_code == 200
        cfg = {"wiki": {"path": str(tmp_path / "notes"), "extra_paths": [str(tmp_path / "vault" / "wiki")]}}
        assert client.put("/api/personal-sources", json=cfg).status_code == 200
        yield
    finally:
        wiki = (before.get("config") or {}).get("wiki") or {}
        restored = client.put("/api/personal-sources", json={"wiki": {"path": wiki.get("path", ""), "extra_paths": wiki.get("extra_paths", [])}})
        if restored.status_code != 200:  # the folders of an earlier test file are gone or outside the allowed roots
            client.put("/api/personal-sources", json={"wiki": {"path": "", "extra_paths": []}})
        client.put("/api/admin/features/personal_sources", json={"enabled": bool(before.get("enabled"))})
        api._wiki_cache.clear()


LONG_DETAIL = "The link between the two sites must carry at least 10 Gbit per second."


def long_page(tmp_path):
    """A knowledge page whose answer is spread over the page: the detail stands far below the first match."""
    filler = " ".join(f"Replication step {i} keeps the second site in step with the first one." for i in range(60))
    (tmp_path / "vault" / "wiki" / "features" / "Replication setup.md").write_text(
        f"---\ntype: feature\n---\n# Replication setup\n\nReplication setup needs a second site.\n\n{filler}\n\n## Limits\n\n{LONG_DETAIL}\n")


def scripted(monkeypatch, replies):
    """A fake model: each call returns the next reply (a dict or a function of the transcript)."""
    seen = []

    def turn(provider, system, transcript, specs):
        seen.append({"system": system, "transcript": list(transcript), "tools": [s["name"] for s in specs]})
        reply = replies.pop(0)
        return reply(transcript) if callable(reply) else reply

    monkeypatch.setitem(agent_service._TURNS, "ollama", turn)
    return seen


def bubbler(db, question):
    from app.services.agent_service import resolve_provider

    return agent_service.run(db, resolve_provider(None, "fake", db), [{"role": "user", "content": question}])


def test_passage_of_the_best_hit_and_whole_page(world, tmp_path):
    db, wiki, _ = world
    res = found(db, wiki, "lineage")
    best = res["pages"][0]
    assert best["title"] == "Lineage" and best["whole_page"] is True and "table by table" in best["passage"]
    assert "passage" not in res["pages"][1]                                              # only the best hit
    long_page(tmp_path)
    wiki = Wiki(wiki.folder, extra_folders=[tmp_path / "vault" / "wiki"])
    best = found(db, wiki, "replication setup")["pages"][0]
    assert best["title"] == "Replication setup" and best["whole_page"] is False and LONG_DETAIL not in best["passage"]
    assert len(best["passage"]) > len(best["snippet"]) and found(db, wiki, "")["pages"][0].get("passage") is None


def test_bubbler_opens_the_page_when_the_passage_is_cut(world, tmp_path, monkeypatch):
    db, _, _ = world
    long_page(tmp_path)

    def from_page(transcript):
        page = next(t["content"] for t in reversed(transcript) if t["role"] == "tool" and t["name"] == "bublex_get_wiki_page")
        assert LONG_DETAIL in page
        return {"content": f"Replication needs a second site. {LONG_DETAIL} See [Replication setup](/wiki/Replication%20setup).", "tool_calls": []}

    seen = scripted(monkeypatch, [
        {"content": "", "tool_calls": [{"id": "s1", "name": "bublex_search_wiki", "arguments": {"query": "replication setup"}}]},
        {"content": "Replication needs a second site.", "tool_calls": []},                     # from the passage only
        {"content": "", "tool_calls": [{"id": "p1", "name": "bublex_get_wiki_page", "arguments": {"slug": "Replication setup"}}]},
        from_page,
    ])
    with wiki_configured(tmp_path):
        out = bubbler(db, "What does replication need?")
    assert [s["tool"] for s in out["steps"]] == ["bublex_search_wiki", "bublex_get_wiki_page"]
    assert out["status"] == "done" and LONG_DETAIL in out["answer"]
    assert "WIKI:" in seen[0]["system"] and "whole_page" in seen[0]["system"]
    search = json.loads(out["steps"][0]["result"])
    assert search["pages"][0]["whole_page"] is False and "bublex_get_wiki_page" in search["next_step"]
    # the reminder went with the one request after the answer from the passage, and only with that one
    assert ["WIKI CHECK" in s["system"] for s in seen] == [False, False, True, False]
    assert 'slug "Replication setup"' in seen[2]["system"]
    # the draft answer from the passage is not kept in the conversation
    assert not any(t["role"] == "assistant" and t.get("content") == "Replication needs a second site." for t in out["transcript"])


def test_bubbler_is_not_reminded_when_the_passage_is_the_whole_page_or_the_page_was_read(world, tmp_path, monkeypatch):
    db, _, _ = world
    seen = scripted(monkeypatch, [
        {"content": "", "tool_calls": [{"id": "s1", "name": "bublex_search_wiki", "arguments": {"query": "lineage"}}]},
        {"content": "Lineage shows where a figure comes from.", "tool_calls": []},
    ])
    with wiki_configured(tmp_path):
        out = bubbler(db, "What is lineage?")
    assert out["status"] == "done" and len(seen) == 2 and [s["tool"] for s in out["steps"]] == ["bublex_search_wiki"]
    assert "next_step" not in json.loads(out["steps"][0]["result"])

    long_page(tmp_path)
    seen = scripted(monkeypatch, [
        {"content": "", "tool_calls": [{"id": "s1", "name": "bublex_search_wiki", "arguments": {"query": "replication setup"}}]},
        {"content": "Short answer.", "tool_calls": []},
        {"content": "Short answer again.", "tool_calls": []},       # the model keeps its answer: asked once, then accepted
    ])
    with wiki_configured(tmp_path):
        out = bubbler(db, "What does replication need?")
    assert out["status"] == "done" and out["answer"] == "Short answer again." and len(seen) == 3
