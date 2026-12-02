"""Product heatmap (GET /api/statistics/products, bublex_get_product_heatmap)."""
import os
import sys
import tempfile
from datetime import date, timedelta

_DB_PATH = os.path.join(tempfile.gettempdir(), "bublex_product_heatmap.db")
if os.path.exists(_DB_PATH):
    os.remove(_DB_PATH)
os.environ["DATABASE_URL"] = f"sqlite:///{_DB_PATH}"
sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..")))

from fastapi.testclient import TestClient  # noqa: E402

from app.api import mcp as mcp_api  # noqa: E402
from app.database import SessionLocal, init_db  # noqa: E402
from app.main import app  # noqa: E402
from app.models.account import Account  # noqa: E402
from app.models.cluster import Cluster  # noqa: E402
from app.models.note import Note, NoteTag  # noqa: E402
from app.models.product_highlight import ProductHighlight  # noqa: E402

init_db()
client = TestClient(app)
TODAY = date.today()


def _seed():
    db = SessionLocal()
    try:
        # In the full suite the database is shared: start from a known product list
        db.query(ProductHighlight).filter(ProductHighlight.product_name.in_(["Confluent", "nimbus.data", "Orbit2"])).delete(synchronize_session=False)
        cl = Cluster(name="Rhein")
        a = Account(name="Alpha"); b = Account(name="Beta")
        a.clusters.append(cl)
        db.add_all([a, b, ProductHighlight(product_name="Confluent"), ProductHighlight(product_name="nimbus.data"),
                    ProductHighlight(product_name="Orbit2", is_competitor=False)])
        db.flush()
        def n(acc, title, content, days_ago, **kw):
            note = Note(account_id=acc.id, title=title, content=content, due_date=TODAY - timedelta(days=days_ago), **kw)
            db.add(note); db.flush(); return note
        n(a, "Kickoff", "Wir sprechen ueber CONFLUENT und nimbus.data", 5)
        n(a, "Follow up", "Confluent again, confluent twice", 200)
        n(a, "Secret", "Orbit2 migration secret details", 10, is_sensitive=True)
        n(a, "Old", "Confluent", 3, is_archived=True)
        n(b, "Word boundary", "Orbit2x is not Orbit2", 20)
        t = n(b, "Tagged", "nothing here", 400)
        db.add(NoteTag(note_id=t.id, tag_name="Confluent"))
        n(b, "Substring", "Confluentish and xnimbus.data", 1)
        db.commit()
        return a.id, b.id
    finally:
        db.close()


A, B = _seed()


def _cells(body):
    return {(c["account_id"], c["product"]): c for c in body["cells"]}


def _scoped(**params):
    # The database is shared with other test modules in the full suite: look at our two accounts only
    return client.get("/api/statistics/products", params={"account_ids": f"{A},{B}", **params}).json()


def test_matrix_counts_boundaries_tags_and_archived():
    body = _scoped()
    cells = _cells(body)
    assert cells[(A, "Confluent")]["notes"] == 2  # archived and repeated mentions do not add up
    assert cells[(A, "Confluent")]["recent"] == 1
    assert cells[(A, "Confluent")]["last_mention"] == (TODAY - timedelta(days=5)).isoformat()
    assert cells[(A, "nimbus.data")]["notes"] == 1
    assert cells[(B, "Orbit2")]["notes"] == 1
    assert cells[(B, "Confluent")]["notes"] == 1  # by tag
    assert (B, "nimbus.data") not in cells  # "xnimbus.data" is not a whole word
    assert [p["name"] for p in body["products"]][0] == "Confluent"
    assert body["products"][0]["total_notes"] == 3 and body["products"][0]["accounts"] == 2
    assert body["accounts"][0]["name"] == "Alpha" and body["accounts"][0]["clusters"] == ["Rhein"]


def test_period_and_account_filter():
    body = _scoped(days=90)
    assert _cells(body)[(A, "Confluent")]["notes"] == 1
    assert (B, "Confluent") not in _cells(body)
    only = client.get("/api/statistics/products", params={"account_ids": str(B)}).json()
    assert {a["id"] for a in only["accounts"]} == {B}


def test_notes_of_a_cell_and_sensitive_titles_only():
    body = client.get("/api/statistics/products/notes", params={"product": "orbit2", "account_id": A}).json()
    assert body["total"] == 1
    note = body["notes"][0]
    assert note["is_sensitive"] and set(note) == {"id", "title", "date", "account_id", "account_name", "is_sensitive"}


def test_mcp_tool():
    assert "bublex_get_product_heatmap" in {t["name"] for t in mcp_api.TOOLS}
    db = SessionLocal()
    try:
        out = mcp_api.TOOL_HANDLERS["bublex_get_product_heatmap"](db, {"days": 90})
        assert out["products"] and out["period"]["days"] == 90
        cell = mcp_api.TOOL_HANDLERS["bublex_get_product_heatmap"](db, {"product": "Confluent", "account_id": A})
        assert cell["total"] == 2
    finally:
        db.close()
