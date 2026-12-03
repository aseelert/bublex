"""Note stacks: one note under another in the notes list (a 'stacked' link), with move, loop guard and unstack."""
import os
import sys
import tempfile

_DB_PATH = os.path.join(tempfile.gettempdir(), "bublex_note_stacks.db")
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


def _account(name):
    r = client.post("/api/accounts", json={"name": name})
    assert r.status_code in (200, 201), r.text
    return r.json()["id"]


def _note(account_id, title):
    r = client.post(f"/api/accounts/{account_id}/notes", json={"title": title, "content": f"{title} text", "meeting_date": "2026-11-20"})
    assert r.status_code in (200, 201), r.text
    return r.json()["id"]


def _stacked_links(note_id):
    return [l for l in client.get(f"/api/notes/{note_id}/links").json() if l["link_type"] == "stacked"]


def test_stack_move_unstack_and_content_stays():
    acc = _account("Harbor Insurance Stack Test")
    top, a, b = _note(acc, "Kickoff"), _note(acc, "Follow-up"), _note(acc, "Workshop")
    before = client.get(f"/api/notes/{a}").json()

    r = client.post(f"/api/notes/{a}/stack", json={"under_note_id": top})
    assert r.status_code == 200 and r.json()["changed"] is True and r.json()["previous_under_note_id"] is None
    link = _stacked_links(a)[0]
    assert (link["source_note_id"], link["target_note_id"]) == (top, a)  # source = on top, target = under it

    # stacking again moves the note: one place only
    r = client.post(f"/api/notes/{a}/stack", json={"under_note_id": b})
    assert r.json()["previous_under_note_id"] == top
    assert [(l["source_note_id"], l["target_note_id"]) for l in _stacked_links(a)] == [(b, a)]
    # the same place again changes nothing
    assert client.post(f"/api/notes/{a}/stack", json={"under_note_id": b}).json()["changed"] is False

    after = client.get(f"/api/notes/{a}").json()
    assert after["content"] == before["content"] and after["title"] == before["title"]  # only grouped, never changed

    r = client.delete(f"/api/notes/{a}/stack")
    assert r.status_code == 200 and r.json()["previous_under_note_id"] == b and _stacked_links(a) == []
    assert client.delete(f"/api/notes/{a}/stack").json()["changed"] is False


def test_loops_self_other_account_and_unknown_notes_are_refused():
    acc = _account("Bluefield Energy Stack Test")
    other = _account("Acme Retail Stack Test")
    x, y, z = _note(acc, "One"), _note(acc, "Two"), _note(acc, "Three")
    foreign = _note(other, "Elsewhere")
    assert client.post(f"/api/notes/{y}/stack", json={"under_note_id": x}).status_code == 200
    assert client.post(f"/api/notes/{z}/stack", json={"under_note_id": y}).status_code == 200
    r = client.post(f"/api/notes/{x}/stack", json={"under_note_id": z})  # x -> y -> z -> x would loop
    assert r.status_code == 400 and "loop" in r.json()["detail"]
    assert client.post(f"/api/notes/{x}/stack", json={"under_note_id": x}).status_code == 400
    assert client.post(f"/api/notes/{x}/stack", json={"under_note_id": foreign}).status_code == 400
    assert client.post(f"/api/notes/{x}/stack", json={"under_note_id": 999999}).status_code == 404
    # a plain link of type stacked follows the same rules
    r = client.post(f"/api/notes/{z}/links", json={"target_note_id": x, "link_type": "stacked"})
    assert r.status_code == 400


def test_mcp_stack_tools_and_create_note_link_use_the_same_rules():
    acc = _account("Priya Stack MCP Test")
    top, child = _note(acc, "Top"), _note(acc, "Child")
    db = SessionLocal()
    try:
        out = mcp_api.TOOL_HANDLERS["bublex_stack_note"](db, {"note_id": child, "under_note_id": top})
        assert out["changed"] is True
        again = mcp_api.TOOL_HANDLERS["bublex_create_note_link"](db, {"source_note_id": top, "target_note_id": child, "link_type": "stacked"})
        assert again["created"] is False and again["link"]["link_type"] == "stacked"
        try:
            mcp_api.TOOL_HANDLERS["bublex_stack_note"](db, {"note_id": top, "under_note_id": child})
            raise AssertionError("a loop must be refused")
        except ValueError as exc:
            assert "loop" in str(exc)
        assert mcp_api.TOOL_HANDLERS["bublex_unstack_note"](db, {"note_id": child})["previous_under_note_id"] == top
    finally:
        db.close()


def test_stacks_stay_out_of_the_lineage_and_graph():
    acc = _account("Cedar Health Stack Lineage Test")
    top, child = _note(acc, "Top note"), _note(acc, "Under it")
    client.post(f"/api/notes/{child}/stack", json={"under_note_id": top})
    lineage = client.get(f"/api/notes/{top}/lineage").json()
    assert [n["id"] for n in lineage["nodes"]] == [top] and lineage["edges"] == []
    graph = client.get(f"/api/notes/{top}/graph").json()
    assert graph["edges"] == []
