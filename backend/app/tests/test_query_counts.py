"""Query-count regressions: list endpoints must not issue one query per note (N+1),
and the MCP account listing must count notes in SQL instead of loading every note body."""
import os
import sys
import tempfile
from contextlib import contextmanager

_DB_PATH = os.path.join(tempfile.gettempdir(), "bublex_query_counts.db")
if os.path.exists(_DB_PATH):
    os.remove(_DB_PATH)
os.environ["DATABASE_URL"] = f"sqlite:///{_DB_PATH}"
sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..")))

import pytest  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402
from sqlalchemy import event  # noqa: E402

from app.api import mcp as mcp_api  # noqa: E402
import app.api.notes as notes_api  # noqa: E402
from app.database import SessionLocal, engine, init_db  # noqa: E402
from app.main import app  # noqa: E402
from app.models.note import Note as NoteModel  # noqa: E402

init_db()
client = TestClient(app)


@pytest.fixture(autouse=True)
def _no_background_indexing(monkeypatch):
    """Keep the embedder and the indexing worker out of the query counts (and out of other test modules)."""
    monkeypatch.setattr(notes_api, "_upsert_note_embedding", lambda *args, **kwargs: None)
    monkeypatch.setattr(notes_api, "schedule_note_embedding", lambda *args, **kwargs: False)
    monkeypatch.setattr(mcp_api, "_refresh_embedding", lambda *args, **kwargs: False)
    # The AI switch (#94) and the vector store switch (#114) read their feature flag at most every 2 seconds. When
    # that cache ran out between two measured requests, one of them counted the flag queries too and the counts
    # differed (7 against 9). Keep both cached for the whole test.
    from app.services import ai_switch, vector_store

    monkeypatch.setattr(ai_switch, "CACHE_SECONDS", 3600.0)
    monkeypatch.setattr(vector_store, "CACHE_SECONDS", 3600.0)
    ai_switch.reset_cache()
    vector_store.reset_cache()
    ai_switch.ai_enabled()
    vector_store.state()
    yield
    ai_switch.reset_cache()
    vector_store.reset_cache()


@contextmanager
def count_queries():
    statements = []

    def _before(conn, cursor, statement, parameters, context, executemany):  # noqa: ARG001
        statements.append(statement)

    event.listen(engine, "before_cursor_execute", _before)
    try:
        yield statements
    finally:
        event.remove(engine, "before_cursor_execute", _before)


def _seed(name, notes):
    """Account with ``notes`` notes; each has tags, a person, a customer and a parent note."""
    account_id = client.post("/api/accounts", json={"name": name}).json()["id"]
    person_id = client.post("/api/persons", json={"name": f"{name} person", "role_type": "sales"}).json()["id"]
    customer_id = client.post("/api/customers", json={"name": f"{name} customer"}).json()["id"]
    parent_id = None
    for i in range(notes):
        response = client.post(
            f"/api/accounts/{account_id}/notes",
            json={
                "title": f"{name} note {i}",
                "content": "body " * 50,
                "tags": ["alpha", f"tag{i}"],
                "assigned_person_ids": [person_id],
                "customer_ids": [customer_id],
                "parent_note_id": parent_id,
            },
        )
        assert response.status_code == 201, response.text
        parent_id = response.json()["id"]
    return account_id


def test_account_note_list_query_count_does_not_grow_with_the_number_of_notes():
    small = _seed("Small", 3)
    large = _seed("Large", 30)

    with count_queries() as small_queries:
        rows = client.get(f"/api/accounts/{small}/notes", params={"limit": 200}).json()
    assert len(rows) == 3
    with count_queries() as large_queries:
        rows = client.get(f"/api/accounts/{large}/notes", params={"limit": 200}).json()
    assert len(rows) == 30

    # same shape regardless of size, and a small constant (account + notes + a few batched loads)
    assert len(large_queries) == len(small_queries), large_queries
    assert len(large_queries) <= 10, large_queries

    # the response still carries the relations the UI shows
    chained = [r for r in rows if r["parent_note"]]
    assert len(chained) == 29
    for row in rows:
        assert row["tags"] and row["assigned_persons"] and row["assigned_customers"]
    by_id = {r["id"]: r for r in rows}
    child = next(r for r in rows if r["parent_note"])
    parent = by_id[child["parent_note_id"]]
    assert child["parent_note"]["id"] == parent["id"] and child["parent_note"]["title"] == parent["title"]
    assert child["parent_note"]["tags"] == parent["tags"]
    assert child["parent_note"]["content"] is None  # a compact reference, not the parent's body


def test_single_note_query_count_is_small():
    account_id = _seed("Single", 2)
    note_id = client.get(f"/api/accounts/{account_id}/notes").json()[1]["id"]
    with count_queries() as queries:
        assert client.get(f"/api/notes/{note_id}").status_code == 200
    assert len(queries) <= 10, queries


def test_mcp_account_list_counts_in_sql_without_loading_note_bodies():
    account_id = _seed("Counted", 12)
    # one archived activity must not be counted as open
    item = client.post("/api/action-items", json={"account_id": account_id, "title": "Open item"})
    assert item.status_code in (200, 201), item.text

    with count_queries() as queries:
        with SessionLocal() as db:
            result = mcp_api._list_accounts(db, {"query": "Counted"})
    account = result["accounts"][0]
    assert account["notes_count"] == 12
    assert account["action_items_count"] == 1
    assert not any("notes.content" in q and "FROM accounts" in q for q in queries), "note bodies were loaded with the accounts"
    assert not any("notes.content" in q for q in queries), "the health score must not load note bodies"
    # + a constant set of grouped queries for the health score (services/account_health.py), never one per account
    assert len(queries) <= 24, queries  # health: last activity over notes, activities, opportunities (+ bulk checks), manual settings

    with SessionLocal() as db:
        single = mcp_api._get_account(db, {"account_id": account_id})["account"]
    assert single["notes_count"] == 12 and single["action_items_count"] == 1


def _query_budget(url, params=None):
    with count_queries() as queries:
        response = client.get(url, params=params or {})
    assert response.status_code == 200, response.text
    return response.json(), queries


def _seed_list_data(name, items):
    """Account with ``items`` activities (persons, customers, notes) and opportunities."""
    account_id = _seed(name, 2)
    note_id = client.get(f"/api/accounts/{account_id}/notes").json()[0]["id"]
    person_id = client.post("/api/persons", json={"name": f"{name} owner", "role_type": "sales"}).json()["id"]
    customer_id = client.post("/api/customers", json={"name": f"{name} contact"}).json()["id"]
    for i in range(items):
        r = client.post("/api/action-items", json={
            "account_id": account_id, "title": f"{name} item {i}",
            "assigned_person_ids": [person_id], "customer_ids": [customer_id], "note_ids": [note_id],
        })
        assert r.status_code in (200, 201), r.text
        r = client.post("/api/opportunities", json={
            "account_id": account_id, "title": f"{name} deal {i}", "link": f"https://example.com/{name}/{i}",
        })
        assert r.status_code in (200, 201), r.text
    return account_id


def test_accounts_activities_opportunities_lists_do_not_grow_with_the_number_of_rows():
    small = _seed_list_data("ListSmall", 2)
    _, small_activities = _query_budget("/api/action-items", {"account_id": small})
    _, small_opps = _query_budget("/api/opportunities", {"account_id": small})
    large = _seed_list_data("ListLarge", 20)
    rows, large_activities = _query_budget("/api/action-items", {"account_id": large, "limit": 200})
    assert len(rows) == 20
    opps, large_opps = _query_budget("/api/opportunities", {"account_id": large})
    assert len(opps) == 20
    assert len(large_activities) == len(small_activities) and len(large_activities) <= 10, large_activities
    assert len(large_opps) == len(small_opps) and len(large_opps) <= 10, large_opps

    # accounts: the number of queries is independent of the number of accounts
    accounts, few = _query_budget("/api/accounts", {"limit": 1000})
    for i in range(10):
        client.post("/api/accounts", json={"name": f"Extra {i}"})
    more_accounts, many = _query_budget("/api/accounts", {"limit": 1000})
    assert len(more_accounts) == len(accounts) + 10
    assert len(many) == len(few) and len(many) <= 16, many


def test_hot_paths_have_composite_and_join_table_indexes():
    from sqlalchemy import inspect

    inspector = inspect(engine)

    def indexed_columns(table):
        return [tuple(ix["column_names"]) for ix in inspector.get_indexes(table)]

    assert ("account_id", "is_archived", "position") in indexed_columns("notes")
    assert ("person_id",) in indexed_columns("note_assignments")
    assert ("tag_name",) in indexed_columns("note_tags")
    assert ("customer_id",) in indexed_columns("note_customers")
    assert ("person_id",) in indexed_columns("action_item_persons")
    assert ("note_id",) in indexed_columns("action_item_notes")
