"""Related-note suggestions: no content, no sensitive/archived/linked notes, MCP tool, 404."""
import os
import sys
import tempfile

_DB_PATH = os.path.join(tempfile.gettempdir(), "bublex_related_notes.db")
if os.path.exists(_DB_PATH):
    os.remove(_DB_PATH)
os.environ["DATABASE_URL"] = f"sqlite:///{_DB_PATH}"
sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..")))

from fastapi.testclient import TestClient  # noqa: E402

from app.api import mcp_overview  # noqa: E402
from app.database import SessionLocal, init_db  # noqa: E402
from app.main import app  # noqa: E402
from app.models import Account, Note  # noqa: E402
from app.models.note_link import NoteLink  # noqa: E402
from app.services import related_notes  # noqa: E402

init_db()
client = TestClient(app)


class FakeStore:
    """Every note has one chunk; search returns notes with fixed scores."""
    SCORES = {}

    def get_chunks_for_note(self, note_id, output_fields=None):
        return [{"chunk_index": 0, "embedding": [1.0, 0.0]}]

    def search(self, embedding, account_id=None, limit=10, output_fields=None, is_archived=None, **kw):
        return [{"note_id": nid, "score": s} for nid, s in self.SCORES.items()]


def _seed():
    db = SessionLocal()
    try:
        acc = Account(name="Related Co")
        personal = Account(name="Private Co", is_personal=True)
        db.add_all([acc, personal])
        db.flush()
        spec = [("Open note", False, False, acc), ("Good match", False, False, acc), ("Linked already", False, False, acc),
                ("Archived", True, False, acc), ("Sensitive", False, True, acc), ("Weak", False, False, acc),
                ("Private account note", False, False, personal), ("Sensitive source", False, True, acc)]
        notes = []
        for title, arch, sens, a in spec:
            n = Note(account_id=a.id, title=title, content=f"BODY {title}", is_archived=arch, is_sensitive=sens)
            db.add(n)
            notes.append(n)
        db.flush()
        ids = [n.id for n in notes]
        db.add(NoteLink(source_note_id=ids[0], target_note_id=ids[2], link_type="related"))
        db.commit()
        return ids
    finally:
        db.close()


IDS = _seed()


def _patch(monkeypatch):
    FakeStore.SCORES = {IDS[0]: 1.0, IDS[1]: 0.9, IDS[2]: 0.95, IDS[3]: 0.92, IDS[4]: 0.91, IDS[5]: 0.01, IDS[6]: 0.93}
    monkeypatch.setattr(related_notes, "MilvusService", FakeStore)
    monkeypatch.setattr(related_notes, "vector_search_paused", lambda db: False)


def test_suggests_only_unlinked_visible_close_notes_without_content(monkeypatch):
    _patch(monkeypatch)
    r = client.get(f"/api/notes/{IDS[0]}/related")
    assert r.status_code == 200
    data = r.json()
    assert [s["note_id"] for s in data["suggestions"]] == [IDS[1]]
    assert "BODY" not in r.text and "content" not in data["suggestions"][0]


def test_same_account_only_drops_other_accounts(monkeypatch):
    """The note panel asks with same_account_only: a close note of another account must not appear."""
    _patch(monkeypatch)
    db = SessionLocal()
    try:
        other = Account(name="Other Customer Co")
        db.add(other)
        db.flush()
        n = Note(account_id=other.id, title="Other customer match", content="BODY other")
        db.add(n)
        db.commit()
        other_id = n.id
    finally:
        db.close()
    FakeStore.SCORES[other_id] = 0.97
    mixed = client.get(f"/api/notes/{IDS[0]}/related").json()["suggestions"]
    assert other_id in [s["note_id"] for s in mixed]
    only = client.get(f"/api/notes/{IDS[0]}/related", params={"same_account_only": True}).json()["suggestions"]
    assert [s["note_id"] for s in only] == [IDS[1]]


def test_suggestion_names_shared_products_people_and_tags(monkeypatch):
    """`shared` lists names both notes have in common, never note text."""
    from app.models.note import NoteAssignment, NoteTag
    from app.models.person import Person
    from app.models.product_highlight import ProductHighlight
    _patch(monkeypatch)
    db = SessionLocal()
    try:
        db.add(ProductHighlight(product_name="Zephyr Stream"))
        p = Person(name="Priya Nair")
        db.add(p)
        db.flush()
        for nid in (IDS[0], IDS[1]):
            n = db.get(Note, nid)
            n.content = f"BODY about Zephyr Stream {nid}"
            db.add(NoteAssignment(note_id=nid, person_id=p.id))
            db.add(NoteTag(note_id=nid, tag_name="pilot"))
        db.commit()
    finally:
        db.close()
    s = client.get(f"/api/notes/{IDS[0]}/related").json()["suggestions"][0]
    assert s["note_id"] == IDS[1]
    assert s["shared"] == [{"kind": "product", "label": "Zephyr Stream"}, {"kind": "person", "label": "Priya Nair"}, {"kind": "tag", "label": "pilot"}]


def test_sensitive_note_gets_no_suggestions(monkeypatch):
    _patch(monkeypatch)
    data = client.get(f"/api/notes/{IDS[7]}/related").json()
    assert data["suggestions"] == [] and data["reason"] == "sensitive_note"


def test_unknown_note_is_404():
    assert client.get("/api/notes/999999/related").status_code == 404


def test_index_unavailable_gives_reason(monkeypatch):
    _patch(monkeypatch)
    monkeypatch.setattr(related_notes, "vector_search_paused", lambda db: True)
    assert client.get(f"/api/notes/{IDS[0]}/related").json()["reason"] == "index_unavailable"


def test_mcp_tool_matches_rest(monkeypatch):
    _patch(monkeypatch)
    assert "bublex_get_related_notes" in {t["name"] for t in mcp_overview.OVERVIEW_TOOLS}
    db = SessionLocal()
    try:
        out = mcp_overview.OVERVIEW_HANDLERS["bublex_get_related_notes"](db, {"note_id": IDS[0]})
    finally:
        db.close()
    assert [s["note_id"] for s in out["suggestions"]] == [IDS[1]]
