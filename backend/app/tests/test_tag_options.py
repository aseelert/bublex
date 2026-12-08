"""Tags offered by the editor: every used tag, most used first (REST /search/tags and MCP bublex_list_tags)."""
import os
import sys
import tempfile

_DB_PATH = os.path.join(tempfile.gettempdir(), "bublex_tag_options.db")
if os.path.exists(_DB_PATH):
    os.remove(_DB_PATH)
os.environ["DATABASE_URL"] = f"sqlite:///{_DB_PATH}"
sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..")))

from fastapi.testclient import TestClient  # noqa: E402

from app.api import mcp as mcp_api  # noqa: E402
from app.database import SessionLocal, init_db  # noqa: E402
from app.main import app  # noqa: E402

init_db()
client = TestClient(app)


def _note(account_id, title, tags):
    r = client.post(f"/api/accounts/{account_id}/notes", json={"title": title, "content": "text", "tags": tags})
    assert r.status_code in (200, 201), r.text
    return r.json()["id"]


def test_a_new_tag_is_offered_and_tags_are_ordered_by_use():
    acc = client.post("/api/accounts", json={"name": "Harbor Insurance Tag Test"}).json()["id"]
    for i in range(3):
        _note(acc, f"Pricing {i}", ["Pricing"])
    _note(acc, "Edge", ["Pricing", "Edge AI"])
    r = client.get("/api/search/tags", params={"account_ids": str(acc)}).json()
    assert r["tags"][:2] == ["Pricing", "Edge AI"] and r["counts"] == {"Pricing": 4, "Edge AI": 1}

    db = SessionLocal()
    try:
        out = mcp_api.TOOL_HANDLERS["bublex_list_tags"](db, {"account_id": acc, "limit": 1})
        paged = mcp_api.TOOL_HANDLERS["bublex_list_tags"](db, {"account_id": acc, "limit": 1})
        assert paged["items"] ==[{"tag": "Pricing", "notes": 4}] and paged["total"] == 2 and paged["has_more"] is True and paged["next_skip"] == 1
    finally:
        db.close()
