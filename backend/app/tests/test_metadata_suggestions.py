"""BL-018: rule-based tag / person / customer suggestions (REST and MCP)."""
import os
import sys
import tempfile

_DB_PATH = os.path.join(tempfile.gettempdir(), "bublex_metadata_suggestions.db")
if os.path.exists(_DB_PATH):
    os.remove(_DB_PATH)
os.environ["DATABASE_URL"] = f"sqlite:///{_DB_PATH}"
sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..")))

from fastapi.testclient import TestClient  # noqa: E402

from app.api import mcp as mcp_api  # noqa: E402
from app.database import SessionLocal, init_db  # noqa: E402
from app.main import app  # noqa: E402
from app.models.note import Note  # noqa: E402
from app.services.metadata_suggestions import extract_keywords, fold  # noqa: E402

init_db()
mcp_api._refresh_embedding = lambda *args, **kwargs: False
client = TestClient(app)


def _mcp(name, arguments=None):
    r = client.post("/mcp", json={"jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": {"name": name, "arguments": arguments or {}}})
    assert r.status_code == 200, r.text
    payload = r.json()
    assert "error" not in payload, payload
    return payload["result"]["structuredContent"]


def _setup():
    account = _mcp("bublex_create_account", {"name": "Suggest Corp"})["account"]
    client.post("/api/product-highlights", json={"product_name": "nimbus.data"})
    client.post("/api/product-highlights", json={"product_name": "Snowflake", "is_competitor": True})
    anna = _mcp("bublex_create_person", {"name": "Annabelle Fröst", "add_account_ids": [account["id"]]})["person"]
    bob = _mcp("bublex_create_person", {"name": "Bob Quade", "add_account_ids": [account["id"]]})["person"]
    cust = _mcp("bublex_create_customer", {"name": "Ottilie Brandt", "account_ids": [account["id"]]})["customer"]
    return account, anna, bob, cust


ACCOUNT, ANNA, BOB, CUST = _setup()
TEXT = (
    "Call with Annabelle Froest and Ottilie Brandt. They compare nimbus.data with Snowflake. "
    "Bob will follow up. Lakehouse migration needs a lakehouse sizing; the migration plan is open."
)


def test_fold_ignores_case_and_accents():
    assert fold("Hümpel") == fold("huempel") == "huempel"


def test_keywords_need_two_mentions_and_skip_stopwords():
    kws = extract_keywords(fold(TEXT))
    assert "lakehouse" in kws and "migration" in kws
    assert "with" not in kws and "snowflake" not in kws  # single mention


def test_rest_suggestions_cover_products_people_and_customers():
    r = client.post("/api/notes/suggest-metadata", json={"title": "Sync", "content": TEXT})
    assert r.status_code == 200, r.text
    data = r.json()
    by_tag = {t["tag"]: t["source"] for t in data["tags"]}
    assert by_tag["nimbus.data"] == "product"
    assert by_tag["Snowflake"] == "competitor"
    assert by_tag["lakehouse"] == "keyword"
    assert [p["id"] for p in data["people"] if p["match"] == "name"] == [ANNA["id"]]
    assert [c["id"] for c in data["customers"]] == [CUST["id"]]
    # "Bob" is shorter than the first-name threshold, so it is not guessed.
    assert BOB["id"] not in [p["id"] for p in data["people"]]


def test_already_selected_items_are_left_out():
    r = client.post(
        "/api/notes/suggest-metadata",
        json={"content": TEXT, "tags": ["NIMBUS.DATA"], "assigned_person_ids": [ANNA["id"]], "customer_ids": [CUST["id"]]},
    )
    data = r.json()
    assert "nimbus.data" not in [t["tag"].lower() for t in data["tags"]]
    assert data["people"] == [] and data["customers"] == []


def test_whole_word_matching_only():
    r = client.post("/api/notes/suggest-metadata", json={"content": "nimbus.database and Snowflakes"})
    assert r.json()["tags"] == []


def test_existing_tag_vocabulary_is_suggested():
    note = _mcp("bublex_create_note", {"account_id": ACCOUNT["id"], "title": "Tagged", "content": "x", "tags": ["Kafka"]})
    assert note
    r = client.post("/api/notes/suggest-metadata", json={"content": "We talked about kafka topics"})
    assert {"tag": "Kafka", "source": "existing_tag"} in r.json()["tags"]


def test_mcp_tool_for_draft_text_and_saved_note():
    draft = _mcp("bublex_suggest_note_metadata", {"content": TEXT})
    assert draft["sensitive"] is False and any(t["tag"] == "nimbus.data" for t in draft["tags"])

    created = _mcp("bublex_create_note", {"account_id": ACCOUNT["id"], "title": "Meeting", "content": TEXT})
    note_id = created["note"]["id"]
    saved = _mcp("bublex_suggest_note_metadata", {"note_id": note_id})
    assert saved["note_id"] == note_id and saved["people"]

    with SessionLocal() as db:
        db.query(Note).filter(Note.id == note_id).update({"is_sensitive": True})
        db.commit()
    hidden = _mcp("bublex_suggest_note_metadata", {"note_id": note_id})
    assert hidden["sensitive"] is True and hidden["tags"] == [] and hidden["people"] == []


def test_account_scope_limits_people_and_customers():
    other = _mcp("bublex_create_account", {"name": "Other Corp"})["account"]
    r = client.post("/api/notes/suggest-metadata", json={"content": TEXT, "account_id": other["id"]})
    assert r.json()["people"] == [] and r.json()["customers"] == []
    r = client.post("/api/notes/suggest-metadata", json={"content": TEXT, "account_id": ACCOUNT["id"]})
    assert r.json()["people"] and r.json()["customers"]
