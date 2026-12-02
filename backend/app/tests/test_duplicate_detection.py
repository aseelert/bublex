"""BL-019: duplicate detection for notes, people, customers and opportunities."""
import os
import sys
import tempfile

_DB_PATH = os.path.join(tempfile.gettempdir(), "bublex_duplicate_detection.db")
if os.path.exists(_DB_PATH):
    os.remove(_DB_PATH)
os.environ["DATABASE_URL"] = f"sqlite:///{_DB_PATH}"
sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..")))

from fastapi.testclient import TestClient  # noqa: E402

from app.api import mcp as mcp_api  # noqa: E402
from app.database import SessionLocal, init_db  # noqa: E402
from app.main import app  # noqa: E402
from app.services import duplicate_detection as dd  # noqa: E402

init_db()
mcp_api._refresh_embedding = lambda *args, **kwargs: False
client = TestClient(app)

_hits = []


def _fake_similar(text, account_id, limit):
    return list(_hits)


dd._default_similar_notes = _fake_similar


def _mcp(name, arguments=None):
    r = client.post("/mcp", json={"jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": {"name": name, "arguments": arguments or {}}})
    assert r.status_code == 200, r.text
    payload = r.json()
    assert "error" not in payload, payload
    return payload["result"]["structuredContent"]


def _check(**body):
    r = client.post("/api/duplicates/check", json=body)
    assert r.status_code == 200, r.text
    return r.json()


ACCOUNT = _mcp("bublex_create_account", {"name": "Dup Corp"})["account"]
OTHER = _mcp("bublex_create_account", {"name": "Other Dup Corp"})["account"]
PERSON = _mcp("bublex_create_person", {"name": "Dieter Winkel"})["person"]
CUSTOMER = _mcp("bublex_create_customer", {"name": "Gerda Sommer", "email": "G.Sommer@Example.com"})["customer"]
OPP = _mcp(
    "bublex_create_opportunity",
    {"account_id": ACCOUNT["id"], "title": "Data platform", "link": "https://acme.lightning.force.com/lightning/r/Opportunity/006ABCDEF123456789/view?x=1"},
)["opportunity"]
LONG = "We discussed the lakehouse migration plan, sizing, and the open risks for the customer in detail."
NOTE = _mcp("bublex_create_note", {"account_id": ACCOUNT["id"], "title": "Kickoff Meeting", "content": LONG})["note"]


def test_normalisers():
    assert dd.normalize_name("Stone, Bob") == dd.normalize_name("bob  STONE")
    assert dd.normalize_name("Hümpel Anna") == dd.normalize_name("anna huempel")
    assert dd.normalize_link("HTTPS://www.Example.com/a/b/?q=1#x") == dd.normalize_link("example.com/a/b")


def test_person_by_normalised_name():
    assert [m["id"] for m in _check(kind="person", name="winkel, DIETER")["matches"]] == [PERSON["id"]]
    assert _check(kind="person", name="Dieter Winkel", exclude_id=PERSON["id"])["matches"] == []
    assert _check(kind="person", name="Robert Winkel")["matches"] == []


def test_customer_by_name_or_email():
    by_email = _check(kind="customer", name="Someone Else", email="g.sommer@example.COM")["matches"]
    assert by_email[0]["id"] == CUSTOMER["id"] and by_email[0]["reason"] == "same email"
    by_name = _check(kind="customer", name="Sommer Gerda")["matches"]
    assert by_name[0]["reason"] == "same name"


def test_opportunity_by_link_salesforce_id_and_title():
    same_sf = _check(kind="opportunity", link="https://other.lightning.force.com/lightning/r/Opportunity/006ABCDEF123456789/view")
    assert same_sf["matches"][0]["reason"] == "same Salesforce opportunity"
    same_title = _check(kind="opportunity", title="data  PLATFORM", account_id=ACCOUNT["id"])
    assert same_title["matches"][0]["id"] == OPP["id"]
    assert _check(kind="opportunity", title="Data platform", account_id=OTHER["id"])["matches"] == []
    plain = _mcp("bublex_create_opportunity", {"account_id": ACCOUNT["id"], "title": "Docs", "link": "https://example.com/docs/"})
    assert plain["opportunity"]
    assert _check(kind="opportunity", link="http://www.example.com/docs")["matches"][0]["reason"] == "same link"


def test_note_exact_and_semantic_matches():
    _hits.clear()
    same_title = _check(kind="note", account_id=ACCOUNT["id"], title="kickoff meeting")
    assert same_title["matches"][0]["id"] == NOTE["id"] and same_title["matches"][0]["reason"] == "same title"
    assert "content" not in same_title["matches"][0]
    same_text = _check(kind="note", account_id=ACCOUNT["id"], title="Other", content=LONG.upper())
    assert same_text["matches"][0]["reason"] == "same text"

    other = _mcp("bublex_create_note", {"account_id": ACCOUNT["id"], "title": "Sizing call", "content": "Different words entirely about storage tiers."})["note"]
    _hits.extend([{"note_id": other["id"], "score": 0.95}, {"note_id": NOTE["id"], "score": 0.5}])
    result = _check(kind="note", account_id=ACCOUNT["id"], title="Storage chat", content="Something about storage tiers and sizing.")
    assert result["semantic"] is True
    assert [(m["id"], m["reason"]) for m in result["matches"]] == [(other["id"], "very similar text")]
    below = _check(kind="note", account_id=ACCOUNT["id"], title="Storage chat", content="Something about storage tiers and sizing.", threshold=0.99)
    assert below["matches"] == []
    own = _check(kind="note", account_id=ACCOUNT["id"], title="Storage chat", content="Something about storage tiers and sizing.", exclude_id=other["id"])
    assert own["matches"] == []
    _hits.clear()


def test_note_check_survives_unavailable_embeddings():
    def boom(*args):
        raise RuntimeError("ollama down")

    original = dd._default_similar_notes
    dd._default_similar_notes = boom
    try:
        result = _check(kind="note", account_id=ACCOUNT["id"], title="Kickoff Meeting", content=LONG)
    finally:
        dd._default_similar_notes = original
    assert result["semantic"] is False and result["matches"]


def test_flag_off_returns_no_matches():
    from app.features import set_enabled

    with SessionLocal() as db:
        set_enabled(db, "duplicate_check", False)
    try:
        result = _check(kind="person", name="Dieter Winkel")
        assert result["enabled"] is False and result["matches"] == []
    finally:
        with SessionLocal() as db:
            set_enabled(db, "duplicate_check", True)


def test_note_kind_needs_account_and_bad_kind_rejected():
    assert client.post("/api/duplicates/check", json={"kind": "note", "title": "x"}).status_code == 400
    assert client.post("/api/duplicates/check", json={"kind": "account"}).status_code == 422


def test_mcp_tool_matches_rest():
    result = _mcp("bublex_check_duplicates", {"kind": "person", "name": "Dieter Winkel"})
    assert result["matches"][0]["id"] == PERSON["id"]
