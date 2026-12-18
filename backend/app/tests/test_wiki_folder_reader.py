"""A wiki is any folder of markdown files: an Obsidian vault, a MkDocs docs folder or plain notes. Links in every
common form are followed, two files with one name are both read, and the folder check reports what was found.
Made-up data only."""
import os
import sys
import tempfile
from pathlib import Path

_DB_PATH = os.path.join(tempfile.gettempdir(), "bublex_wiki_folder_reader.db")
if os.path.exists(_DB_PATH):
    os.remove(_DB_PATH)
os.environ["DATABASE_URL"] = f"sqlite:///{_DB_PATH}"
os.environ["PERSONAL_SOURCES_CONFIG"] = os.path.join(tempfile.gettempdir(), "bublex_wiki_folder_reader.json")
if os.path.exists(os.environ["PERSONAL_SOURCES_CONFIG"]):
    os.remove(os.environ["PERSONAL_SOURCES_CONFIG"])
sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..")))

from fastapi.testclient import TestClient  # noqa: E402

from app.database import SessionLocal, init_db  # noqa: E402
from app.main import app  # noqa: E402
from app.models.account import Account  # noqa: E402
from app.services.account_brief import ask  # noqa: E402
from app.services.personal_sources import PresalesLoop, Wiki  # noqa: E402

init_db()
client = TestClient(app)


def href(slug):
    return f"/wiki/{slug}"


def obsidian_vault(root):
    """A knowledge vault the way Obsidian writes it: links with folders, parts, labels, embeds, and no "# " titles."""
    v = root / "vault"
    for d in ("products", "features", "answers", ".obsidian", "_bases"):
        (v / d).mkdir(parents=True)
    (v / ".obsidian" / "notes.md").write_text("Obsidian's own file, never a page.\n")
    (v / "_bases" / "Features.base").write_text("views: []\n")
    (v / "index.md").write_text("# Index\n\n- [[products/Stream Hub]]\n- [[features/Lineage|Lineage feature]]\n- [[Features.base]]\n")
    (v / "products" / "Stream Hub.md").write_text(
        "---\ntype: product\nproducts: [Stream Hub]\n---\nEvent streaming. See [[features/Lineage#Limits|its limits]], "
        "[[lineage]] and [[features/Lineage#Limits]].\n\n| Question | Answer |\n| --- | --- |\n| Cost | [[answers/A 1 Cost\\|A 1]] |\n\n"
        "![[features/Lineage]]\n![[diagram.png]]\n[[Not written yet]] and [[features/Missing]].\n")
    (v / "features" / "Lineage.md").write_text("---\ntype: feature\nrating: yes\n---\nShows where data comes from. [[#Limits]]\n\n## Limits\n\nNo column level.\n")
    (v / "answers" / "A 1 Cost.md").write_text("---\ntype: answer\n---\nPriced per node. Part of [[Stream Hub]].\n")
    return v


def test_obsidian_links_are_followed_in_every_form(tmp_path):
    w = Wiki(obsidian_vault(tmp_path))
    assert set(w.slugs("")) == {"index", "Stream Hub", "Lineage", "A 1 Cost"}           # .obsidian and .base are no pages
    assert w.title("Stream Hub") == "Stream Hub"                                         # no heading: the file name
    assert w.targets(w.text("Stream Hub"), "Stream Hub") == ["Lineage", "Lineage", "Lineage", "A 1 Cost", "Lineage"]
    md = w.linked(w.text("Stream Hub"), href, "Stream Hub")
    assert "[its limits](/wiki/Lineage)" in md and "[Lineage](/wiki/Lineage)" in md       # folder, part and label; lower case
    assert "[Lineage › Limits](/wiki/Lineage)" in md                                     # a part without a label
    assert "| Cost | [A 1](/wiki/A 1 Cost) |" in md                                      # "\|" inside a table
    assert "diagram.png" in md and "![[" not in md                                       # a picture: its name, no broken embed
    assert "Not written yet and Missing." in md                                          # pages that do not exist: plain text
    assert "type: product" not in md
    assert w.plain(w.text("Lineage"), "Lineage").startswith("Shows where data comes from. Limits")
    assert [b["slug"] for b in w.backlinks("Lineage")] == ["Stream Hub", "index"]
    assert [b["slug"] for b in w.backlinks("A 1 Cost")] == ["Stream Hub"]
    assert w.resolve("features/Missing") is None and w.resolve("other/Lineage") is None  # the folder has to fit
    assert w.resolve("vault/features/Lineage") == "Lineage"                               # written from the vault's top


def mkdocs_folder(root):
    """A docs folder the way MkDocs and GitHub write it: an index.md per folder and ordinary markdown links."""
    d = root / "docs"
    (d / "guide" / "img").mkdir(parents=True)
    (d / "reference").mkdir()
    (d / "index.md").write_text("# Stream Hub docs\n\nStart with the [guide](guide/index.md) or the [limits](reference/limits.md#nodes).\n"
                                "More on the [web](https://example.com/a.md) and by [mail](mailto:docs@example.com).\n")
    (d / "guide" / "index.md").write_text("---\ntitle: Guide\n---\nBack [home](../index.md). Next: [set up](<set up.md>) or [again](set%20up.md \"Set up\").\n")
    (d / "guide" / "set up.md").write_text("# Set up\n\n![Screen](img/screen.png)\n\nSee the [limits](../reference/limits.md), the [guide](index.md) "
                                           "and the [plan](plan.md). ![Logo](https://example.com/logo.png)\n")
    (d / "reference" / "index.md").write_text("# Reference\n\n[Limits](limits.md)\n")
    (d / "reference" / "limits.md").write_text("# Limits\n\n## Nodes\n\nAt most 12 nodes.\n")
    return d


def test_markdown_links_and_files_with_the_same_name(tmp_path):
    w = Wiki(mkdocs_folder(tmp_path))
    # three files are called index.md: the top one keeps the short name, the others are known by folder and name
    assert set(w.slugs("")) == {"index", "guide/index", "reference/index", "set up", "limits"}
    assert w.title("guide/index") == "Guide" and w.title("reference/index") == "Reference" and w.path("limits") == "reference/limits"
    home = w.linked(w.text("index"), href, "index")
    assert "[guide](/wiki/guide/index)" in home and "[limits](/wiki/limits)" in home
    assert "[web](https://example.com/a.md)" in home and "[mail](mailto:docs@example.com)" in home  # the web stays the web
    guide = w.linked(w.text("guide/index"), href, "guide/index")
    assert "[home](/wiki/index)" in guide and "[set up](/wiki/set up)" in guide and "[again](/wiki/set up)" in guide
    setup = w.linked(w.text("set up"), href, "set up")
    assert "[guide](/wiki/guide/index)" in setup          # index.md next to the page, not the one at the top
    assert "the plan." in setup                           # a page that does not exist: its label
    assert "Screen" in setup and "img/screen.png" not in setup and "![Logo](https://example.com/logo.png)" in setup
    assert [b["slug"] for b in w.backlinks("limits")] == ["index", "reference/index", "set up"]
    assert w.search("nodes")[0]["slug"] == "limits"


def test_folder_check_reports_what_is_read(tmp_path):
    vault, docs_folder = obsidian_vault(tmp_path), mkdocs_folder(tmp_path)
    rep = Wiki(vault).check()
    assert rep["found"] and rep["pages"] == 4 and rep["account_pages"] == 0 and rep["for_every_account"] == 4
    assert rep["folders"] == [{"name": "vault", "pages": 4, "extra": False, "kind": "knowledge"}]
    assert {t["type"]: t["pages"] for t in rep["types"]} == {"product": 1, "feature": 1, "answer": 1, "page": 1}
    links = rep["links"]
    assert (links["total"], links["found"], links["missing"], links["files"]) == (10, 8, 2, 2)
    assert {e["link"] for e in links["examples"]} == {"Not written yet", "features/Missing"} and links["examples"][0]["page"] == "Stream Hub"
    assert rep["meta_pages"] == 1 and rep["without_type"] == 1
    props = {p["name"]: p for p in rep["properties"]}
    assert props["type"]["used"] and props["type"]["pages"] == 3 and not props["products"]["used"]

    docs = Wiki(docs_folder).check()
    assert docs["same_name"]["names"] == 1 and docs["same_name"]["examples"] == [{"name": "index", "pages": ["index", "guide/index", "reference/index"]}]
    assert docs["links"]["missing"] == 1 and docs["links"]["examples"][0]["link"] == "plan.md"

    both = Wiki(vault, extra_folders=[docs_folder])
    assert [Path(p).relative_to(tmp_path).as_posix() for p in both.unread] == ["docs/index.md"]  # same name and path as the vault's index
    assert both.check()["unread_count"] == 1 and "guide/index" in both.slugs("")


def test_links_inside_code_are_examples_not_links(tmp_path):
    (tmp_path / "w").mkdir()
    (tmp_path / "w" / "Guide.md").write_text("Write `[[Page name]]` or:\n\n```\n[[Another page]]\n[x](y.md)\n```\n\nThen see [[Guide]].\n")
    w = Wiki(tmp_path / "w")
    assert w.check()["links"]["total"] == 1 and w.check()["links"]["missing"] == 0
    assert "`[[Page name]]`" in w.linked(w.text("Guide"), href, "Guide") and "[[Another page]]" in w.plain(w.text("Guide"))


def test_the_example_wiki_of_the_demo_reads_as_documented():
    """scripts/demo/example_wiki/Knowledge is what the docs and the folder-check screenshot show."""
    folder = Path(__file__).resolve().parents[3] / "scripts" / "demo" / "example_wiki" / "Knowledge"
    rep = Wiki(folder).check()
    assert (rep["pages"], rep["account_pages"], rep["for_every_account"]) == (11, 0, 11)
    assert rep["folders"] == [{"name": "Knowledge", "pages": 11, "extra": False, "kind": "knowledge"}]
    assert (rep["links"]["total"], rep["links"]["found"]) == (28, 27) and rep["links"]["examples"][0]["link"] == "Sizing guide"
    assert rep["links"]["files"] == 1  # the diagram on the Stream Hub page (attachments/)
    assert rep["same_name"]["examples"] == [{"name": "index", "pages": ["index", "guide/index"]}]


def test_a_folder_with_account_pages_is_no_knowledge_folder(tmp_path):
    v = tmp_path / "notes"
    (v / "Customers").mkdir(parents=True)
    (v / "Customers" / "Acme Retail.md").write_text("Retailer.\n")
    (v / "How we price.md").write_text("Per node.\n")
    w = Wiki(v, extra_folders=[obsidian_vault(tmp_path)])
    assert not w.knowledge_folder("How we price") and w.knowledge_folder("Lineage")
    assert [f["kind"] for f in w.check()["folders"]] == ["accounts", "knowledge"]


class NoVectors:  # never the real vector store
    def search(self, *a, **k):
        return []


def _context(db, account, wiki, question):
    seen = {}
    ask(db, account, {"_document_vectors": NoVectors()}, wiki, PresalesLoop(wiki.folder / "none"), question, chat=lambda p: seen.setdefault("p", p) or "ok")
    return seen["p"].split("Context:", 1)[1]


def test_knowledge_pages_reach_every_account_but_name_no_other_customer(tmp_path):
    v = obsidian_vault(tmp_path)
    (v / "features" / "Replication.md").write_text("---\ntype: feature\n---\nReplication across sites, as built for Bluefield Energy.\n")
    (v / "Flat note.md").write_text("Replication needs two sites at least.\n")
    wiki = Wiki(v)
    db = SessionLocal()
    try:
        acme, bluefield = Account(name="Acme Retail"), Account(name="Bluefield Energy")
        db.add_all([acme, bluefield]); db.commit()
        ctx = _context(db, acme, wiki, "Does it show lineage, and how does replication work?")
        assert "Shows where data comes from" in ctx                      # a feature page: knowledge for every account
        assert "needs two sites" in ctx                                  # a page without a type at the top of the folder
        assert "Bluefield" not in ctx                                    # names another customer: left out
        assert "Features.base" not in ctx                                # the index is no knowledge
        assert "as built for Bluefield Energy" in _context(db, bluefield, wiki, "How does replication work?")
        assert client.put("/api/admin/features/personal_sources_knowledge_pages", json={"enabled": False}).status_code == 200
        off = _context(db, acme, wiki, "Does it show lineage, and how does replication work?")
        assert "Shows where data comes from" not in off and "Event streaming" in _context(db, acme, wiki, "What is Stream Hub?")  # only topic pages
    finally:
        client.put("/api/admin/features/personal_sources_knowledge_pages", json={"enabled": True})
        db.close()


def _mcp(name, arguments=None):
    r = client.post("/mcp", json={"jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": {"name": name, "arguments": arguments or {}}})
    assert r.status_code == 200, r.text
    return r.json()["result"]["structuredContent"]


def test_check_and_pages_over_rest_and_mcp(tmp_path):
    os.environ["BUBLEX_SOURCE_ROOTS"] = str(tmp_path)  # test folders live outside the home folder
    before = client.get("/api/personal-sources").json()  # other test files share this process and its settings file
    client.put("/api/admin/features/personal_sources", json={"enabled": False})
    assert client.get("/api/personal-sources/wiki/check").status_code == 403  # switched off
    try:
        assert client.put("/api/admin/features/personal_sources", json={"enabled": True}).status_code == 200
        assert client.put("/api/personal-sources", json={"wiki": {"path": "", "extra_paths": []}}).status_code == 200
        assert client.get("/api/personal-sources/wiki/check").json() == {"found": False, "reason": "No wiki folder is chosen yet."}
        assert client.put("/api/personal-sources", json={"wiki": {"path": str(mkdocs_folder(tmp_path))}}).status_code == 200
        assert client.get("/api/personal-sources").json()["status"]["wiki"]["pages"] == 5
        rep = client.get("/api/personal-sources/wiki/check").json()
        assert rep["pages"] == 5 and rep["links"]["missing"] == 1 and rep["folders"][0]["kind"] == "knowledge"
        assert any("knowledge folder" in n for n in rep["notes"]) and any("used more than once" in n for n in rep["notes"])
        page = client.get("/api/personal-sources/wiki/pages/guide%2Findex").json()
        assert page["title"] == "Guide" and page["path"] == "guide/index.md" and "(/wiki/set%20up)" in page["markdown"]
        assert "(/wiki/guide%2Findex)" in client.get("/api/personal-sources/wiki/pages/set%20up").json()["markdown"]
        assert client.get("/api/personal-sources/wiki/pages/guide%2Fnope").status_code == 404
        assert _mcp("bublex_check_wiki")["links"]["found"] == rep["links"]["found"]
        assert _mcp("bublex_get_wiki_page", {"slug": "guide/index"})["path"] == "guide/index.md"
        (tmp_path / "docs" / "guide" / "plan.md").write_text("# Plan\n")  # the check reads the folder again, at once
        assert client.get("/api/personal-sources/wiki/check").json()["links"]["missing"] == 0
    finally:  # leave the switch and the wiki folders as they were
        wiki = (before.get("config") or {}).get("wiki") or {}
        client.put("/api/personal-sources", json={"wiki": {"path": wiki.get("path", ""), "extra_paths": wiki.get("extra_paths", [])}})
        client.put("/api/admin/features/personal_sources", json={"enabled": bool(before.get("enabled"))})
