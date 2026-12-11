"""A switched-off feature offers no MCP tools: not in tools/list, not to the AI Bubbler, and a call is refused."""
import os
import sys
import tempfile

_DB_PATH = os.path.join(tempfile.gettempdir(), "bublex_mcp_features.db")
if os.path.exists(_DB_PATH):
    os.remove(_DB_PATH)
os.environ["DATABASE_URL"] = f"sqlite:///{_DB_PATH}"
sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..")))

from fastapi.testclient import TestClient  # noqa: E402

from app.api import mcp as mcp_api  # noqa: E402
from app.api import mcp_features  # noqa: E402
from app.database import SessionLocal, init_db  # noqa: E402
from app.features import FEATURES, set_enabled  # noqa: E402
from app.main import app  # noqa: E402

init_db()
client = TestClient(app)


def _listed():
    return {t["name"] for t in mcp_api._listed_tools()}


def _flag(key, on):
    db = SessionLocal()
    try:
        set_enabled(db, key, on)
    finally:
        db.close()


def test_every_switch_is_decided_and_every_mapped_tool_exists():
    names = {t["name"] for t in mcp_api.TOOLS}
    mapped = {f for flags in mcp_features.tool_features().values() for f in flags}
    keys = {f.key for f in FEATURES}
    assert set(mcp_features.tool_features()) <= names
    assert mapped <= keys
    undecided = keys - mapped - set(mcp_features.FLAGS_WITHOUT_TOOLS)
    assert not undecided, f"decide for these switches which MCP tools they hide (mcp_features.py): {sorted(undecided)}"


def test_switched_off_feature_hides_and_refuses_its_tools():
    _flag("goals", True)
    assert "bublex_list_goals" in _listed()
    _flag("goals", False)
    try:
        listed = _listed()
        assert "bublex_list_goals" not in listed and "bublex_scan_goals" not in listed
        assert "bublex_list_notes" in listed  # the core stays
        out = mcp_api._call_tool({"name": "bublex_list_goals", "arguments": {}})
        assert out["isError"] and "switched off" in out["content"][0]["text"]
        from app.services import agent_service
        assert "bublex_list_goals" not in agent_service.active_tool_names("external")
    finally:
        _flag("goals", True)
    # a sub-switch hides only its own tools
    _flag("goal_matching", False)
    try:
        listed = _listed()
        assert "bublex_list_goals" in listed and "bublex_scan_goals" not in listed
    finally:
        _flag("goal_matching", True)


def test_features_off_by_default_offer_no_tools():
    db = SessionLocal()
    try:
        off = mcp_features.disabled_flags(db)
    finally:
        db.close()
    listed = _listed()
    for name, flags in mcp_features.tool_features().items():
        if set(flags) & off:
            assert name not in listed, name
