"""SQLite foreign-key enforcement: cascades work, deletes leave no orphans, old orphans are repaired."""
import os
import sys
import tempfile

_DB_PATH = os.path.join(tempfile.gettempdir(), "foreign_keys.db")
if os.path.exists(_DB_PATH):
    os.remove(_DB_PATH)
os.environ["DATABASE_URL"] = f"sqlite:///{_DB_PATH}"
sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..")))

import pytest  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402
from sqlalchemy import create_engine, text  # noqa: E402
from sqlalchemy.exc import IntegrityError  # noqa: E402

from app.api import mcp as mcp_api  # noqa: E402
from app.database import (  # noqa: E402
    Base, SessionLocal, begin_without_foreign_keys, enable_sqlite_foreign_keys, engine, init_db,
)
from app.main import app  # noqa: E402
from app.migrations.scripts.m0012_orphan_cleanup import repair_orphans  # noqa: E402
from app.models import (  # noqa: E402
    Account, ActionItem, ActionItemNote, ActionItemPerson, Cluster, Customer, Note, NoteAssignment, NoteImage,
    NoteTag, NoteVersion, Person, RecurrencePattern, RecurringActionItem, Role,
)
from app.models.note_link import NoteLink  # noqa: E402

init_db()
mcp_api._refresh_embedding = lambda *args, **kwargs: False
client = TestClient(app)


def _violations(conn=None):
    if conn is None:
        with engine.connect() as c:
            return c.exec_driver_sql("PRAGMA foreign_key_check").fetchall()
    return conn.exec_driver_sql("PRAGMA foreign_key_check").fetchall()


def _count(table, where="1=1"):
    with engine.connect() as conn:
        return conn.execute(text(f"SELECT count(*) FROM {table} WHERE {where}")).scalar()


def _mcp_call(name, arguments):
    response = client.post(
        "/mcp",
        json={"jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": {"name": name, "arguments": arguments}},
    )
    assert response.status_code == 200, response.text
    assert "error" not in response.json(), response.json()


class _Graph:
    """Everything that can hang off an account, plus a second, untouched account."""


def _build_graph(suffix):
    from datetime import date

    g = _Graph()
    with SessionLocal() as db:
        role = Role(name=f"Role {suffix}")
        person = Person(name=f"Person {suffix}", role=role)
        customer = Customer(name=f"Customer {suffix}")
        cluster = Cluster(name=f"Cluster {suffix}")
        account = Account(name=f"Doomed {suffix}")
        other = Account(name=f"Survivor {suffix}")
        account.assigned_persons.append(person)
        account.assigned_customers.append(customer)
        account.clusters.append(cluster)
        db.add_all([role, person, customer, cluster, account, other])
        db.flush()

        note = Note(account_id=account.id, title="n1", content="c")
        child = Note(account_id=account.id, title="n2", content="c")
        outside = Note(account_id=other.id, title="outside", content="c")
        db.add_all([note, child, outside])
        db.flush()
        child.parent_note_id = note.id
        note.assigned_customers.append(customer)
        db.add_all([
            NoteTag(note_id=note.id, tag_name="t"),
            NoteAssignment(note_id=note.id, person_id=person.id),
            NoteImage(note_id=note.id, filename="f", mime_type="image/png", data=b"x"),
            NoteVersion(note_id=note.id, version_number=1, title="v"),
            NoteLink(source_note_id=note.id, target_note_id=child.id),
            NoteLink(source_note_id=outside.id, target_note_id=note.id),  # link FROM another account's note
        ])

        recurring = RecurringActionItem(
            account_id=account.id, title="r", recurrence_pattern=RecurrencePattern.WEEKLY, next_generation_date=date(2030, 1, 1)
        )
        db.add(recurring)
        db.flush()
        item = ActionItem(account_id=account.id, title="a", parent_recurring_id=recurring.id)
        item.assigned_customers.append(customer)
        db.add(item)
        db.flush()
        db.add_all([ActionItemNote(action_item_id=item.id, note_id=note.id), ActionItemPerson(action_item_id=item.id, person_id=person.id)])
        db.commit()
        g.account_id, g.other_id, g.person_id, g.customer_id, g.cluster_id, g.role_id = (
            account.id, other.id, person.id, customer.id, cluster.id, role.id,
        )
        g.note_id, g.child_id, g.outside_id, g.item_id, g.recurring_id = note.id, child.id, outside.id, item.id, recurring.id
    return g


def _assert_account_gone_without_orphans(g):
    assert _violations() == []
    assert _count("accounts", f"id = {g.account_id}") == 0
    for table in ("notes", "action_items", "recurring_action_items"):
        assert _count(table, f"account_id = {g.account_id}") == 0
    for table in ("person_accounts", "customer_accounts", "account_clusters"):
        assert _count(table, f"account_id = {g.account_id}") == 0
    for table in ("note_tags", "note_assignments", "note_images", "note_versions", "note_customers", "action_item_notes"):
        assert _count(table, f"note_id IN ({g.note_id}, {g.child_id})") == 0
    for table in ("action_item_persons", "action_item_customers", "action_item_notes"):
        assert _count(table, f"action_item_id = {g.item_id}") == 0
    assert _count("note_links", f"{g.note_id} IN (source_note_id, target_note_id) OR {g.child_id} IN (source_note_id, target_note_id)") == 0
    # nothing that is not owned by the account was touched
    assert _count("accounts", f"id = {g.other_id}") == 1
    assert _count("notes", f"id = {g.outside_id}") == 1
    assert _count("persons", f"id = {g.person_id}") == 1
    assert _count("customers", f"id = {g.customer_id}") == 1
    assert _count("clusters", f"id = {g.cluster_id}") == 1
    assert _count("roles", f"id = {g.role_id}") == 1


# --------------------------------------------------------------------- enforcement


def test_app_engine_enforces_foreign_keys():
    with engine.connect() as conn:
        assert conn.exec_driver_sql("PRAGMA foreign_keys").scalar() == 1
    with pytest.raises(IntegrityError):
        with engine.begin() as conn:
            conn.execute(text("INSERT INTO account_clusters (account_id, cluster_id) VALUES (987654, 987654)"))


def test_sqlite_ignores_foreign_keys_without_the_pragma(tmp_path):
    """The behaviour this change fixes: a plain connection accepts dangling rows."""
    plain = create_engine(f"sqlite:///{tmp_path / 'plain.db'}")
    Base.metadata.create_all(plain)
    with plain.begin() as conn:
        assert conn.exec_driver_sql("PRAGMA foreign_keys").scalar() == 0
        conn.execute(text("INSERT INTO account_clusters (account_id, cluster_id) VALUES (987654, 987654)"))
    enable_sqlite_foreign_keys(plain)
    plain.dispose()
    with plain.connect() as conn:
        assert conn.exec_driver_sql("PRAGMA foreign_keys").scalar() == 1


def test_database_cascade_runs_for_a_plain_sql_delete():
    g = _build_graph("sql")
    with engine.begin() as conn:
        conn.execute(text("DELETE FROM accounts WHERE id = :id"), {"id": g.account_id})
    _assert_account_gone_without_orphans(g)


# ------------------------------------------------------------------ delete paths


def test_account_delete_via_api_leaves_no_orphans():
    g = _build_graph("api")
    assert client.delete(f"/api/accounts/{g.account_id}").status_code == 204
    _assert_account_gone_without_orphans(g)


def test_account_delete_via_mcp_leaves_no_orphans():
    g = _build_graph("mcp")
    _mcp_call("bublex_delete_account", {"account_id": g.account_id})
    _assert_account_gone_without_orphans(g)


def test_note_delete_removes_dependents_and_detaches_child_notes():
    g = _build_graph("note")
    assert client.delete(f"/api/notes/{g.note_id}").status_code == 204
    assert _violations() == []
    for table in ("note_tags", "note_assignments", "note_images", "note_versions", "note_customers", "action_item_notes"):
        assert _count(table, f"note_id = {g.note_id}") == 0
    assert _count("note_links", f"{g.note_id} IN (source_note_id, target_note_id)") == 0
    assert _count("notes", f"id = {g.child_id} AND parent_note_id IS NULL") == 1  # SET NULL, child survives
    assert _count("action_items", f"id = {g.item_id}") == 1


def test_note_delete_via_mcp_leaves_no_orphans():
    g = _build_graph("mcpnote")
    _mcp_call("bublex_delete_note", {"note_id": g.note_id})
    assert _violations() == []
    assert _count("notes", f"id = {g.note_id}") == 0


def test_person_customer_cluster_deletes_remove_their_join_rows():
    g = _build_graph("joins")
    assert client.delete(f"/api/persons/{g.person_id}").status_code == 204
    assert client.delete(f"/api/customers/{g.customer_id}").status_code == 204
    assert client.delete(f"/api/clusters/{g.cluster_id}").status_code == 204
    assert _violations() == []
    assert _count("person_accounts", f"person_id = {g.person_id}") == 0
    assert _count("note_assignments", f"person_id = {g.person_id}") == 0
    assert _count("action_item_persons", f"person_id = {g.person_id}") == 0
    for table in ("customer_accounts", "note_customers", "action_item_customers"):
        assert _count(table, f"customer_id = {g.customer_id}") == 0
    assert _count("account_clusters", f"cluster_id = {g.cluster_id}") == 0
    assert _count("accounts", f"id = {g.account_id}") == 1  # parents of the join rows survive


def test_person_delete_via_mcp_and_role_delete_rules():
    g = _build_graph("role")
    # a role that people hold is protected (409), so the FK from persons.role_id never fires
    assert client.delete(f"/api/roles/{g.role_id}").status_code == 409
    _mcp_call("bublex_delete_person", {"person_id": g.person_id})
    assert _violations() == []
    assert client.delete(f"/api/roles/{g.role_id}").status_code == 204
    assert _violations() == []


def test_action_item_and_recurring_item_deletes():
    g = _build_graph("items")
    assert client.delete(f"/api/recurring-action-items/{g.recurring_id}").status_code == 204
    assert _violations() == []
    assert _count("action_items", f"id = {g.item_id} AND parent_recurring_id IS NULL") == 1  # SET NULL
    assert client.delete(f"/api/action-items/{g.item_id}").status_code == 204
    assert _violations() == []
    for table in ("action_item_notes", "action_item_persons", "action_item_customers"):
        assert _count(table, f"action_item_id = {g.item_id}") == 0
    assert _count("notes", f"id = {g.note_id}") == 1


def test_a_dangling_reference_is_now_rejected():
    g = _build_graph("dangling")
    with pytest.raises(IntegrityError):
        with SessionLocal() as db:
            db.add(NoteAssignment(note_id=g.note_id, person_id=987654))
            db.commit()


def test_api_reports_a_dangling_reference_as_a_conflict_not_a_server_error():
    response = client.post("/api/persons", json={"name": "Ghost role", "role_id": 987654})
    assert response.status_code == 409, response.text
    assert "does not exist" in response.json()["detail"]
    assert _count("persons", "name = 'Ghost role'") == 0


# ---------------------------------------------------- migration helper and cleanup


def test_begin_without_foreign_keys_switches_off_and_restores():
    with begin_without_foreign_keys(engine) as conn:
        assert conn.exec_driver_sql("PRAGMA foreign_keys").scalar() == 0
        conn.execute(text("INSERT INTO account_clusters (account_id, cluster_id) VALUES (987654, 987654)"))
        conn.execute(text("DELETE FROM account_clusters WHERE account_id = 987654"))
    with engine.connect() as conn:
        assert conn.exec_driver_sql("PRAGMA foreign_keys").scalar() == 1
    # restored even when the body fails, and the failed work is rolled back
    with pytest.raises(RuntimeError):
        with begin_without_foreign_keys(engine) as conn:
            conn.execute(text("INSERT INTO account_clusters (account_id, cluster_id) VALUES (987655, 987655)"))
            raise RuntimeError("boom")
    assert _count("account_clusters", "account_id = 987655") == 0
    with engine.connect() as conn:
        assert conn.exec_driver_sql("PRAGMA foreign_keys").scalar() == 1


def test_dropping_a_parent_table_cascades_only_while_enforcement_is_on(tmp_path):
    """Why migrations that rebuild a table run without enforcement (see runner.py)."""
    scratch = create_engine(f"sqlite:///{tmp_path / 'rebuild.db'}")
    enable_sqlite_foreign_keys(scratch)

    def fresh_tables(conn):
        conn.execute(text("DROP TABLE IF EXISTS child"))
        conn.execute(text("DROP TABLE IF EXISTS parent"))
        conn.execute(text("CREATE TABLE parent (id INTEGER PRIMARY KEY)"))
        conn.execute(text("CREATE TABLE child (id INTEGER PRIMARY KEY, pid INTEGER REFERENCES parent(id) ON DELETE CASCADE)"))
        conn.execute(text("INSERT INTO parent (id) VALUES (1)"))
        conn.execute(text("INSERT INTO child (id, pid) VALUES (1, 1)"))

    with scratch.begin() as conn:
        fresh_tables(conn)
        conn.execute(text("DROP TABLE parent"))
        assert conn.execute(text("SELECT count(*) FROM child")).scalar() == 0  # wiped by the implicit DELETE

    with begin_without_foreign_keys(scratch) as conn:
        fresh_tables(conn)
        conn.execute(text("CREATE TABLE parent_new (id INTEGER PRIMARY KEY)"))
        conn.execute(text("INSERT INTO parent_new SELECT id FROM parent"))
        conn.execute(text("DROP TABLE parent"))
        conn.execute(text("ALTER TABLE parent_new RENAME TO parent"))
    with scratch.connect() as conn:
        assert conn.execute(text("SELECT count(*) FROM child")).scalar() == 1
        assert conn.exec_driver_sql("PRAGMA foreign_key_check").fetchall() == []


def test_orphan_cleanup_repairs_by_the_declared_rule_and_is_idempotent(tmp_path):
    legacy = create_engine(f"sqlite:///{tmp_path / 'orphans.db'}")  # no pragma: how old databases were written
    Base.metadata.create_all(legacy)
    with legacy.begin() as conn:
        conn.execute(text("INSERT INTO accounts (name) VALUES ('Keep')"))
        ok = conn.execute(text("SELECT id FROM accounts WHERE name = 'Keep'")).scalar()
        conn.execute(text("INSERT INTO persons (name, show_in_main_filter) VALUES ('P', 0)"))
        person = conn.execute(text("SELECT id FROM persons")).scalar()
        conn.execute(text("INSERT INTO person_accounts (person_id, account_id) VALUES (:p, :a)"), {"p": person, "a": ok})
        # orphans: join rows, a note of a missing account with its own children, SET NULL / nullable columns
        conn.execute(text("INSERT INTO person_accounts (person_id, account_id) VALUES (:p, 9001)"), {"p": person})
        conn.execute(text("INSERT INTO notes (id, account_id, title, meeting_type, is_archived, is_sensitive) VALUES (77, 9002, 'lost', 'internal', 0, 0)"))
        conn.execute(text("INSERT INTO note_tags (note_id, tag_name) VALUES (77, 'x')"))
        conn.execute(text("INSERT INTO notes (id, account_id, title, meeting_type, is_archived, is_sensitive, parent_note_id) VALUES (78, :a, 'kid', 'internal', 0, 0, 5555)"), {"a": ok})
        conn.execute(text("INSERT INTO persons (name, show_in_main_filter, role_id) VALUES ('NoRole', 0, 4242)"))
        conn.execute(text("INSERT INTO note_images (id, note_id, filename, mime_type, data) VALUES ('img', 6666, 'f', 'image/png', x'00')"))
        conn.execute(text("INSERT INTO action_items (account_id, title, status, parent_recurring_id, is_archived, auto_archive_exempt) VALUES (:a, 'ai', 'OPEN', 3333, 0, 0)"), {"a": ok})
        assert len(_violations(conn)) == 6  # the tag is only orphaned once its note is deleted

    with begin_without_foreign_keys(legacy) as conn:
        report = repair_orphans(conn)
    assert report == {
        "person_accounts.account_id: row deleted": 1,
        "notes.account_id: row deleted": 1,
        "note_tags.note_id: row deleted": 1,  # child of the deleted note, found on the second pass
        "notes.parent_note_id: set to NULL": 1,
        "persons.role_id: set to NULL": 1,
        "note_images.note_id: row deleted": 1,
        "action_items.parent_recurring_id: set to NULL": 1,
    }
    with legacy.begin() as conn:
        assert _violations(conn) == []
        assert conn.execute(text("SELECT count(*) FROM person_accounts")).scalar() == 1  # the valid row stays
        assert conn.execute(text("SELECT count(*) FROM notes WHERE id = 78")).scalar() == 1
        assert conn.execute(text("SELECT count(*) FROM action_items WHERE parent_recurring_id IS NULL")).scalar() == 1
    with begin_without_foreign_keys(legacy) as conn:
        assert repair_orphans(conn) == {}
