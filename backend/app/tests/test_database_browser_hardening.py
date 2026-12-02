"""BL-002: the database browser validates every input and never builds SQL from it."""
import os
import sys
import tempfile

_DB_PATH = os.path.join(tempfile.gettempdir(), "bublex_db_browser.db")
if os.path.exists(_DB_PATH):
    os.remove(_DB_PATH)
os.environ["DATABASE_URL"] = f"sqlite:///{_DB_PATH}"
sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..")))

import pytest  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402
from sqlalchemy import inspect, text  # noqa: E402

from app.database import engine, init_db  # noqa: E402
from app.main import app  # noqa: E402

init_db()
client = TestClient(app)
TABLE = "bl002_items"
T = f"/api/database/sqlite/table/{TABLE}"


def _tables():
    return set(inspect(engine).get_table_names())


def _count(table):
    with engine.connect() as c:
        return c.execute(text(f'SELECT COUNT(*) FROM "{table}"')).scalar()


@pytest.fixture(autouse=True)
def seed():
    """Private table, so the test does not depend on what other test modules left in the shared DB."""
    with engine.begin() as c:
        c.execute(text(f"DROP TABLE IF EXISTS {TABLE}"))
        c.execute(text(f"CREATE TABLE {TABLE} (id INTEGER PRIMARY KEY, name VARCHAR(100))"))
        for name in ("Alpha_Corp", "AlphaXCorp", "100% Beta", "O'Brien"):
            c.execute(text(f"INSERT INTO {TABLE} (name) VALUES (:n)"), {"n": name})
    yield
    with engine.begin() as c:
        c.execute(text(f"DROP TABLE IF EXISTS {TABLE}"))


@pytest.mark.parametrize("order", [
    "asc;DROP TABLE bl002_items", "asc; DROP TABLE bl002_items;--", "desc,(SELECT 1)", "ASCX", "", "1", "asc%20limit%201",
])
def test_order_injection_rejected_and_nothing_changes(order):
    before, tables = _count(TABLE), _tables()
    r = client.get(T, params={"sort_by": "name", "order": order})
    assert r.status_code == 422, r.text
    assert _tables() == tables and _count(TABLE) == before


@pytest.mark.parametrize("sort_by", [
    'name"; DROP TABLE bl002_items;--', "name'", 'name" DESC, "id', "(SELECT 1)", "nope", "name--",
])
def test_sort_by_must_be_a_real_column(sort_by):
    before, tables = _count(TABLE), _tables()
    r = client.get(T, params={"sort_by": sort_by})
    assert r.status_code in (400, 422), r.text
    assert _tables() == tables and _count(TABLE) == before


@pytest.mark.parametrize("params", [
    {"page": 0}, {"page": -1}, {"limit": 0}, {"limit": -5}, {"limit": 1001}, {"limit": 10**9},
    {"page": 10**12}, {"page": "x"}, {"limit": "1; DROP TABLE bl002_items"}, {"search": "a" * 201},
])
def test_paging_and_search_bounds(params):
    r = client.get(T, params=params)
    assert r.status_code == 422, r.text


def test_valid_requests_still_work_and_sort():
    r = client.get(T, params={"page": 1, "limit": 2, "sort_by": "name", "order": "desc"})
    assert r.status_code == 200
    body = r.json()
    assert body["limit"] == 2 and body["page"] == 1 and len(body["data"]) == 2 and body["total_rows"] == 4
    names = [row["name"] for row in body["data"]]
    assert names == sorted(names, reverse=True)
    assert client.get(T, params={"limit": 1000}).status_code == 200


def test_search_is_literal_and_parameterised():
    def found(term):
        r = client.get(T, params={"search": term})
        assert r.status_code == 200, r.text
        return sorted(row["name"] for row in r.json()["data"])

    assert found("Alpha") == ["AlphaXCorp", "Alpha_Corp"]
    assert found("Alpha_") == ["Alpha_Corp"]          # _ is not a wildcard
    assert found("100%") == ["100% Beta"]             # % is not a wildcard
    assert found("O'Brien") == ["O'Brien"]            # quote is data
    assert found("%") == ["100% Beta"]
    assert found("x'; DROP TABLE bl002_items;--") == []
    assert TABLE in _tables() and "accounts" in _tables() and _count(TABLE) == 4


def test_unknown_and_restricted_tables():
    assert client.get("/api/database/sqlite/table/nope").status_code == 404
    assert client.get('/api/database/sqlite/table/bl002_items"; DROP TABLE bl002_items;--').status_code == 404
    assert client.get("/api/database/sqlite/table/nope/export").status_code == 404
    assert TABLE in _tables() and "accounts" in _tables()


def test_csv_export_and_headers():
    r = client.get(f"{T}/export")
    assert r.status_code == 200
    assert r.headers["content-disposition"] == 'attachment; filename="bl002_items.csv"'
    assert r.headers["x-content-type-options"] == "nosniff"
    assert "Alpha_Corp" in r.text


def test_blob_endpoints_validate_names_and_row_id():
    base = "/api/database/sqlite"
    assert client.get(f"{base}/blob/{TABLE}/1/nope").status_code == 404
    assert client.get(f"{base}/blob/nope/1/name").status_code == 404
    assert client.get(f'{base}/blob/{TABLE}/1/name"%20FROM%20accounts;--').status_code == 404
    assert client.get(f"{base}/blob-preview/{TABLE}/1/nope").status_code == 404
    # injection through row_id is only ever a bound value: no row, 404
    r = client.get(f"{base}/blob/{TABLE}/1%20OR%201=1/name")
    assert r.status_code == 404
    r = client.get(f"{base}/blob-preview/{TABLE}/1%27%20OR%20%271%27=%271/name")
    assert r.status_code == 404
    assert TABLE in _tables() and "accounts" in _tables() and _count(TABLE) == 4


def test_blob_download_is_nosniff():
    with engine.begin() as c:
        c.execute(text("CREATE TABLE IF NOT EXISTS blobs_t (id INTEGER PRIMARY KEY, data BLOB)"))
        c.execute(text("INSERT OR REPLACE INTO blobs_t (id, data) VALUES (1, :d)"), {"d": b"<html><script>alert(1)</script>"})
    r = client.get("/api/database/sqlite/blob/blobs_t/1/data")
    assert r.status_code == 200
    assert r.headers["content-type"].startswith("application/octet-stream")
    assert r.headers["x-content-type-options"] == "nosniff"
    assert "sandbox" in r.headers["content-security-policy"]
    with engine.begin() as c:
        c.execute(text("DROP TABLE blobs_t"))


def test_milvus_paging_bounds():
    base = "/api/database/milvus/collection/anything"
    assert client.get(base, params={"page": 0}).status_code == 422
    assert client.get(base, params={"limit": 0}).status_code == 422
    assert client.get(base, params={"limit": 5000}).status_code == 422
    assert client.get(base, params={"page": 999, "limit": 1000}).status_code == 400
