"""Endpoints the account page relies on to stay fast with hundreds of notes and images."""
import os
import sys
import tempfile

_DB_PATH = os.path.join(tempfile.gettempdir(), "account_page_endpoints.db")
if os.path.exists(_DB_PATH):
    os.remove(_DB_PATH)
os.environ["DATABASE_URL"] = f"sqlite:///{_DB_PATH}"
sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..")))

from fastapi.testclient import TestClient  # noqa: E402

from app.database import SessionLocal, init_db  # noqa: E402
from app.main import app  # noqa: E402
from app.models.note import Note as NoteModel  # noqa: E402
from app.models.note_image import NoteImage  # noqa: E402
import app.api.notes as notes_api  # noqa: E402

init_db()
notes_api._upsert_note_embedding = lambda *args, **kwargs: None
client = TestClient(app)


def _account(name):
    return client.post("/api/accounts", json={"name": name}).json()["id"]


def _note(account_id, title, content="body"):
    response = client.post(f"/api/accounts/{account_id}/notes", json={"title": title, "content": content, "tags": []})
    assert response.status_code == 201, response.text
    return response.json()["id"]


def test_notes_sort_archived_filter_and_paging():
    account_id = _account("Notes Scale")
    ids = [_note(account_id, f"Note {i:02d}", "needle" if i == 7 else "hay") for i in range(12)]

    # archive two notes directly
    with SessionLocal() as db:
        db.query(NoteModel).filter(NoteModel.id.in_(ids[:2])).update({"is_archived": True}, synchronize_session=False)
        db.commit()

    url = f"/api/accounts/{account_id}/notes"
    everything = client.get(url, params={"limit": 200}).json()
    assert len(everything) == 12

    active = client.get(url, params={"archived": "false", "limit": 200}).json()
    archived = client.get(url, params={"archived": "true", "limit": 200}).json()
    assert len(active) == 10 and len(archived) == 2
    assert {n["id"] for n in archived} == set(ids[:2])

    # newest first, and stable paging across pages
    page1 = client.get(url, params={"sort": "created", "archived": "false", "limit": 4, "skip": 0}).json()
    page2 = client.get(url, params={"sort": "created", "archived": "false", "limit": 4, "skip": 4}).json()
    assert [n["id"] for n in page1] == sorted(ids[2:], reverse=True)[:4]
    assert [n["id"] for n in page2] == sorted(ids[2:], reverse=True)[4:8]
    assert not {n["id"] for n in page1} & {n["id"] for n in page2}

    # server-side search keeps working together with the new options
    hits = client.get(url, params={"search": "needle", "sort": "updated", "archived": "false"}).json()
    assert [n["id"] for n in hits] == [ids[7]]

    # default order is unchanged (custom position)
    default = client.get(url, params={"limit": 200}).json()
    assert [n["position"] for n in default] == sorted(n["position"] for n in default)

    assert client.get(url, params={"sort": "bogus"}).status_code == 422


def test_notes_list_reports_total_count_header():
    account_id = _account("Notes Total")
    ids = [_note(account_id, f"Counted note {i:02d}", "needle" if i < 3 else "hay") for i in range(7)]
    with SessionLocal() as db:
        db.query(NoteModel).filter(NoteModel.id == ids[0]).update({"is_archived": True}, synchronize_session=False)
        db.commit()
    url = f"/api/accounts/{account_id}/notes"

    first = client.get(url, params={"limit": 3, "skip": 0})
    assert len(first.json()) == 3 and first.headers["X-Total-Count"] == "7"
    last = client.get(url, params={"limit": 3, "skip": 6})
    assert len(last.json()) == 1 and last.headers["X-Total-Count"] == "7"
    # the total follows the filters, not the page
    assert client.get(url, params={"archived": "false", "limit": 2}).headers["X-Total-Count"] == "6"
    assert client.get(url, params={"search": "needle", "limit": 1}).headers["X-Total-Count"] == "3"
    # the header is readable by browsers on cross-origin calls
    preflight = client.get(url, headers={"Origin": "http://localhost:5173"})
    assert "x-total-count" in preflight.headers.get("access-control-expose-headers", "").lower()


def test_images_can_be_listed_per_account():
    a1, a2 = _account("Images A"), _account("Images B")
    n1, n2 = _note(a1, "With image A"), _note(a2, "With image B")
    with SessionLocal() as db:
        db.add_all([
            NoteImage(id="img-a-1", note_id=n1, filename="a1.png", mime_type="image/png", data=b"1", size_bytes=1),
            NoteImage(id="img-a-2", note_id=n1, filename="a2.png", mime_type="image/png", data=b"22", size_bytes=2),
            NoteImage(id="img-b-1", note_id=n2, filename="b1.png", mime_type="image/png", data=b"3", size_bytes=1),
            NoteImage(id="img-orphan", note_id=None, filename="o.png", mime_type="image/png", data=b"4", size_bytes=1),
        ])
        db.commit()

    only_a = client.get("/api/images", params={"account_id": a1}).json()
    assert {i["id"] for i in only_a} == {"img-a-1", "img-a-2"}
    assert all(i["account_id"] == a1 and i["account_name"] == "Images A" and i["note_title"] == "With image A" for i in only_a)
    # The library shows the uploaded name, the transcript flag and whether the AI summary reads it
    assert all({"original_filename", "extraction_status", "is_transcript", "ai_context"} <= set(i) for i in only_a)
    assert all(i["ai_context"]["in_summary"] is False for i in only_a)  # pictures are not read

    only_b = client.get("/api/images", params={"account_id": a2}).json()
    assert [i["id"] for i in only_b] == ["img-b-1"]

    everything = {i["id"] for i in client.get("/api/images").json()}
    assert {"img-a-1", "img-a-2", "img-b-1", "img-orphan"} <= everything
    orphan = next(i for i in client.get("/api/images").json() if i["id"] == "img-orphan")
    assert orphan["account_id"] is None and orphan["note_title"] is None

    assert client.get("/api/images", params={"account_id": 999999}).json() == []


def test_single_account_responses_include_note_counts():
    account_id = _account("Counts")
    for i in range(3):
        _note(account_id, f"Counted {i}")

    fetched = client.get(f"/api/accounts/{account_id}").json()
    assert fetched["notes_count"] == 3
    assert fetched["last_note_activity"] is not None

    updated = client.put(f"/api/accounts/{account_id}", json={"name": "Counts renamed"}).json()
    assert updated["name"] == "Counts renamed"
    assert updated["notes_count"] == 3

    empty = _account("No notes")
    assert client.get(f"/api/accounts/{empty}").json()["notes_count"] == 0
