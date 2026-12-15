"""Account icon names and colours from AI / MCP clients are normalised so the app can draw them."""
import os
import sys
import tempfile

_DB_PATH = os.path.join(tempfile.gettempdir(), "bublex_account_look.db")
if os.path.exists(_DB_PATH):
    os.remove(_DB_PATH)
os.environ["DATABASE_URL"] = f"sqlite:///{_DB_PATH}"
sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..")))

import pytest  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

from app.api import mcp, mcp_manage  # noqa: E402
from app.database import SessionLocal, init_db  # noqa: E402
from app.main import app  # noqa: E402
from app.services.account_look import normalize_hex, normalize_icon_name  # noqa: E402

init_db()
client = TestClient(app)


def test_normalize_icon_name_forms():
    assert normalize_icon_name("shopping-cart") == "ShoppingCart"
    assert normalize_icon_name("shopping_cart") == "ShoppingCart"
    assert normalize_icon_name("zap") == "Zap"
    assert normalize_icon_name("radio tower") == "RadioTower"
    assert normalize_icon_name("building-2") == "Building2"
    assert normalize_icon_name("ShoppingCartIcon") == "ShoppingCart"
    assert normalize_icon_name("Building2") == "Building2"
    assert normalize_icon_name(None) is None


def test_normalize_hex():
    assert normalize_hex("00634b") == "#00634B"
    assert normalize_hex("#0a5") == "#00AA55"
    with pytest.raises(ValueError):
        normalize_hex("red")


def test_rest_and_mcp_store_the_normalised_look():
    r = client.post("/api/accounts", json={"name": "Look Test Harbor", "icon_name": "shield-check", "color": "0b5394"})
    assert r.status_code in (200, 201), r.text
    acc = r.json()
    assert acc["icon_name"] == "ShieldCheck" and acc["color"] == "#0B5394"
    r = client.put(f"/api/accounts/{acc['id']}", json={"icon_name": "radio-tower", "icon_color": "#fff"})
    assert r.status_code == 200 and r.json()["icon_name"] == "RadioTower" and r.json()["icon_color"] == "#FFFFFF"
    assert client.put(f"/api/accounts/{acc['id']}", json={"color": "blue"}).status_code == 422
    db = SessionLocal()
    try:
        out = mcp_manage.MANAGE_HANDLERS["bublex_update_account"](db, {"account_id": acc["id"], "icon_name": "shopping-cart", "color": "#e60000"})
        assert out["account"]["icon_name"] == "ShoppingCart" and out["account"]["color"] == "#E60000"
        made = mcp.TOOL_HANDLERS["bublex_create_account"](db, {"name": "Look Test Bluefield", "icon_name": "zap", "color": "#0072bc"})
        assert made["created"] and made["account"]["icon_name"] == "Zap" and made["account"]["color"] == "#0072BC"
    finally:
        db.close()
