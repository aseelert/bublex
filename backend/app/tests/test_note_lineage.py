"""Note lineage: one call returns the linked-note graph and the activities linked to its notes."""
import os
import sys
import tempfile

_DB_PATH = os.path.join(tempfile.gettempdir(), "bublex_note_lineage.db")
if os.path.exists(_DB_PATH):
    os.remove(_DB_PATH)
os.environ["DATABASE_URL"] = f"sqlite:///{_DB_PATH}"
sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..")))

from datetime import date, timedelta  # noqa: E402

from fastapi.testclient import TestClient  # noqa: E402
from sqlalchemy import event  # noqa: E402

from app.database import SessionLocal, engine, init_db  # noqa: E402
from app.main import app  # noqa: E402
from app.models import Account, ActionItem, ActionItemNote, ActionItemPerson, Note, Person  # noqa: E402
from app.models.action_item import ActionItemStatus  # noqa: E402
from app.models.note_link import NoteLink  # noqa: E402

init_db()
client = TestClient(app)


def _seed():
    """n1 -follows-> n2 -follows-> n3 -follows-> n4 -follows-> n5, n6 blocks n2 (sensitive), n7 unrelated."""
    db = SessionLocal()
    try:
        account = Account(name="Lineage Co")
        db.add(account)
        db.flush()
        notes = []
        for i in range(1, 8):
            note = Note(
                account_id=account.id,
                title=f"Note {i}",
                content=f"SECRET BODY {i}",
                is_sensitive=(i == 6),
            )
            db.add(note)
            notes.append(note)
        db.flush()
        n = [x.id for x in notes]
        for a, b in [(0, 1), (1, 2), (2, 3), (3, 4)]:
            db.add(NoteLink(source_note_id=n[a], target_note_id=n[b], link_type="follows"))
        db.add(NoteLink(source_note_id=n[1], target_note_id=n[5], link_type="blocks"))

        person = Person(name="Pia Owner")
        db.add(person)
        db.flush()
        soon = ActionItem(account_id=account.id, title="Send offer", status=ActionItemStatus.OPEN,
                          due_date=date.today() + timedelta(days=3), description="PRIVATE DESCRIPTION")
        nodue = ActionItem(account_id=account.id, title="Think about it", status=ActionItemStatus.OPEN)
        archived = ActionItem(account_id=account.id, title="Old", status=ActionItemStatus.COMPLETED,
                              due_date=date.today(), is_archived=True)
        far = ActionItem(account_id=account.id, title="Far away", status=ActionItemStatus.OPEN,
                         due_date=date.today() + timedelta(days=30))
        db.add_all([soon, nodue, archived, far])
        db.flush()
        db.add_all([
            ActionItemNote(action_item_id=soon.id, note_id=n[1]),
            ActionItemNote(action_item_id=soon.id, note_id=n[2]),
            ActionItemNote(action_item_id=nodue.id, note_id=n[1]),
            ActionItemNote(action_item_id=archived.id, note_id=n[1]),
            ActionItemNote(action_item_id=far.id, note_id=n[6]),
            ActionItemPerson(action_item_id=soon.id, person_id=person.id),
        ])
        db.commit()
        return n, soon.id
    finally:
        db.close()


NOTES, SOON_ID = _seed()


def test_lineage_returns_nodes_edges_and_activities_without_content():
    r = client.get(f"/api/notes/{NOTES[1]}/lineage", params={"depth": 1})
    assert r.status_code == 200, r.text
    data = r.json()
    ids = {n["id"] for n in data["nodes"]}
    assert ids == {NOTES[0], NOTES[1], NOTES[2], NOTES[5]}
    assert {(e["source"], e["target"], e["link_type"]) for e in data["edges"]} == {
        (NOTES[0], NOTES[1], "follows"),
        (NOTES[1], NOTES[2], "follows"),
        (NOTES[1], NOTES[5], "blocks"),
    }
    assert "SECRET BODY" not in r.text and "PRIVATE DESCRIPTION" not in r.text
    sensitive = next(n for n in data["nodes"] if n["id"] == NOTES[5])
    assert sensitive["is_sensitive"] is True and sensitive["title"] == "Note 6"
    assert "content" not in sensitive
    assert data["root_note_id"] == NOTES[1] and data["truncated"] is False


def test_lineage_activities_are_linked_filtered_and_have_owners():
    data = client.get(f"/api/notes/{NOTES[1]}/lineage", params={"depth": 1}).json()
    by_title = {a["title"]: a for a in data["activities"]}
    assert set(by_title) == {"Send offer", "Think about it"}  # archived hidden, "Far away" is on an unreached note
    offer = by_title["Send offer"]
    assert offer["id"] == SOON_ID
    assert offer["due_date"] == (date.today() + timedelta(days=3)).isoformat()
    assert offer["owners"] == ["Pia Owner"]
    assert offer["note_ids"] == sorted([NOTES[1], NOTES[2]])
    assert by_title["Think about it"]["due_date"] is None
    # sorted: dated first
    assert data["activities"][0]["title"] == "Send offer"

    with_archived = client.get(f"/api/notes/{NOTES[1]}/lineage", params={"depth": 1, "include_archived": True}).json()
    assert "Old" in {a["title"] for a in with_archived["activities"]}


def test_lineage_depth_limits_the_walk():
    shallow = client.get(f"/api/notes/{NOTES[0]}/lineage", params={"depth": 1}).json()
    assert {n["id"] for n in shallow["nodes"]} == {NOTES[0], NOTES[1]}
    deep = client.get(f"/api/notes/{NOTES[0]}/lineage", params={"depth": 6}).json()
    assert {n["id"] for n in deep["nodes"]} == set(NOTES[:6])  # n7 is not connected
    alone = client.get(f"/api/notes/{NOTES[6]}/lineage").json()
    assert [n["id"] for n in alone["nodes"]] == [NOTES[6]] and alone["edges"] == []
    zero = client.get(f"/api/notes/{NOTES[1]}/lineage", params={"depth": 0}).json()
    assert [n["id"] for n in zero["nodes"]] == [NOTES[1]]


def test_lineage_unknown_note_is_404():
    assert client.get("/api/notes/999999/lineage").status_code == 404


def test_lineage_query_count_does_not_grow_with_the_number_of_notes():
    statements = []

    def count(conn, cursor, statement, *args):
        statements.append(statement)

    event.listen(engine, "before_cursor_execute", count)
    try:
        client.get(f"/api/notes/{NOTES[0]}/lineage", params={"depth": 6})
    finally:
        event.remove(engine, "before_cursor_execute", count)
    # 5 notes in the chain; a per-note lookup would need far more than this.
    assert len(statements) <= 20, len(statements)


def test_lineage_over_mcp_is_compact_and_has_no_content():
    response = client.post(
        "/mcp",
        json={"jsonrpc": "2.0", "id": 1, "method": "tools/call",
              "params": {"name": "bublex_get_note_lineage", "arguments": {"note_id": NOTES[1], "depth": 1}}},
    )
    assert response.status_code == 200, response.text
    payload = response.json()
    assert "error" not in payload, payload
    data = payload["result"]["structuredContent"]
    assert "SECRET BODY" not in response.text and "PRIVATE DESCRIPTION" not in response.text
    offer = next(a for a in data["activities"] if a["title"] == "Send offer")
    assert offer["days_left"] == 3 and offer["overdue"] is False
    follows = next(e for e in data["edges"] if e["link_type"] == "follows" and e["source_note_id"] == NOTES[0])
    assert "follows from" in follows["meaning"]

    missing = client.post(
        "/mcp",
        json={"jsonrpc": "2.0", "id": 2, "method": "tools/call",
              "params": {"name": "bublex_get_note_lineage", "arguments": {"note_id": 999999}}},
    ).json()
    assert missing["result"]["isError"] is True and "not found" in missing["result"]["content"][0]["text"]
