"""Merge notes: POST /api/notes/merge and the MCP tool bublex_merge_notes (no schema change)."""
import os
import sys
import tempfile

_DB_PATH = os.path.join(tempfile.gettempdir(), "bublex_note_merge.db")
if os.path.exists(_DB_PATH):
    os.remove(_DB_PATH)
os.environ["DATABASE_URL"] = f"sqlite:///{_DB_PATH}"
sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..")))

from datetime import date  # noqa: E402

from fastapi.testclient import TestClient  # noqa: E402

from app.database import SessionLocal, init_db  # noqa: E402
from app.main import app  # noqa: E402
from app.models import Account, ActionItem, ActionItemNote, Note, NoteAssignment, NoteImage, NoteTag, Opportunity, OpportunityNote, Person  # noqa: E402
from app.models.note_link import NoteLink  # noqa: E402
from app.models.note_version import NoteVersion  # noqa: E402
from app.services.note_merge import default_target, demote_headings  # noqa: E402
import app.services.embedding_queue as eq  # noqa: E402

init_db()
eq.schedule_note_embedding = lambda *a, **k: True
client = TestClient(app)


def _seed():
    db = SessionLocal()
    try:
        acc = Account(name=f"Merge {os.urandom(3).hex()}")
        other = Account(name=f"Other {os.urandom(3).hex()}")
        db.add_all([acc, other]); db.flush()
        p1, p2 = Person(name="Anna"), Person(name="Bert")
        db.add_all([p1, p2]); db.flush()
        a = Note(account_id=acc.id, title="Old call", content="## Topics\n- cloud", due_date=date(2026, 1, 5))
        b = Note(account_id=acc.id, title="Newest", content="Main text\n\n## Next steps\n- go", due_date=date(2026, 3, 9))
        c = Note(account_id=acc.id, title="Middle", content="# Big\nbody", due_date=date(2026, 2, 7), is_sensitive=True)
        x = Note(account_id=other.id, title="Elsewhere", content="x")
        db.add_all([a, b, c, x]); db.flush()
        db.add_all([NoteTag(note_id=a.id, tag_name="t1"), NoteTag(note_id=b.id, tag_name="t1"), NoteTag(note_id=c.id, tag_name="t2"),
                    NoteAssignment(note_id=a.id, person_id=p1.id), NoteAssignment(note_id=c.id, person_id=p2.id)])
        db.add(NoteImage(note_id=a.id, filename="f.bin", mime_type="application/pdf", data=b"x", kind="file"))
        act = ActionItem(account_id=acc.id, title="Do it")
        opp = Opportunity(account_id=acc.id, title="Deal", link="https://x/y")
        db.add_all([act, opp]); db.flush()
        db.add_all([ActionItemNote(action_item_id=act.id, note_id=a.id), OpportunityNote(opportunity_id=opp.id, note_id=c.id)])
        z = Note(account_id=acc.id, title="Outside", content="z", parent_note_id=a.id)
        db.add(z); db.flush()
        db.add_all([NoteLink(source_note_id=a.id, target_note_id=z.id, link_type="related"),
                    NoteLink(source_note_id=c.id, target_note_id=z.id, link_type="related"),
                    NoteLink(source_note_id=a.id, target_note_id=c.id, link_type="related")])
        db.commit()
        return dict(a=a.id, b=b.id, c=c.id, x=x.id, z=z.id, act=act.id, opp=opp.id)
    finally:
        db.close()


def _merge(ids, **kw):
    return client.post("/api/notes/merge", json={"note_ids": ids, **kw})


def test_helpers():
    assert demote_headings("# A\n## B\n### C\n```\n## code\n```") == "### A\n### B\n### C\n```\n## code\n```"


def test_dry_run_writes_nothing_and_previews():
    s = _seed()
    r = _merge([s["a"], s["b"], s["c"]], dry_run=True)
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["target_id"] == s["b"] and body["dry_run"] is True
    assert body["moved"] == {"files": 1, "activities": 1, "opportunities": 1, "links": 1, "people": 2, "customers": 0, "tags": 1}
    db = SessionLocal()
    try:
        assert db.query(Note).filter(Note.id == s["a"]).one().is_archived is False
        assert db.query(NoteVersion).filter(NoteVersion.note_id == s["b"]).count() == 0
        assert db.query(Note).filter(Note.id == s["b"]).one().title == "Newest"
    finally:
        db.close()


def test_merge_archives_by_default_and_moves_everything():
    s = _seed()
    r = _merge([s["a"], s["b"], s["c"]], title="All in one")
    assert r.status_code == 200, r.text
    body = r.json()
    note = body["note"]
    assert note["id"] == s["b"] and note["title"] == "All in one" and note["is_sensitive"] is True
    content = note["content"]
    assert content.startswith("Main text")
    assert content.index("## Middle (07.02.2026)") < content.index("## Old call (05.01.2026)")  # newest first
    assert "### Big" in content and "### Topics" in content
    assert "\n## Next steps" in content.split("## Middle")[0]  # the main note's own headings stay as they are
    assert sorted(t for t in note["tags"]) == ["t1", "t2"]
    assert sorted(p["name"] for p in note["assigned_persons"]) == ["Anna", "Bert"]
    db = SessionLocal()
    try:
        assert db.query(Note).filter(Note.id == s["a"]).one().is_archived is True
        assert db.query(Note).filter(Note.id == s["c"]).one().is_archived is True
        assert db.query(NoteImage).filter(NoteImage.note_id == s["b"]).count() == 1
        assert [r.note_id for r in db.query(ActionItemNote).filter(ActionItemNote.action_item_id == s["act"])] == [s["b"]]
        assert [r.note_id for r in db.query(OpportunityNote).filter(OpportunityNote.opportunity_id == s["opp"])] == [s["b"]]
        links = {(l.source_note_id, l.target_note_id) for l in db.query(NoteLink)}
        assert (s["b"], s["z"]) in links and (s["a"], s["z"]) not in links
        assert not any(l[0] == l[1] for l in links)
        assert len([l for l in links if l == (s["b"], s["z"])]) == 1
        assert db.query(Note).filter(Note.id == s["z"]).one().parent_note_id == s["b"]
        v = db.query(NoteVersion).filter(NoteVersion.note_id == s["b"]).one()
        assert v.change_summary == "Before merge" and v.title == "Newest" and v.content.startswith("Main text")
    finally:
        db.close()


def test_delete_option_removes_originals():
    s = _seed()
    r = _merge([s["a"], s["c"]], originals="delete", target_id=s["a"])
    assert r.status_code == 200, r.text
    assert client.get(f"/api/notes/{s['c']}").status_code == 404
    assert client.get(f"/api/notes/{s['a']}").status_code == 200
    db = SessionLocal()
    try:
        assert [r.note_id for r in db.query(OpportunityNote).filter(OpportunityNote.opportunity_id == s["opp"])] == [s["a"]]
    finally:
        db.close()


def test_keep_option():
    s = _seed()
    assert _merge([s["a"], s["b"]], originals="keep").status_code == 200
    assert client.get(f"/api/notes/{s['a']}").json()["is_archived"] is False


def test_different_accounts_and_bad_input_are_422():
    s = _seed()
    assert _merge([s["a"], s["x"]]).status_code == 422
    assert _merge([s["a"]]).status_code == 422
    assert _merge([s["a"], s["b"]], target_id=s["x"]).status_code == 422
    assert _merge([s["a"], s["b"]], originals="burn").status_code == 422
    assert _merge([s["a"], 999999]).status_code == 404


def test_default_target_is_newest():
    db = SessionLocal()
    try:
        s = _seed()
        notes = db.query(Note).filter(Note.id.in_([s["a"], s["b"], s["c"]])).all()
        assert default_target(notes).id == s["b"]
    finally:
        db.close()


def test_mcp_tool():
    s = _seed()

    def call(args):
        r = client.post("/mcp", json={"jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": {"name": "bublex_merge_notes", "arguments": args}})
        assert r.status_code == 200, r.text
        return r.json()

    dry = call({"note_ids": [s["a"], s["c"]], "dry_run": True})["result"]["structuredContent"]
    assert dry["preview"] is None  # sensitive: no content over MCP
    done = call({"note_ids": [s["a"], s["b"]]})["result"]["structuredContent"]
    assert done["target_id"] == s["b"] and "content" not in done["note"]
    assert "error" in call({"note_ids": [s["a"], s["x"]]}) or call({"note_ids": [s["a"], s["x"]]})["result"].get("isError")
