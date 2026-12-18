"""Products and tags linked to wiki pages (issue #100): a product name or tag is matched to the title of a general wiki
page with the rules of account names; the page lists the notes that name it, within what the user may see (personal
accounts only on request, sensitive notes by title and tags only, title only). Bublex writes nothing into the folder.
Made-up data only."""
import os
import sys
import tempfile

_DB_PATH = os.path.join(tempfile.gettempdir(), "bublex_wiki_topics.db")
if os.path.exists(_DB_PATH):
    os.remove(_DB_PATH)
os.environ["DATABASE_URL"] = f"sqlite:///{_DB_PATH}"
os.environ["PERSONAL_SOURCES_CONFIG"] = os.path.join(tempfile.gettempdir(), "bublex_wiki_topics.json")
if os.path.exists(os.environ["PERSONAL_SOURCES_CONFIG"]):
    os.remove(os.environ["PERSONAL_SOURCES_CONFIG"])
sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..")))

from datetime import date, datetime, timezone  # noqa: E402

import pytest  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

from app.database import SessionLocal, init_db  # noqa: E402
from app.main import app  # noqa: E402
from app.models.account import Account  # noqa: E402
from app.models.note import Note, NoteTag  # noqa: E402
from app.models.product_highlight import ProductHighlight  # noqa: E402
from app.services import agent_service, wiki_topics  # noqa: E402
from app.services.personal_sources import Wiki  # noqa: E402

init_db()
client = TestClient(app)

ACME, BLUEFIELD, PRIVATE, OLD = "Acme Retail", "Bluefield Energy", "Morgan Family Office", "Harbor Insurance"


def write(path, text):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(text)


def folders(root):
    """A knowledge wiki (products, features, answers) and a customer wiki with an account page, a page of that
    customer named like a product, and a personal account's page named like a tag."""
    k = root / "knowledge"
    write(k / "products" / "Stream Hub.md", "---\ntype: product\n---\n# Stream Hub\n\nEvent streaming.\n")
    write(k / "products" / "Stream Hub pricing.md", "# Stream Hub pricing\n\nPer node.\n")
    write(k / "products" / "Data Catalog.md", "---\ntype: product\n---\n# The Data Catalog\n\nFinds tables.\n")
    write(k / "features" / "Replication.md", "---\ntype: feature\n---\n# Replication\n\nTwo sites.\n")
    write(k / "answers" / "A 1 Pricing model.md", "---\ntype: answer\n---\n# A 1 Pricing model\n\nPer node and year.\n")
    write(k / "index.md", "# Lineage\n\nThe index page is never the page of a tag.\n")
    c = root / "customers"
    write(c / "Customers" / ACME / f"{ACME}.md", "---\ntype: account\n---\nRetailer.\n")
    write(c / "Customers" / ACME / "Stream Hub rollout.md", "# Stream Hub\n\nAcme's own rollout plan.\n")
    write(c / "Customers" / PRIVATE / f"{PRIVATE}.md", "---\ntype: account\n---\nPrivate.\n")
    write(c / "Customers" / PRIVATE / "Kitchen.md", "# Kitchen\n\nThe family kitchen.\n")
    return c, k


@pytest.fixture()
def world(tmp_path):
    db = SessionLocal()
    acme, blue, private, old = Account(name=ACME), Account(name=BLUEFIELD), Account(name=PRIVATE, is_personal=True), \
        Account(name=OLD, archived_at=datetime.now(timezone.utc))
    db.add_all([acme, blue, private, old])
    products = [ProductHighlight(product_name="Stream Hub"), ProductHighlight(product_name="Data Catalog"),
                ProductHighlight(product_name="Kafka Connect"), ProductHighlight(product_name="FlowMax", is_competitor=True)]
    db.add_all(products)
    db.commit()

    def note(acc, title, content="", tags=(), day=1, **kw):
        n = Note(account_id=acc.id, title=title, content=content, due_date=date(2026, 12, day), **kw)
        db.add(n)
        db.commit()
        for t in tags:
            db.add(NoteTag(note_id=n.id, tag_name=t))
        db.commit()
        return n

    n = {
        "workshop": note(acme, "Workshop", "We showed **Stream Hub** to the team.", tags=["Replication"], day=10),
        "tagged": note(blue, "Call", "Nothing about it in the text.", tags=["stream hub"], day=12),
        "hubble": note(blue, "Telescope", "The Stream Hubble is something else.", day=13),
        "secret_text": note(acme, "Board meeting", "Stream Hub budget is cut.", is_sensitive=True, day=14),
        "secret_title": note(acme, "Stream Hub budget", "Numbers.", is_sensitive=True, day=15),
        "private": note(private, "Home", "Stream Hub at home.", day=16),
        "archived": note(acme, "Old", "Stream Hub long ago.", is_archived=True, day=2),
        "old_account": note(old, "Gone", "Stream Hub at a former customer.", day=3),
        "kitchen": note(acme, "Kitchen tour", "", tags=["Kitchen", "dc"], day=4),
    }
    c, k = folders(tmp_path)
    try:
        yield db, Wiki(c, extra_folders=[k]), {"acme": acme, "blue": blue, "private": private}, n
    finally:
        for x in n.values():
            db.delete(x)
        for x in products + [acme, blue, private, old]:
            db.delete(x)
        db.commit()
        db.close()


def by_name(rows):
    return {r["name"]: r["slug"] for r in rows}


def test_products_and_tags_find_their_page_by_the_rules_of_account_names(world):
    db, wiki, _, _ = world
    found = wiki_topics.topics(db, {"account_aliases": {"dc": ["catalog"]}}, wiki)
    products = by_name(found["products"])
    assert products == {"Stream Hub": "Stream Hub", "Data Catalog": "Data Catalog"}       # same words beat a longer title
    assert "Kafka Connect" not in products and "FlowMax" not in products                  # no page: no link
    row = next(r for r in found["products"] if r["name"] == "Stream Hub")
    assert row["url"] == "/wiki/Stream%20Hub" and row["title"] == "Stream Hub" and row["is_competitor"] is False
    tags = by_name(found["tags"])
    assert tags["Replication"] == "Replication" and tags["stream hub"] == "Stream Hub"     # upper and lower case
    assert tags["dc"] == "Data Catalog"                                                    # an alias of the settings
    assert "Kitchen" not in tags                                                           # a personal account's page
    # a customer's page named like the product is never its page; an index page is never a tag's page
    assert "Stream Hub rollout" not in products.values() and "index" not in tags.values()
    pricing = wiki_topics.match_names(wiki, wiki_topics.topic_pages(db, {}, wiki), ["pricing", "Stream Hub Pricing", "zebra"])
    assert pricing == {"pricing": "A 1 Pricing model", "Stream Hub Pricing": "Stream Hub pricing"}


def test_a_title_with_every_word_of_the_name_beats_a_shorter_generic_page(tmp_path):
    """Review of #100: product "Kafka Connect" opens "Kafka Connect setup", not the shorter, more general "Kafka";
    without such a page the general one is still the fallback."""
    k = tmp_path / "knowledge"
    write(k / "Kafka.md", "# Kafka\n\nThe event log.\n")
    write(k / "Kafka Connect setup.md", "# Kafka Connect setup\n\nConnectors.\n")
    write(k / "Data.md", "# Data\n\nGeneral.\n")
    wiki = Wiki(k)
    pages = ["Data", "Kafka", "Kafka Connect setup"]
    assert wiki_topics.match_names(wiki, pages, ["Kafka Connect", "Kafka", "Nimbus Data Platform", "Kafka Streams"]) == {
        "Kafka Connect": "Kafka Connect setup", "Kafka": "Kafka", "Nimbus Data Platform": "Data", "Kafka Streams": "Kafka"}


def test_the_page_lists_the_notes_within_what_the_user_may_see(world):
    db, wiki, acc, n = world
    named = wiki_topics.notes_naming(db, {}, wiki, "Stream Hub")
    assert named["products"] == ["Stream Hub"] and named["tags"] == ["stream hub"]
    ids = [r["id"] for r in named["notes"]]
    assert ids == [n["secret_title"].id, n["tagged"].id, n["workshop"].id] and named["total"] == 3   # newest first
    secret = named["notes"][0]
    assert secret["is_sensitive"] is True and set(secret) == {"id", "title", "date", "account_id", "account_name", "is_sensitive", "via"}
    assert n["secret_text"].id not in ids                      # a sensitive note is never found by its text
    assert n["hubble"].id not in ids and n["archived"].id not in ids and n["old_account"].id not in ids
    assert n["private"].id not in ids                          # a personal account: only on request
    assert n["private"].id in [r["id"] for r in wiki_topics.notes_naming(db, {}, wiki, "Stream Hub", include_private=True)["notes"]]
    workshop = next(r for r in named["notes"] if r["id"] == n["workshop"].id)
    assert workshop["via"] == ["Stream Hub"] and workshop["account_name"] == ACME and workshop["date"] == "2026-12-10"
    assert next(r for r in named["notes"] if r["id"] == n["tagged"].id)["via"] == ["stream hub"]
    only = wiki_topics.notes_naming(db, {}, wiki, "Stream Hub", account_id=acc["blue"].id)
    assert [r["id"] for r in only["notes"]] == [n["tagged"].id]
    assert [r["id"] for r in wiki_topics.notes_naming(db, {}, wiki, "Replication")["notes"]] == [n["workshop"].id]
    assert wiki_topics.notes_naming(db, {}, wiki, "Lineage") == {"products": [], "tags": [], "notes": [], "total": 0}
    assert len(wiki_topics.notes_naming(db, {}, wiki, "Stream Hub", limit=1)["notes"]) == 1


def _mcp(name, arguments=None):
    r = client.post("/mcp", json={"jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": {"name": name, "arguments": arguments or {}}})
    assert r.status_code == 200, r.text
    return r.json()["result"]


def test_rest_mcp_and_nothing_is_written(world, tmp_path):
    db, _, acc, n = world
    os.environ["BUBLEX_SOURCE_ROOTS"] = str(tmp_path)
    before = client.get("/api/personal-sources").json()
    files = sorted((p.as_posix(), p.stat().st_mtime_ns) for p in tmp_path.rglob("*"))
    try:
        client.put("/api/admin/features/personal_sources", json={"enabled": False})
        assert client.get("/api/personal-sources/wiki/topics").status_code == 403
        assert client.put("/api/admin/features/personal_sources", json={"enabled": True}).status_code == 200
        cfg = {"wiki": {"path": str(tmp_path / "customers"), "extra_paths": [str(tmp_path / "knowledge")]}}
        assert client.put("/api/personal-sources", json=cfg).status_code == 200

        topics = client.get("/api/personal-sources/wiki/topics").json()
        assert by_name(topics["products"])["Stream Hub"] == "Stream Hub" and by_name(topics["tags"])["Replication"] == "Replication"
        page = client.get("/api/personal-sources/wiki/pages/Stream%20Hub").json()
        assert [r["id"] for r in page["named_in"]["notes"]] == [n["secret_title"].id, n["tagged"].id, n["workshop"].id]
        page = client.get("/api/personal-sources/wiki/pages/Stream%20Hub", params={"include_private": True}).json()
        assert n["private"].id in [r["id"] for r in page["named_in"]["notes"]]
        assert "Board meeting" not in str(page) and "budget is cut" not in str(page)

        assert _mcp("bublex_get_wiki_topics")["structuredContent"] == topics
        out = _mcp("bublex_get_wiki_page", {"slug": "Stream Hub"})["structuredContent"]
        assert out["named_in"]["total"] == 3 and n["private"].id not in [r["id"] for r in out["named_in"]["notes"]]
        out = _mcp("bublex_get_wiki_page", {"slug": "Stream Hub", "account_id": acc["blue"].id})["structuredContent"]
        assert [r["id"] for r in out["named_in"]["notes"]] == [n["tagged"].id]

        # My AI Bubbler: the user's switch decides about personal accounts, never the model
        text, ok = agent_service.run_tool(db, "bublex_get_wiki_page", {"slug": "Stream Hub", "include_private": True})
        assert ok and "Home" not in text and "Workshop" in text
    finally:
        wiki = (before.get("config") or {}).get("wiki") or {}
        client.put("/api/personal-sources", json={"wiki": {"path": wiki.get("path", ""), "extra_paths": wiki.get("extra_paths", [])}})
        client.put("/api/admin/features/personal_sources", json={"enabled": bool(before.get("enabled"))})
    # Bublex still writes nothing into the wiki folders
    assert sorted((p.as_posix(), p.stat().st_mtime_ns) for p in tmp_path.rglob("*")) == files


def test_numbers_and_single_characters_alone_never_link_to_a_page(tmp_path):
    """Owner decision on #100: a tag "2026" or "a" must not open any page with that number or letter in its title;
    a name with one telling word still matches by that word."""
    k = tmp_path / "knowledge"
    write(k / "Roadmap 2026.md", "# Roadmap 2026\n\nPlans.\n")
    write(k / "A 1 Pricing model.md", "# A 1 Pricing model\n\nPrices.\n")
    wiki = Wiki(k)
    pages = ["A 1 Pricing model", "Roadmap 2026"]
    assert wiki_topics.match_names(wiki, pages, ["2026", "1", "a", "x 1", "Roadmap", "pricing"]) == {
        "Roadmap": "Roadmap 2026", "pricing": "A 1 Pricing model"}
