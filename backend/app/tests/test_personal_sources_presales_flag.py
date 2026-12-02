"""The PreSales Loop has its own feature flag (personal_sources_presales_loop, default on) under personal sources.

Off: its page and MCP tool answer 'switched off', a sync does not read it, the status reports it as not found and the
account overview has nothing from it. Back on: everything returns. Made-up data.
"""
import json
import os
import sys
import tempfile

import pytest

_DB_PATH = os.path.join(tempfile.gettempdir(), "bublex_presales_flag.db")
if os.path.exists(_DB_PATH):
    os.remove(_DB_PATH)
os.environ["DATABASE_URL"] = f"sqlite:///{_DB_PATH}"
os.environ["PERSONAL_SOURCES_CONFIG"] = os.path.join(tempfile.gettempdir(), "bublex_presales_flag.json")
if os.path.exists(os.environ["PERSONAL_SOURCES_CONFIG"]):
    os.remove(os.environ["PERSONAL_SOURCES_CONFIG"])

sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..")))

from fastapi.testclient import TestClient  # noqa: E402

from app.database import init_db  # noqa: E402
from app.features import FEATURES  # noqa: E402
from app.main import app  # noqa: E402

init_db()
client = TestClient(app)
LOOP = "personal_sources_presales_loop"


def _mcp(name, arguments=None):
    r = client.post("/mcp", json={"jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": {"name": name, "arguments": arguments or {}}})
    assert r.status_code == 200, r.text
    return r.json()


def _is_error(reply) -> bool:
    return "error" in reply or bool(reply.get("result", {}).get("isError"))


@pytest.fixture(scope="module")
def loop_folder(tmp_path_factory):
    root = tmp_path_factory.mktemp("flagsources")
    os.environ["BUBLEX_SOURCE_ROOTS"] = str(root)
    loop = root / "loop"
    (loop / "data").mkdir(parents=True)
    (loop / "data" / "ledger.json").write_text(json.dumps({
        "seed": [{"id": "flagco-e1", "date": "2026-02-13", "account": "FlagCo", "type": "workshop", "outcome": "next_step",
                  "role": "lead", "title": "Streaming workshop", "notes": "Agreed a follow-up."}],
        "todo": [{"key": "flagco-t1", "label": "Send the FlagCo recap", "preset": {"account": "FlagCo"}}],
        "planned": [],
    }))
    return loop


def test_flag_is_declared_and_on_by_default():
    flag = next(f for f in FEATURES if f.key == LOOP)
    assert flag.default is True and not flag.requires_db


def test_loop_follows_its_flag(loop_folder, tmp_path, monkeypatch):
    from app.api import personal_sources as api

    monkeypatch.setattr(api, "config_path", lambda: tmp_path / "flag_sources.json")  # not the file other tests use
    assert client.put("/api/admin/features/personal_sources", json={"enabled": True}).status_code == 200
    client.post("/api/accounts", json={"name": "FlagCo"})
    assert client.put("/api/personal-sources", json={"presales_loop": {"enabled": True, "path": str(loop_folder)}}).status_code == 200

    # on (default): page, status, MCP tool and sync all see the ledger
    assert client.get("/api/personal-sources/presales-loop").json()["entries"] == 1
    assert client.get("/api/personal-sources").json()["status"]["presales_loop"]["found"] is True
    assert not _is_error(_mcp("bublex_get_presales_loop"))
    dry = client.post("/api/personal-sources/sync", json={"dry_run": True, "sources": ["presales_loop"]}).json()
    assert dry["created"].get("notes", 0) + dry["created"].get("activities", 0) > 0

    # off: everything behaves as if there were no loop
    assert client.put(f"/api/admin/features/{LOOP}", json={"enabled": False}).status_code == 200
    assert client.get("/api/personal-sources/presales-loop").status_code == 403
    assert _is_error(_mcp("bublex_get_presales_loop"))
    status = client.get("/api/personal-sources").json()["status"]["presales_loop"]
    assert status == {"found": False, "entries": 0, "todos": 0, "planned": 0, "review_pages": 0}
    assert client.post("/api/personal-sources/sync", json={"dry_run": True, "sources": ["presales_loop"]}).json()["created"] == {}
    assert client.get("/api/personal-sources/wiki/pages").status_code == 200  # the other sources are not affected

    # on again: it returns
    assert client.put(f"/api/admin/features/{LOOP}", json={"enabled": True}).status_code == 200
    assert client.get("/api/personal-sources/presales-loop").json()["entries"] == 1


def test_loop_flag_needs_personal_sources(loop_folder):
    assert client.put("/api/admin/features/personal_sources", json={"enabled": False}).status_code == 200
    assert client.get("/api/personal-sources/presales-loop").status_code == 403
