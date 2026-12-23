"""Pictures in notes: kept while a note or a saved version shows them (#186, #187)."""
import base64
import os
import sys

sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..")))

import pytest  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

import app.api.mcp as mcp_api  # noqa: E402
from app.database import SessionLocal, init_db  # noqa: E402
from app.main import app  # noqa: E402
from app.services import account_export_service, archive_service  # noqa: E402
from app.models.account import Account  # noqa: E402

init_db()
client = TestClient(app)
PNG = base64.b64decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==")


def _account():
    return client.post("/api/accounts", json={"name": f"Pictures {os.urandom(4).hex()}"}).json()["id"]


def _picture():
    data = "data:image/png;base64," + base64.b64encode(PNG).decode()
    response = client.post("/api/images/upload", content=data, headers={"content-type": "text/plain"})
    assert response.status_code == 200, response.text
    return response.json()["id"]


def _text(image_id, before="Plan"):
    return f"{before}\n\n![Image](/api/images/{image_id})"


def _note(account_id, content, **extra):
    response = client.post(f"/api/accounts/{account_id}/notes", json={"title": "Workshop", "content": content, "tags": [], **extra})
    assert response.status_code == 201, response.text
    return response.json()["id"]


def _save(note_id, content):
    response = client.put(f"/api/notes/{note_id}", json={"content": content})
    assert response.status_code == 200, response.text


def _exists(image_id):
    return client.get(f"/api/images/{image_id}").status_code == 200


def _listed(note_id):
    return [i["id"] for i in client.get(f"/api/images/note/{note_id}").json()]


def test_restoring_a_version_brings_its_picture_back():
    account, image = _account(), _picture()
    note = _note(account, _text(image))
    _save(note, "Plan")
    assert _listed(note) == []  # not shown as a picture of the note any more
    assert image not in [i["id"] for i in client.get("/api/images", params={"account_id": account}).json()]

    assert client.post(f"/api/notes/{note}/versions/1/restore").status_code == 200
    assert image in client.get(f"/api/notes/{note}").json()["content"]
    assert _exists(image) and _listed(note) == [image]


def test_a_picture_added_and_removed_within_the_version_window_can_be_restored():
    account, image = _account(), _picture()
    note = _note(account, "v0")
    _save(note, "v1")  # makes a version; the next one would be skipped for 90 seconds
    _save(note, _text(image))
    _save(note, "v2")
    assert _exists(image)
    versions = client.get(f"/api/notes/{note}/versions").json()["versions"]
    assert image in versions[0]["content"]


def test_a_picture_nothing_shows_any_more_is_deleted():
    account, image = _account(), _picture()
    note = _note(account, _text(image))
    _save(note, "Plan")
    _save(note, "Plan B")
    client.post(f"/api/notes/{note}/versions/1/restore")
    _save(note, "Plan C")
    assert _exists(image)
    with SessionLocal() as db:
        from app.models.note_version import NoteVersion

        db.query(NoteVersion).filter(NoteVersion.note_id == note).delete()
        db.commit()
    _save(note, "Plan D")
    assert not _exists(image)


def test_deleting_the_only_note_deletes_its_picture():
    account, image = _account(), _picture()
    note = _note(account, _text(image))
    _save(note, "Plan")
    assert client.delete(f"/api/notes/{note}").status_code == 204
    assert not _exists(image)


def _delete_rest(note, account):
    assert client.delete(f"/api/notes/{note}").status_code == 204


def _delete_mcp(note, account):
    with SessionLocal() as db:
        mcp_api._delete_note(db, {"note_id": note})


def _delete_account_rest(note, account):
    assert client.delete(f"/api/accounts/{account}").status_code == 204


def _delete_account_mcp(note, account):
    with SessionLocal() as db:
        mcp_api._delete_account(db, {"account_id": account})


def _purge(*include):
    def run(note, account):
        assert client.post(f"/api/accounts/{account}/archive").status_code == 200
        with SessionLocal() as db:
            row = db.get(Account, account)
            archive_service.purge_account_content(db, row, row.name, include or None)
    return run


WAYS = {
    "rest": _delete_rest, "mcp": _delete_mcp, "account": _delete_account_rest, "account_mcp": _delete_account_mcp,
    "purge": _purge(), "purge_notes": _purge("notes"), "purge_files": _purge("files"),
}


@pytest.mark.parametrize("copy_goes", [True, False], ids=["the copy", "the original"])
@pytest.mark.parametrize("way", WAYS)
def test_a_shared_picture_survives_the_deletion_of_one_note(way, copy_goes, monkeypatch, tmp_path):
    monkeypatch.setattr(archive_service, "take_backup", lambda db, account_id: str(tmp_path / "none"))
    image = _picture()
    accounts = [_account(), _account()]
    notes = [_note(a, _text(image)) for a in accounts]
    gone = 1 if copy_goes else 0
    WAYS[way](notes[gone], accounts[gone])
    stays = notes[1 - gone]
    assert image in client.get(f"/api/notes/{stays}").json()["content"]
    assert _exists(image) and _listed(stays) == [image]


def test_removing_the_picture_from_one_note_keeps_it_for_the_other():
    account, image = _account(), _picture()
    first, second = _note(account, _text(image)), _note(account, _text(image))
    _save(first, "Plan")
    client.delete(f"/api/notes/{first}")
    assert _exists(image) and _listed(second) == [image]


def test_a_picture_cut_from_one_note_and_pasted_into_another_belongs_to_the_other():
    account, image = _account(), _picture()
    first = _note(account, _text(image))
    _save(first, "Plan")
    second = _note(account, _text(image))
    assert _listed(first) == [] and _listed(second) == [image]


def test_deleting_keeps_a_picture_that_only_the_history_of_another_note_shows():
    account, image = _account(), _picture()
    first = _note(account, _text(image))
    second = _note(account, _text(image))
    _save(second, "Plan")
    client.delete(f"/api/notes/{first}")
    client.post(f"/api/notes/{second}/versions/1/restore")
    assert _exists(image) and _listed(second) == [image]


def _exported_pictures(account, sections):
    with SessionLocal() as db:
        entry = account_export_service.export_account(db, account, sections=sections)
    notes = entry["accounts"][0]["notes"] if "accounts" in entry else entry["notes"]
    return [a["id"] for n in notes for a in n["attachments"]]


def test_account_export_takes_the_pictures_its_notes_show():
    owner, other, image = _account(), _account(), _picture()
    first = _note(owner, _text(image))
    _note(other, _text(image))
    assert _exported_pictures(other, ["notes", "attachments"]) == [image]  # the picture belongs to the other account's note
    client.delete(f"/api/accounts/{other}")
    _save(first, "Plan")
    assert _exported_pictures(owner, ["notes", "attachments"]) == []  # removed from the text: not sent along
    assert _exported_pictures(owner, ["notes", "attachments", "note_versions"]) == [image]


def test_an_attached_picture_stays_whether_the_text_shows_it_or_not():
    note = _note(_account(), "Plan")
    upload = client.post("/api/images/upload-file", files={"file": ("plan.png", PNG, "image/png")}, data={"note_id": note})
    assert upload.status_code == 200, upload.text
    attached = upload.json()["id"]
    _save(note, "Plan, changed")
    assert _exists(attached) and attached in _listed(note)

    _save(note, _text(attached))
    _save(note, "Plan without the picture")
    assert _exists(attached) and attached in _listed(note)

    assert client.delete(f"/api/images/{attached}").status_code == 200
    assert not _exists(attached)
